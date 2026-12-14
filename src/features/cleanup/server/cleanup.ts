/**
 * Remove the app's events (plan §4.6, §4.12). Every delete is limited to
 * events tagged `extendedProperties.private.app = "salat-calendar"`: the
 * list asks Google for the tag and the result is filtered again here, so an
 * untagged event can never reach a delete call. The browser drives the loop;
 * each call handles one page and says whether more remain.
 */
import type { BatchOp } from "@/lib/google/batch";
import { APP_TAG, throwIfRateLimited, type GoogleClient, type GoogleEvent } from "@/lib/google/client";

/** Events deleted per call: two batches, so a call stays well inside Worker limits. */
export const CLEANUP_PAGE_SIZE = 100;

const TAG_FILTER = { privateExtendedProperty: `app=${APP_TAG}`, showDeleted: "false" };

/** Ours and still on the calendar. */
function isLiveAppEvent(event: GoogleEvent): boolean {
	return event.status !== "cancelled" && event.extendedProperties?.private?.app === APP_TAG;
}

/** How many events of ours are on the calendar, for the confirm dialog. */
export async function countAppEvents(client: GoogleClient, calendarId: string): Promise<number> {
	const events = await client.listEvents(calendarId, { ...TAG_FILTER, fields: "items(id,status,extendedProperties),nextPageToken" });
	return events.filter(isLiveAppEvent).length;
}

export interface CleanupPage {
	deleted: number;
	failed: number;
	/** True when another page is waiting after this one. */
	more: boolean;
}

export async function deleteAppEventsPage(client: GoogleClient, calendarId: string): Promise<CleanupPage> {
	const page = await client.listEventsPage(calendarId, { ...TAG_FILTER, maxResults: String(CLEANUP_PAGE_SIZE) });
	const ours = page.items.filter(isLiveAppEvent);
	const base = `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
	const ops: BatchOp[] = ours.map((event, n) => ({ id: `d${n}`, method: "DELETE", path: `${base}/${encodeURIComponent(event.id)}` }));
	const results = ops.length > 0 ? await client.batch(ops) : [];
	throwIfRateLimited(results);
	let deleted = 0;
	let failed = 0;
	for (const result of results) {
		// 410 Gone: already deleted, which is the goal.
		if ((result.status >= 200 && result.status < 300) || result.status === 410) {
			deleted += 1;
		} else {
			failed += 1;
		}
	}
	return { deleted, failed, more: page.nextPageToken !== undefined };
}

/**
 * Delete the dedicated calendar itself, but only when nothing is left in it:
 * a hand-made event the user put there keeps the calendar. The primary
 * calendar is never deleted.
 */
export async function deleteCalendarIfEmpty(client: GoogleClient, calendarId: string): Promise<{ calendarDeleted: boolean }> {
	if (calendarId === "primary") {
		throw new RangeError("The primary calendar cannot be removed");
	}
	const left = await client.listEventsPage(calendarId, { showDeleted: "false", maxResults: "1", fields: "items(id)" });
	if (left.items.length > 0) {
		return { calendarDeleted: false };
	}
	await client.deleteCalendar(calendarId);
	return { calendarDeleted: true };
}
