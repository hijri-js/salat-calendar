import { countAppEvents, deleteAppEventsPage, deleteCalendarIfEmpty } from "@/features/cleanup/server";
import { createGoogleClient, GoogleApiError } from "@/lib/google/client";
import { fail, googleErrorResponse, readGuardedJson } from "@/lib/google/routeGuards";
import { cleanupRequestSchema } from "@/lib/sync/schema";

/** `POST /api/calendar/cleanup` — count, delete one page of, or finish removing the app's events (plan §4.6). */
const MAX_BODY_BYTES = 1_000;

export async function POST(request: Request) {
	const guarded = await readGuardedJson(request, MAX_BODY_BYTES);
	if (guarded instanceof Response) {
		return guarded;
	}
	const parsed = cleanupRequestSchema.safeParse(guarded.body);
	if (!parsed.success) {
		return fail(400, "Invalid request", { issues: parsed.error.issues });
	}
	const { action, calendarId } = parsed.data;
	const client = createGoogleClient(guarded.token);
	try {
		if (action === "count") {
			return Response.json({ count: await countAppEvents(client, calendarId) });
		}
		if (action === "delete") {
			return Response.json(await deleteAppEventsPage(client, calendarId));
		}
		return Response.json(await deleteCalendarIfEmpty(client, calendarId));
	} catch (error) {
		if (error instanceof GoogleApiError) {
			return googleErrorResponse(error);
		}
		return fail(502, "Cleanup failed", { code: "failed" });
	}
}
