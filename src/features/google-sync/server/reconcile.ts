/**
 * Reconcile (plan §4.5): compare the events we want with the tagged events
 * already on the calendar, and decide insert / update / delete / leave.
 * Pure: no I/O, so a retry or a double click gives the same calendar.
 */
import { addDays } from "@/lib/prayer-engine/time";
import type { PlannedEvent } from "@/lib/prayer-engine/types";

import type { GoogleEvent } from "./client";

export const APP_TAG = "salat-calendar";

/** Calendar days an offset can move an event past its prayer date. */
export const LIST_PADDING_DAYS = 2;

/** The Google event body for a planned event. */
export function toGoogleEvent(event: PlannedEvent, syncBatchId: string): Record<string, unknown> {
	return {
		id: event.id,
		status: "confirmed",
		summary: event.title,
		start: { dateTime: `${event.startLocal}:00`, timeZone: event.timezone },
		end: { dateTime: `${event.endLocal}:00`, timeZone: event.timezone },
		transparency: event.transparency,
		...(event.colorId ? { colorId: event.colorId } : {}),
		reminders:
			event.reminderMin === undefined
				? { useDefault: false, overrides: [] }
				: { useDefault: false, overrides: [{ method: "popup", minutes: event.reminderMin }] },
		extendedProperties: { private: { app: APP_TAG, syncBatchId, prayer: event.prayer } },
	};
}

/** "2026-11-13T05:12:00+00:00" → "2026-11-13T05:12" (wall clock in the requested timezone). */
function localMinute(value: string | undefined): string | undefined {
	return value?.slice(0, 16);
}

/** True when the existing event already matches the plan (ignoring the batch id). */
export function isIdentical(existing: GoogleEvent, event: PlannedEvent): boolean {
	if (existing.status === "cancelled") {
		return false;
	}
	const overrides = existing.reminders?.overrides ?? [];
	const wantReminder = event.reminderMin;
	const reminderMatches =
		existing.reminders?.useDefault !== true &&
		(wantReminder === undefined
			? overrides.length === 0
			: overrides.length === 1 && overrides[0]!.minutes === wantReminder);
	return (
		existing.summary === event.title &&
		localMinute(existing.start?.dateTime) === event.startLocal &&
		localMinute(existing.end?.dateTime) === event.endLocal &&
		existing.start?.timeZone === event.timezone &&
		(existing.transparency ?? "opaque") === event.transparency &&
		(existing.colorId ?? undefined) === (event.colorId ?? undefined) &&
		reminderMatches
	);
}

/** The prayer date inside an event id like `sc20261113p2`, or undefined for foreign ids. */
export function dateFromEventId(id: string): string | undefined {
	const match = /^sc(\d{4})(\d{2})(\d{2})p[0-4]/.exec(id);
	return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
}

/** The padded time window to list existing events in, as "YYYY-MM-DDT00:00:00Z" bounds. */
export function listWindow(from: string, to: string): { timeMin: string; timeMax: string } {
	return {
		timeMin: `${addDays(from, -LIST_PADDING_DAYS)}T00:00:00Z`,
		timeMax: `${addDays(to, LIST_PADDING_DAYS + 1)}T00:00:00Z`,
	};
}

export interface ReconcilePlan {
	inserts: PlannedEvent[];
	updates: PlannedEvent[];
	/** Ids of existing events to delete (orphans of the chunk, replace mode only). */
	deletes: string[];
	unchanged: number;
}

export function reconcile(options: {
	desired: readonly PlannedEvent[];
	existing: readonly GoogleEvent[];
	replace: boolean;
	/** The chunk's own dates: orphans are judged by the date in their id, never outside this. */
	from: string;
	to: string;
}): ReconcilePlan {
	const byId = new Map(options.existing.map((event) => [event.id, event]));
	const plan: ReconcilePlan = { inserts: [], updates: [], deletes: [], unchanged: 0 };
	const desiredIds = new Set<string>();
	for (const event of options.desired) {
		desiredIds.add(event.id);
		const found = byId.get(event.id);
		if (!found) {
			plan.inserts.push(event);
		} else if (isIdentical(found, event)) {
			plan.unchanged += 1;
		} else {
			plan.updates.push(event);
		}
	}
	if (options.replace) {
		for (const event of options.existing) {
			// Already deleted, or not ours (foreign id), or not wanted: leave alone / skip.
			if (event.status === "cancelled" || desiredIds.has(event.id)) {
				continue;
			}
			if (event.extendedProperties?.private?.app !== APP_TAG) {
				continue;
			}
			const date = dateFromEventId(event.id);
			if (date !== undefined && date >= options.from && date <= options.to) {
				plan.deletes.push(event.id);
			}
		}
	}
	return plan;
}
