import { describe, expect, it } from "vitest";

import type { BatchOp, BatchResult } from "@/lib/google/batch";
import { resolveCalendarId } from "@/features/google-sync/server/calendars";
import { GoogleApiError, type GoogleClient, type GoogleEvent } from "@/lib/google/client";
import { syncMonth } from "@/features/google-sync/server/syncMonth";
import { defaultConfig } from "@/features/wizard";
import type { DayTimings, SyncConfig } from "@/lib/prayer-engine/types";

const CONFIG: SyncConfig = {
	...defaultConfig,
	location: { latitude: 51.51, longitude: -0.13, timezone: "Europe/London", label: "London" },
	days: [0, 1, 2, 3, 4, 5, 6],
	replaceExisting: true,
	window: undefined,
	ooo: { enabled: false, keywords: [] },
};

function timings(dates: string[], source: DayTimings["source"] = "aladhan"): DayTimings[] {
	return dates.map((date) => ({
		date,
		timezone: "Europe/London",
		times: { fajr: "05:10", dhuhr: "12:10", asr: "15:30", maghrib: "18:20", isha: "19:50" },
		source,
	}));
}

interface FakeOptions {
	existing?: GoogleEvent[];
	primary?: GoogleEvent[];
	status?: (op: BatchOp) => number;
	body?: (op: BatchOp) => unknown;
	calendars?: "none" | "fail" | { id: string; description: string }[];
}

function fakeClient(options: FakeOptions = {}) {
	const batches: BatchOp[][] = [];
	const listCalls: { calendarId: string; params: Record<string, string> }[] = [];
	const created: unknown[] = [];
	const client: GoogleClient = {
		async listEvents(calendarId, params) {
			listCalls.push({ calendarId, params });
			return calendarId === "primary" && params.privateExtendedProperty === undefined ? (options.primary ?? []) : (options.existing ?? []);
		},
		async listEventsPage() {
			return { items: [] };
		},
		async deleteCalendar() {},
		async listCalendars() {
			if (options.calendars === "fail") {
				throw new GoogleApiError(403, "insufficientPermissions");
			}
			return Array.isArray(options.calendars) ? options.calendars : [];
		},
		async createCalendar(body) {
			created.push(body);
			return { id: "new-cal" };
		},
		async batch(ops): Promise<BatchResult[]> {
			batches.push([...ops]);
			return ops.map((op) => ({ id: op.id, status: options.status?.(op) ?? (op.method === "DELETE" ? 204 : 200), body: options.body?.(op) }));
		},
	};
	return { client, batches, listCalls, created };
}

const input = { config: CONFIG, from: "2026-11-13", to: "2026-11-14", syncBatchId: "b1" };

