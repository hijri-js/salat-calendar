/**
 * Find or create the dedicated "Salat" calendar (plan §4.7). The narrow
 * `calendar.app.created` scope may or may not let us list it again (spike 1);
 * if listing fails we create a new one, and the browser keeps the id.
 */
import type { TitleLocale } from "@/lib/prayer-engine/types";

import { GoogleApiError, type GoogleClient } from "@/lib/google/client";

/** Written into the calendar description so it can be recognised later. */
export const CALENDAR_MARKER = "salat-calendar";

export function calendarName(locale: TitleLocale): string {
	return locale === "ar" ? "الصلاة" : "Salat";
}

export async function resolveCalendarId(
	client: GoogleClient,
	options: { target: "dedicated" | "primary"; calendarId?: string; locale: TitleLocale; timeZone?: string },
): Promise<string> {
	if (options.target === "primary") {
		return "primary";
	}
	if (options.calendarId) {
		return options.calendarId;
	}
	try {
		const found = (await client.listCalendars()).find((c) => c.description?.includes(CALENDAR_MARKER));
		if (found) {
			return found.id;
		}
	} catch (error) {
		// A token that cannot list calendars is expected with the narrow scope;
		// an expired token must still surface.
		if (!(error instanceof GoogleApiError) || error.status === 401) {
			throw error;
		}
	}
	const created = await client.createCalendar({
		summary: calendarName(options.locale),
		description: `${CALENDAR_MARKER}: prayer times, managed by salat-calendar`,
		timeZone: options.timeZone,
	});
	return created.id;
}
