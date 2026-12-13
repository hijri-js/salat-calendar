import { describe, expect, it } from "vitest";

import { chunkDays, monthChunks, progressFraction, todayIn, yearRange } from "@/lib/sync/chunks";

describe("todayIn", () => {
	it("uses the place's date, not the device's", () => {
		// 23:30 UTC on Nov 18 is already Nov 19 in Riyadh (UTC+3).
		const now = new Date("2026-11-18T23:30:00Z");
		expect(todayIn("Asia/Riyadh", now)).toBe("2026-11-19");
		expect(todayIn("America/New_York", now)).toBe("2026-11-18");
	});
});

describe("yearRange", () => {
	it("covers 12 months ending the day before the same date next year", () => {
		expect(yearRange("2026-11-19")).toEqual({ from: "2026-11-19", to: "2027-11-18" });
		expect(yearRange("2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-12-31" });
	});

	it("ends on Feb 28 when it starts on Feb 29", () => {
		expect(yearRange("2028-02-29")).toEqual({ from: "2028-02-29", to: "2029-02-28" });
	});
});

describe("monthChunks", () => {
	it("splits a rolling year into 13 calendar-month pieces", () => {
		const chunks = monthChunks("2026-11-19", "2027-11-18");
		expect(chunks).toHaveLength(13);
		expect(chunks[0]).toEqual({ from: "2026-11-19", to: "2026-11-30" });
		expect(chunks[1]).toEqual({ from: "2026-12-01", to: "2026-12-31" });
		expect(chunks[3]).toEqual({ from: "2027-02-01", to: "2027-02-28" });
		expect(chunks[12]).toEqual({ from: "2027-11-01", to: "2027-11-18" });
	});

	it("gives 12 pieces when the year starts on the 1st", () => {
		expect(monthChunks("2027-01-01", "2027-12-31")).toHaveLength(12);
	});

	it("handles a range inside one month", () => {
		expect(monthChunks("2026-11-19", "2026-11-25")).toEqual([{ from: "2026-11-19", to: "2026-11-25" }]);
	});
});

describe("chunkDays / progressFraction", () => {
	it("counts inclusive days, and the chunks of a year add up to the year", () => {
		expect(chunkDays({ from: "2026-11-19", to: "2026-11-30" })).toBe(12);
		expect(chunkDays({ from: "2027-02-01", to: "2027-02-28" })).toBe(28);
		const total = monthChunks("2026-11-19", "2027-11-18").reduce((sum, c) => sum + chunkDays(c), 0);
		expect(total).toBe(365);
	});

	it("is a 0..1 share and safe for an empty total", () => {
		expect(progressFraction(0, 365)).toBe(0);
		expect(progressFraction(73, 365)).toBeCloseTo(0.2);
		expect(progressFraction(400, 365)).toBe(1);
		expect(progressFraction(5, 0)).toBe(0);
	});
});

describe("monthChunks maxDays", () => {
	it("splits a long month into smaller pieces when asked", () => {
		const chunks = monthChunks("2026-12-01", "2026-12-31", 16);
		expect(chunks).toEqual([
			{ from: "2026-12-01", to: "2026-12-16" },
			{ from: "2026-12-17", to: "2026-12-31" },
		]);
	});
});
