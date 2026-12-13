/**
 * Remembers the id of the dedicated "Salat" calendar in this browser, so a
 * reload syncs into the same calendar instead of creating another one.
 * Spike 1 (plan §10): the narrow `calendar.app.created` scope cannot list
 * the calendar again, so the browser has to keep its id. The id names a
 * calendar; it is not a credential and gives no access without a token.
 * Never throws: private windows and blocked site data just forget it.
 */
export const CALENDAR_ID_KEY = "salat-calendar:google-calendar-id";

const VALID_ID = /^[A-Za-z0-9._@-]{1,200}$/;

export function readCalendarId(): string | undefined {
	try {
		const value = globalThis.localStorage?.getItem(CALENDAR_ID_KEY);
		return value && VALID_ID.test(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

export function writeCalendarId(id: string): void {
	try {
		if (VALID_ID.test(id)) {
			globalThis.localStorage?.setItem(CALENDAR_ID_KEY, id);
		}
	} catch {
		// Storage unavailable: the next sync makes a new calendar.
	}
}

export function clearCalendarId(): void {
	try {
		globalThis.localStorage?.removeItem(CALENDAR_ID_KEY);
	} catch {
		// Nothing to clear.
	}
}
