/**
 * One month chunk of the sync (plan §4.4): timings → engine → reconcile →
 * batch writes. The route calls this with a real client; tests call it with
 * a fake one. The server holds no job state between chunks.
 */
import { planRange } from "@/lib/prayer-engine";
import type { DayTimings, SyncConfig } from "@/lib/prayer-engine/types";

import type { BatchOp, BatchResult } from "@/lib/google/batch";
import { resolveCalendarId } from "./calendars";
import { APP_TAG, GoogleApiError, type GoogleClient, type GoogleEvent } from "@/lib/google/client";
import { oooByDate, oooListParams, toOooEvents } from "./ooo";
import { listWindow, reconcile, toGoogleEvent } from "./reconcile";

export interface SyncMonthInput {
	config: SyncConfig;
	from: string;
	to: string;
	syncBatchId: string;
	calendarId?: string;
}

export interface SyncMonthResult {
	created: number;
	updated: number;
	deleted: number;
	/** Already correct on the calendar, left alone. */
	unchanged: number;
	/** Prayers dropped because of an out-of-office span. */
	skipped: number;
	failed: number;
	calendarId: string;
	/** "local" when any day came from the offline fallback. */
	source: "aladhan" | "local";
}

export interface SyncMonthDeps {
	client: GoogleClient;
	getTimings: (range: { from: string; to: string }) => Promise<DayTimings[]>;
}

/** A batch answers 200 even when single calls were rate limited; surface that so the client backs off. */
function throwIfRateLimited(results: readonly BatchResult[]): void {
	for (const result of results) {
		const reason = (result.body as { error?: { errors?: { reason?: string }[] } } | undefined)?.error?.errors?.[0]?.reason ?? "";
		if (result.status === 429 || (result.status === 403 && /rate/i.test(reason))) {
			throw new GoogleApiError(429, reason || "rateLimitExceeded");
		}
	}
}

const ok = (result: BatchResult | undefined) => result !== undefined && result.status >= 200 && result.status < 300;

export async function syncMonth(input: SyncMonthInput, deps: SyncMonthDeps): Promise<SyncMonthResult> {
	const { config, from, to, syncBatchId } = input;
	const { client } = deps;
	const timeZone = config.location.timezone;
	if (!timeZone) {
		throw new RangeError("A place with a timezone is needed to sync");
	}

	const timings = await deps.getTimings({ from, to });

	let oooMap: Map<string, ReturnType<typeof toOooEvents>> | undefined;
	if (config.ooo.enabled) {
		const events = await client.listEvents("primary", oooListParams(from, to, timeZone));
		oooMap = oooByDate(toOooEvents(events));
	}

	const days = planRange(timings, config, oooMap);
	const desired = days.flatMap((day) => day.events);
	const skipped = days.reduce((sum, day) => sum + day.skipped.filter((s) => s.reason === "ooo").length, 0);

	const calendarId = await resolveCalendarId(client, {
		target: config.target.kind,
		calendarId: input.calendarId,
		locale: config.titleLocale,
		timeZone,
	});

	const existing = await client.listEvents(calendarId, {
		privateExtendedProperty: `app=${APP_TAG}`,
		showDeleted: "true",
		// Compare in the place's wall clock, whatever the calendar's own zone is.
		timeZone,
		...listWindow(from, to),
	});
	const plan = reconcile({ desired, existing, replace: config.replaceExisting, from, to });

	const base = `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
	const insertOp = (event: (typeof desired)[number], n: number): BatchOp => ({
		id: `i${n}`,
		method: "POST",
		path: base,
		body: toGoogleEvent(event, syncBatchId),
	});
	const updateOp = (event: (typeof desired)[number], id: string): BatchOp => ({
		id,
		method: "PUT",
		path: `${base}/${event.id}`,
		body: toGoogleEvent(event, syncBatchId),
	});

	const insertOps = plan.inserts.map(insertOp);
	const updateOps = plan.updates.map((event, n) => updateOp(event, `u${n}`));
	const deleteOps: BatchOp[] = plan.deletes.map((id, n) => ({ id: `d${n}`, method: "DELETE", path: `${base}/${id}` }));
	const results = await client.batch([...insertOps, ...updateOps, ...deleteOps]);
	throwIfRateLimited(results);
	const resultOf = new Map(results.map((r) => [r.id, r]));

	let created = 0;
	let updated = 0;
	let deleted = 0;
	let failed = 0;
	// An insert that finds its id taken: the event may be one we deleted (not
	// visible in the list), or someone else's. Look at it first; only ours or a
	// cancelled one is written over (plan §4.12).
	const taken: { op: BatchOp; event: (typeof desired)[number] }[] = [];
	insertOps.forEach((op, n) => {
		const result = resultOf.get(op.id);
		if (ok(result)) {
			created += 1;
		} else if (result?.status === 409) {
			taken.push({ op: { id: `g${n}`, method: "GET", path: `${base}/${plan.inserts[n]!.id}` }, event: plan.inserts[n]! });
		} else {
			failed += 1;
		}
	});
	for (const op of updateOps) {
		if (ok(resultOf.get(op.id))) {
			updated += 1;
		} else {
			failed += 1;
		}
	}
	for (const op of deleteOps) {
		const result = resultOf.get(op.id);
		// 410 Gone: already deleted, which is the goal.
		if (ok(result) || result?.status === 410) {
			deleted += 1;
		} else {
			failed += 1;
		}
	}
	if (taken.length > 0) {
		const looked = await client.batch(taken.map((t) => t.op));
		throwIfRateLimited(looked);
		const writable = taken.filter((t, i) => {
			const found = looked[i]?.body as GoogleEvent | undefined;
			const ours = found?.status === "cancelled" || found?.extendedProperties?.private?.app === APP_TAG;
			if (!ok(looked[i]) || !ours) {
				failed += 1;
				return false;
			}
			return true;
		});
		if (writable.length > 0) {
			const retried = await client.batch(writable.map((t, i) => updateOp(t.event, `r${i}`)));
			throwIfRateLimited(retried);
			for (const result of retried) {
				if (ok(result)) {
					created += 1;
				} else {
					failed += 1;
				}
			}
		}
	}

	return {
		created,
		updated,
		deleted,
		unchanged: plan.unchanged,
		skipped,
		failed,
		calendarId,
		source: timings.some((day) => day.source === "local") ? "local" : "aladhan",
	};
}
