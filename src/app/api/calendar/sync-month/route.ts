import { NextResponse } from "next/server";

import { createGoogleClient, GoogleApiError, syncMonth } from "@/features/google-sync/server";
import { fail, googleErrorResponse, readGuardedJson } from "@/lib/google/routeGuards";
import { getTimingsCache } from "@/lib/prayer-data/cache";
import { getTimingsForRange } from "@/lib/prayer-data/preview";
import { syncMonthRequestSchema } from "@/lib/sync/schema";

/** `POST /api/calendar/sync-month` — sync one month chunk to Google Calendar (plan §4.4). */
const MAX_BODY_BYTES = 30_000;

export async function POST(request: Request) {
	const guarded = await readGuardedJson(request, MAX_BODY_BYTES);
	if (guarded instanceof Response) {
		return guarded;
	}
	const parsed = syncMonthRequestSchema.safeParse(guarded.body);
	if (!parsed.success) {
		return fail(400, "Invalid request", { issues: parsed.error.issues });
	}
	const { config, from, to, syncBatchId, calendarId } = parsed.data;
	const place = config.location;

	try {
		const result = await syncMonth(
			{ config, from, to, syncBatchId, calendarId },
			{
				client: createGoogleClient(guarded.token),
				// Times always come from AlAdhan (cached) or the local engine, never from the client.
				getTimings: (range) =>
					getTimingsForRange(
						{
							latitude: place.latitude,
							longitude: place.longitude,
							timezone: place.timezone!,
							method: config.method,
							school: config.school,
							...range,
						},
						{ cache: getTimingsCache() },
					),
			},
		);
		return NextResponse.json(result);
	} catch (error) {
		if (error instanceof GoogleApiError) {
			return googleErrorResponse(error);
		}
		if (error instanceof RangeError) {
			return fail(400, error.message);
		}
		return fail(502, "Sync failed", { code: "failed" });
	}
}
