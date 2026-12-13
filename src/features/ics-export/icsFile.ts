/**
 * Pure helpers for the .ics download (plan §4.10): the date window, the
 * month chunks it is fetched in, the file name, and the finished document.
 * No I/O and no React, so every rule here is unit-tested.
 */
import { planRange } from "@/lib/prayer-engine";
import type { DayTimings, SyncConfig } from "@/lib/prayer-engine/types";

import { buildIcs } from "./ics";

/**
 * "salat-london-2026.ics" from a label like "London, England, United
 * Kingdom". Only the first comma part is used, reduced to ASCII letters and
 * digits; a label with none (e.g. an Arabic one) gives "salat-calendar-2026.ics".
 */
export function icsFileName(label: string | undefined, from: string): string {
	const year = from.slice(0, 4);
	const city = (label ?? "")
		.split(/[,،]/)[0]!
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return city === "" ? `salat-calendar-${year}.ics` : `salat-${city}-${year}.ics`;
}

/** The file's calendar name, in the language the event titles use. */
export function calendarNameFor(titleLocale: SyncConfig["titleLocale"]): string {
	return titleLocale === "ar" ? "الصلاة" : "Salat";
}

export interface YearIcs {
	text: string;
	eventCount: number;
	/** True when any day came from the local fallback, not AlAdhan. */
	usedLocal: boolean;
}

/**
 * Run the engine over the timings and build the document. No vacation skip:
 * the file cannot read the user's calendar (plan §4.10), so no OOO map.
 */
export function buildYearIcs(
	timings: readonly DayTimings[],
	config: SyncConfig,
	options: { now?: Date; calendarName?: string } = {},
): YearIcs {
	const events = planRange([...timings], config).flatMap((day) => day.events);
	return {
		text: buildIcs(events, options),
		eventCount: events.length,
		usedLocal: timings.some((day) => day.source === "local"),
	};
}
