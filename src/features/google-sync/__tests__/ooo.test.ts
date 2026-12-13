import { describe, expect, it } from "vitest";

import type { GoogleEvent } from "@/features/google-sync/server/client";
import { oooByDate, oooListParams, toOooEvents } from "@/features/google-sync/server/ooo";

describe("toOooEvents", () => {
	it("makes the exclusive all-day end inclusive", () => {
		const vacation: GoogleEvent = { id: "v", summary: "Holiday", start: { date: "2026-11-10" }, end: { date: "2026-11-13" }, eventType: "outOfOffice" };
		expect(toOooEvents([vacation])).toEqual([
			{ startLocal: "2026-11-10", endLocal: "2026-11-12", allDay: true, title: "Holiday", fromGoogle: true },
		]);
	});
	it("keeps wall-clock minutes of a timed span and flags the Google type", () => {
		const out: GoogleEvent = {
			id: "o",
			summary: "Out",
			start: { dateTime: "2026-11-10T09:00:00+00:00" },
			end: { dateTime: "2026-11-10T17:30:00+00:00" },
			eventType: "outOfOffice",
		};
		expect(toOooEvents([out])).toEqual([
			{ startLocal: "2026-11-10T09:00", endLocal: "2026-11-10T17:30", allDay: false, title: "Out", fromGoogle: true },
		]);
		expect(toOooEvents([{ ...out, eventType: "default" }])[0]!.fromGoogle).toBe(false);
	});
	it("splits a timed span that crosses midnight per date", () => {
		const night: GoogleEvent = { id: "n", start: { dateTime: "2026-11-10T22:00:00+00:00" }, end: { dateTime: "2026-11-12T06:00:00+00:00" } };
		expect(toOooEvents([night]).map((s) => [s.startLocal, s.endLocal])).toEqual([
			["2026-11-10T22:00", "2026-11-11T00:00"],
			["2026-11-11T00:00", "2026-11-12T00:00"],
			["2026-11-12T00:00", "2026-11-12T06:00"],
		]);
	});
	it("keeps a span ending exactly at next midnight whole", () => {
		const evening: GoogleEvent = { id: "e", start: { dateTime: "2026-11-10T20:00:00+00:00" }, end: { dateTime: "2026-11-11T00:00:00+00:00" } };
		expect(toOooEvents([evening])).toHaveLength(1);
	});
	it("ignores cancelled events, our own events, and events without times", () => {
		const events: GoogleEvent[] = [
			{ id: "c", status: "cancelled", start: { date: "2026-11-10" }, end: { date: "2026-11-11" } },
			{ id: "s", extendedProperties: { private: { app: "salat-calendar" } }, start: { dateTime: "2026-11-10T12:00:00+00:00" }, end: { dateTime: "2026-11-10T12:30:00+00:00" } },
			{ id: "x" },
		];
		expect(toOooEvents(events)).toEqual([]);
	});
});

describe("oooByDate / oooListParams", () => {
	it("lists a multi-day span under every date it covers", () => {
		const map = oooByDate([{ startLocal: "2026-11-10", endLocal: "2026-11-12", allDay: true }]);
		expect([...map.keys()]).toEqual(["2026-11-10", "2026-11-11", "2026-11-12"]);
	});
	it("asks Google for the place's wall clock", () => {
		expect(oooListParams("2026-11-01", "2026-11-30", "Asia/Riyadh")).toMatchObject({ timeZone: "Asia/Riyadh", singleEvents: "true" });
	});
});
