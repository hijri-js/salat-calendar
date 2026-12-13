/**
 * Pure date helpers for syncing and downloading a rolling year (plan §4.6):
 * the window, the month chunks each request covers, and day-based progress.
 * No I/O and no React; shared by the .ics download and the Google sync.
 */

/** Today's "YYYY-MM-DD" in the place's timezone (not the device's). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
	// Read the parts instead of trusting one locale's date layout.
	const parts = new Intl.DateTimeFormat("en-US-u-nu-latn", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(now);
	const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
	return `${part("year")}-${part("month")}-${part("day")}`;
}

function toUtcDate(iso: string): Date {
	return new Date(`${iso}T00:00:00Z`);
}

function isoOf(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/**
 * The rolling 12 months of plan §2: from today up to the day before the
 * same date next year (365 or 366 days). From Feb 29 the year step
 * overflows to Mar 1, so the window ends on Feb 28.
 */
export function yearRange(today: string): { from: string; to: string } {
	const end = toUtcDate(today);
	end.setUTCFullYear(end.getUTCFullYear() + 1);
	end.setUTCDate(end.getUTCDate() - 1);
	return { from: today, to: isoOf(end) };
}

/**
 * Split an inclusive range into calendar-month pieces. The download fetches
 * one month per request: each matches one cached AlAdhan month on the
 * server and stays far inside the Worker's per-request limits (plan §4.6).
 */
export function monthChunks(from: string, to: string, maxDays = 31): Array<{ from: string; to: string }> {
	const chunks: Array<{ from: string; to: string }> = [];
	let cursor = toUtcDate(from);
	const last = toUtcDate(to);
	while (cursor <= last) {
		const monthEnd = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
		let end = monthEnd < last ? monthEnd : last;
		// Spike 3 fallback: a smaller `maxDays` (e.g. 16) halves the month.
		const cap = new Date(cursor);
		cap.setUTCDate(cap.getUTCDate() + maxDays - 1);
		if (cap < end) {
			end = cap;
		}
		chunks.push({ from: isoOf(cursor), to: isoOf(end) });
		cursor = new Date(end);
		cursor.setUTCDate(cursor.getUTCDate() + 1);
	}
	return chunks;
}

/** Days in an inclusive chunk, for day-based progress. */
export function chunkDays(chunk: { from: string; to: string }): number {
	return Math.round((toUtcDate(chunk.to).getTime() - toUtcDate(chunk.from).getTime()) / 86_400_000) + 1;
}

/** Share of the work done, 0..1, for the progress bar. */
export function progressFraction(doneDays: number, totalDays: number): number {
	return totalDays > 0 ? Math.min(1, Math.max(0, doneDays / totalDays)) : 0;
}
