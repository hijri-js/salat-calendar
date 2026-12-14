/**
 * Out-of-office spans from the user's primary calendar (plan §2, §4.3).
 * Needs the `calendar.events.readonly` scope; only used when the rule is on.
 */
import { addDays } from "@/lib/prayer-engine/time";
import type { OooEvent } from "@/lib/prayer-engine/types";

import type { GoogleEvent } from "@/lib/google/client";

/** The query for primary events around a chunk, in the place's timezone. */
export function oooListParams(from: string, to: string, timeZone: string): Record<string, string> {
	return {
		timeMin: `${addDays(from, -1)}T00:00:00Z`,
		timeMax: `${addDays(to, 2)}T00:00:00Z`,
		singleEvents: "true",
		orderBy: "startTime",
		timeZone,
	};
}

/**
 * Turn Google events into engine spans. All-day events use an exclusive
 * `end.date`; the engine wants the last day, so one day is taken off. Timed
 * events keep wall-clock minutes (the list was requested in the place's
 * timezone). A timed span that crosses midnight is split per date, as the
 * engine's type comment asks. Prayer events of this app and cancelled or
 * declined-by-nobody events are ignored; only OOO-typed or keyword-matched
 * events can block a prayer, which `isExcludedByOoo` decides.
 */
export function toOooEvents(events: readonly GoogleEvent[]): OooEvent[] {
	const spans: OooEvent[] = [];
	for (const event of events) {
		if (event.status === "cancelled" || event.extendedProperties?.private?.app === "salat-calendar") {
			continue;
		}
		const fromGoogle = event.eventType === "outOfOffice";
		if (event.start?.date && event.end?.date) {
			spans.push({
				startLocal: event.start.date,
				endLocal: addDays(event.end.date, -1),
				allDay: true,
				title: event.summary,
				fromGoogle,
			});
			continue;
		}
		const start = event.start?.dateTime?.slice(0, 16);
		const end = event.end?.dateTime?.slice(0, 16);
		if (!start || !end) {
			continue;
		}
		const startDate = start.slice(0, 10);
		const endDate = end.slice(0, 10);
		if (startDate === endDate || end === `${endDate}T00:00` && addDays(startDate, 1) === endDate) {
			spans.push({ startLocal: start, endLocal: end, allDay: false, title: event.summary, fromGoogle });
			continue;
		}
		for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
			const s = date === startDate ? start : `${date}T00:00`;
			const e = date === endDate ? end : `${addDays(date, 1)}T00:00`;
			if (s !== e) {
				spans.push({ startLocal: s, endLocal: e, allDay: false, title: event.summary, fromGoogle });
			}
		}
	}
	return spans;
}

/** Group spans by every date they touch, for `planRange`. */
export function oooByDate(spans: readonly OooEvent[]): Map<string, OooEvent[]> {
	const map = new Map<string, OooEvent[]>();
	for (const span of spans) {
		const last = span.endLocal.slice(0, 10);
		for (let date = span.startLocal.slice(0, 10); date <= last; date = addDays(date, 1)) {
			map.set(date, [...(map.get(date) ?? []), span]);
		}
	}
	return map;
}
