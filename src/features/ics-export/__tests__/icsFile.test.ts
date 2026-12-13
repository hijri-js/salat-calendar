import { describe, expect, it } from "vitest";

import { defaultConfig } from "@/features/wizard";
import { buildYearIcs, calendarNameFor, icsFileName } from "@/features/ics-export/icsFile";
import type { DayTimings, SyncConfig } from "@/lib/prayer-engine/types";

const LONDON: SyncConfig = {
	...defaultConfig,
	location: { latitude: 51.51, longitude: -0.13, timezone: "Europe/London", label: "London, England, United Kingdom" },
};

function day(date: string, source: DayTimings["source"] = "aladhan"): DayTimings {
	return {
		date,
		timezone: "Europe/London",
		times: { fajr: "05:10", dhuhr: "12:10", asr: "15:30", maghrib: "18:20", isha: "19:50" },
		source,
	};
}

describe("icsFileName", () => {
	it("slugs the city part of the label", () => {
		expect(icsFileName("London, England, United Kingdom", "2026-11-19")).toBe("salat-london-2026.ics");
		expect(icsFileName("São Paulo, Brazil", "2026-11-19")).toBe("salat-sao-paulo-2026.ics");
	});

	it("falls back when the label has no ASCII letters or is missing", () => {
		expect(icsFileName("مكة المكرمة، السعودية", "2026-11-19")).toBe("salat-calendar-2026.ics");
		expect(icsFileName(undefined, "2027-01-01")).toBe("salat-calendar-2027.ics");
	});
});

describe("buildYearIcs", () => {
	const now = new Date("2026-11-19T10:00:00Z");

	it("plans every enabled prayer and counts the events", () => {
		const result = buildYearIcs([day("2026-11-19"), day("2026-11-20")], LONDON, { now, calendarName: "Salat" });
		// 5 prayers × 2 days; Nov 20 2026 is a Friday, and Dhuhr stays on its
		// adhan by default, still one event.
		expect(result.eventCount).toBe(10);
		expect(result.text.match(/BEGIN:VEVENT/g)).toHaveLength(10);
		expect(result.text).toContain("X-WR-CALNAME:Salat");
		expect(result.usedLocal).toBe(false);
	});

	it("ignores vacation skip: the file cannot read the user's calendar", () => {
		const result = buildYearIcs([day("2026-11-19")], { ...LONDON, ooo: { enabled: true, keywords: ["Vacation"] } }, { now });
		expect(result.eventCount).toBe(5);
	});

	it("flags days that came from the local fallback", () => {
		expect(buildYearIcs([day("2026-11-19", "local")], LONDON, { now }).usedLocal).toBe(true);
	});

	it("keeps wall-clock times across the London DST change (Mar 28 2027)", () => {
		const result = buildYearIcs([day("2027-03-27"), day("2027-03-29")], LONDON, { now });
		// Fajr at the 05:10 adhan (default offset 0): GMT before, BST (UTC+1) after.
		expect(result.text).toContain("DTSTART:20270327T051000Z");
		expect(result.text).toContain("DTSTART:20270329T041000Z");
	});
});

describe("calendarNameFor", () => {
	it("names the calendar in the event-title language", () => {
		expect(calendarNameFor("en")).toBe("Salat");
		expect(calendarNameFor("ar")).toBe("الصلاة");
	});
});