describe("syncMonth", () => {
	it("creates the calendar once, then inserts every event", async () => {
		const fake = fakeClient();
		const result = await syncMonth(input, { client: fake.client, getTimings: async () => timings(["2026-11-13", "2026-11-14"]) });
		expect(result).toMatchObject({ created: 10, updated: 0, deleted: 0, failed: 0, unchanged: 0, calendarId: "new-cal", source: "aladhan" });
		expect(fake.created).toHaveLength(1);
		expect(fake.batches[0]!.every((op) => op.method === "POST" && op.path.includes("/calendars/new-cal/"))).toBe(true);
	});

	it("reuses a calendar id the browser sends, and never lists calendars", async () => {
		const fake = fakeClient({ calendars: "fail" });
		const result = await syncMonth({ ...input, calendarId: "known" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) });
		expect(result.calendarId).toBe("known");
		expect(fake.created).toHaveLength(0);
	});

	it("writes to primary without a lookup when the target is primary", async () => {
		const fake = fakeClient();
		const result = await syncMonth(
			{ ...input, config: { ...CONFIG, target: { kind: "primary" } } },
			{ client: fake.client, getTimings: async () => timings(["2026-11-13"]) },
		);
		expect(result.calendarId).toBe("primary");
		expect(fake.created).toHaveLength(0);
	});

	it("only lists events carrying our tag", async () => {
		const fake = fakeClient();
		await syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) });
		expect(fake.listCalls[0]!.params).toMatchObject({ privateExtendedProperty: "app=salat-calendar", showDeleted: "true" });
	});

	it("counts partial failures instead of throwing", async () => {
		const fake = fakeClient({ status: (op) => (op.id === "i1" ? 500 : 200) });
		const result = await syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) });
		expect(result).toMatchObject({ created: 4, failed: 1 });
	});

	it("retries an insert whose id is taken by our own or a cancelled event as an update", async () => {
		const fake = fakeClient({
			status: (op) => (op.id === "i0" ? 409 : 200),
			body: (op) => (op.method === "GET" ? { status: "cancelled" } : undefined),
		});
		const result = await syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) });
		expect(result).toMatchObject({ created: 5, failed: 0 });
		expect(fake.batches[1]![0]).toMatchObject({ method: "GET" });
		expect(fake.batches[2]![0]).toMatchObject({ method: "PUT" });
	});

	it("never overwrites someone else's event that holds the id", async () => {
		const fake = fakeClient({
			status: (op) => (op.id === "i0" ? 409 : 200),
			body: (op) => (op.method === "GET" ? { status: "confirmed", summary: "Mine" } : undefined),
		});
		const result = await syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) });
		expect(result).toMatchObject({ created: 4, failed: 1 });
		expect(fake.batches.flat().some((op) => op.method === "PUT")).toBe(false);
	});

	it("turns a rate-limited call inside a batch into a 429 so the client backs off", async () => {
		const fake = fakeClient({
			status: (op) => (op.id === "i2" ? 403 : 200),
			body: (op) => (op.id === "i2" ? { error: { errors: [{ reason: "userRateLimitExceeded" }] } } : undefined),
		});
		await expect(
			syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) }),
		).rejects.toMatchObject({ status: 429 });
	});

	it("lists existing events in the place's timezone", async () => {
		const fake = fakeClient();
		await syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) });
		expect(fake.listCalls[0]!.params.timeZone).toBe("Europe/London");
	});

	it("deletes tagged orphans in the chunk when replace is on, and treats 410 as done", async () => {
		const orphan: GoogleEvent = {
			id: "sc20261114p0",
			status: "confirmed",
			extendedProperties: { private: { app: "salat-calendar" } },
		};
		const fake = fakeClient({ existing: [orphan], status: (op) => (op.method === "DELETE" ? 410 : 200) });
		const result = await syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"]) });
		expect(result.deleted).toBe(1);
	});

	it("skips prayers inside an out-of-office span and reports how many", async () => {
		const vacation: GoogleEvent = { id: "v", start: { date: "2026-11-13" }, end: { date: "2026-11-14" }, eventType: "outOfOffice" };
		const fake = fakeClient({ primary: [vacation] });
		const config = { ...CONFIG, ooo: { enabled: true, keywords: [] } };
		const result = await syncMonth({ ...input, config, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13", "2026-11-14"]) });
		expect(result).toMatchObject({ created: 5, skipped: 5 });
		expect(fake.listCalls[0]!.calendarId).toBe("primary");
	});

	it("flags the local fallback", async () => {
		const fake = fakeClient();
		const result = await syncMonth({ ...input, calendarId: "c" }, { client: fake.client, getTimings: async () => timings(["2026-11-13"], "local") });
		expect(result.source).toBe("local");
	});

	it("needs a timezone", async () => {
		const fake = fakeClient();
		const config = { ...CONFIG, location: { latitude: 1, longitude: 1 } };
		await expect(syncMonth({ ...input, config }, { client: fake.client, getTimings: async () => [] })).rejects.toThrow(RangeError);
	});
});

describe("resolveCalendarId", () => {
	const base = { target: "dedicated" as const, locale: "en" as const };
	it("finds our calendar by its marker", async () => {
		const fake = fakeClient({ calendars: [{ id: "x", description: "other" }, { id: "mine", description: "salat-calendar: prayer times" }] });
		expect(await resolveCalendarId(fake.client, base)).toBe("mine");
	});
	it("creates one in the title language when none is found or listing is not allowed", async () => {
		const fake = fakeClient({ calendars: "fail" });
		expect(await resolveCalendarId(fake.client, { ...base, locale: "ar" })).toBe("new-cal");
		expect(fake.created[0]).toMatchObject({ summary: "الصلاة" });
	});
	it("lets an expired token surface", async () => {
		const client = { ...fakeClient().client, listCalendars: async () => { throw new GoogleApiError(401, "authError"); } };
		await expect(resolveCalendarId(client, base)).rejects.toBeInstanceOf(GoogleApiError);
	});
});
