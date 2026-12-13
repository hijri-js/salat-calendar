import { describe, expect, it } from "vitest";

import type { GoogleEvent } from "@/features/google-sync/server/client";
import { dateFromEventId, isIdentical, listWindow, reconcile, toGoogleEvent } from "@/features/google-sync/server/reconcile";
import type { PlannedEvent } from "@/lib/prayer-engine/types";

function planned(date: string, prayer: PlannedEvent["prayer"] = "dhuhr", extra: Partial<PlannedEvent> = {}): PlannedEvent {
	const index = ["fajr", "dhuhr", "asr", "maghrib", "isha"].indexOf(prayer);
	return {
		id: `sc${date.replaceAll("-", "")}p${index}`,
		prayer,
		startLocal: `${date}T12:10`,
		endLocal: `${date}T12:40`,
		timezone: "Europe/London",
		title: "Dhuhr",
		transparency: "opaque",
		...extra,
	};
}

/** What Google returns for an event we wrote. */
function stored(event: PlannedEvent, extra: Partial<GoogleEvent> = {}): GoogleEvent {
	return {
		id: event.id,
		status: "confirmed",
		summary: event.title,
		start: { dateTime: `${event.startLocal}:00+00:00`, timeZone: event.timezone },
		end: { dateTime: `${event.endLocal}:00+00:00`, timeZone: event.timezone },
		transparency: "opaque",
		reminders: { useDefault: false },
		extendedProperties: { private: { app: "salat-calendar", syncBatchId: "old", prayer: event.prayer } },
		...extra,
	};
}

const RANGE = { from: "2026-11-01", to: "2026-11-30" };

describe("toGoogleEvent", () => {
	it("sends local time plus zone, the tag, and a popup reminder only when asked", () => {
		const body = toGoogleEvent(planned("2026-11-13", "dhuhr", { reminderMin: 10, colorId: "5" }), "batch-1") as Record<string, unknown>;
		expect(body.start).toEqual({ dateTime: "2026-11-13T12:10:00", timeZone: "Europe/London" });
		expect(body.colorId).toBe("5");
		expect(body.reminders).toEqual({ useDefault: false, overrides: [{ method: "popup", minutes: 10 }] });
		expect(body.extendedProperties).toEqual({ private: { app: "salat-calendar", syncBatchId: "batch-1", prayer: "dhuhr" } });
		const plain = toGoogleEvent(planned("2026-11-13"), "b") as Record<string, unknown>;
		expect(plain.reminders).toEqual({ useDefault: false, overrides: [] });
		expect("colorId" in plain).toBe(false);
	});
});

describe("isIdentical", () => {
	const event = planned("2026-11-13");
	it("ignores the batch id and the UTC offset", () => {
		expect(isIdentical(stored(event), event)).toBe(true);
	});
	it("notices a moved time, title, colour, reminder, transparency or zone", () => {
		expect(isIdentical(stored(event, { start: { dateTime: "2026-11-13T12:25:00+00:00", timeZone: "Europe/London" } }), event)).toBe(false);
		expect(isIdentical(stored(event, { summary: "Zuhr" }), event)).toBe(false);
		expect(isIdentical(stored(event, { colorId: "3" }), event)).toBe(false);
		expect(isIdentical(stored(event, { transparency: "transparent" }), event)).toBe(false);
		expect(isIdentical(stored(event, { start: { dateTime: "2026-11-13T12:10:00+00:00", timeZone: "UTC" } }), event)).toBe(false);
		expect(isIdentical(stored(event, { reminders: { overrides: [{ method: "popup", minutes: 5 }] } }), event)).toBe(false);
		expect(isIdentical(stored(event, { reminders: { useDefault: true } }), event)).toBe(false);
		const withReminder = planned("2026-11-13", "dhuhr", { reminderMin: 5 });
		expect(isIdentical(stored(withReminder, { reminders: { overrides: [{ method: "popup", minutes: 5 }] } }), withReminder)).toBe(true);
	});
	it("never treats a cancelled event as identical", () => {
		expect(isIdentical({ id: event.id, status: "cancelled" }, event)).toBe(false);
	});
});

describe("reconcile", () => {
	const a = planned("2026-11-13");
	const b = planned("2026-11-14");

	it("inserts what is missing", () => {
		expect(reconcile({ desired: [a, b], existing: [stored(a)], replace: true, ...RANGE })).toMatchObject({
			inserts: [b],
			updates: [],
			deletes: [],
			unchanged: 1,
		});
	});
	it("updates a changed event and revives a cancelled one", () => {
		const moved = { ...a, startLocal: "2026-11-13T12:25", endLocal: "2026-11-13T12:55" };
		expect(reconcile({ desired: [moved], existing: [stored(a)], replace: true, ...RANGE }).updates).toEqual([moved]);
		const revived = reconcile({ desired: [a], existing: [{ id: a.id, status: "cancelled" }], replace: true, ...RANGE });
		expect(revived.updates).toEqual([a]);
		expect(revived.inserts).toEqual([]);
	});
	it("deletes orphans only in replace mode", () => {
		const orphan = planned("2026-11-20");
		const input = { desired: [a], existing: [stored(a), stored(orphan)], ...RANGE };
		expect(reconcile({ ...input, replace: true }).deletes).toEqual([orphan.id]);
		expect(reconcile({ ...input, replace: false }).deletes).toEqual([]);
	});
	it("never deletes a neighbouring month's events, even when the list window overlaps", () => {
		const prevMonth = planned("2026-10-31");
		const nextMonth = planned("2026-12-01");
		const plan = reconcile({ desired: [a], existing: [stored(a), stored(prevMonth), stored(nextMonth)], replace: true, ...RANGE });
		expect(plan.deletes).toEqual([]);
	});
	it("never deletes events without our tag, foreign ids, or already-cancelled ones", () => {
		const untagged = stored(planned("2026-11-20"), { extendedProperties: { private: { app: "other" } } });
		const foreign = stored(planned("2026-11-21"), { id: "handmade123" });
		const cancelled: GoogleEvent = { id: planned("2026-11-22").id, status: "cancelled" };
		const plan = reconcile({ desired: [a], existing: [stored(a), untagged, foreign, cancelled], replace: true, ...RANGE });
		expect(plan.deletes).toEqual([]);
	});
	it("a second run on an identical calendar changes nothing", () => {
		const plan = reconcile({ desired: [a, b], existing: [stored(a), stored(b)], replace: true, ...RANGE });
		expect(plan).toEqual({ inserts: [], updates: [], deletes: [], unchanged: 2 });
	});
});

describe("event id helpers", () => {
	it("reads the prayer date from our ids only", () => {
		expect(dateFromEventId("sc20261113p2")).toBe("2026-11-13");
		expect(dateFromEventId("abc")).toBeUndefined();
	});
	it("pads the list window past the chunk by the offset reach", () => {
		expect(listWindow("2026-11-01", "2026-11-30")).toEqual({ timeMin: "2026-10-30T00:00:00Z", timeMax: "2026-12-03T00:00:00Z" });
	});
});
