import { NextResponse } from "next/server";

import { createGoogleClient, GoogleApiError, syncMonth } from "@/features/google-sync/server";
import { getTimingsCache } from "@/lib/prayer-data/cache";
import { getTimingsForRange } from "@/lib/prayer-data/preview";
import { syncMonthRequestSchema } from "@/lib/sync/schema";

/** `POST /api/calendar/sync-month` — sync one month chunk to Google Calendar (plan §4.4). */
const MAX_BODY_BYTES = 30_000;
const MAX_TOKEN_LENGTH = 2_048;

function fail(status: number, error: string, extra: Record<string, unknown> = {}) {
	return NextResponse.json({ error, ...extra }, { status });
}

/**
 * Unlike the public preview route, a missing `Origin` is rejected: this route
 * acts on a user's calendar, and the browser always sends `Origin` on a POST.
 */
function isSameOrigin(request: Request): boolean {
	return request.headers.get("origin") === new URL(request.url).origin;
}

function bearerToken(request: Request): string | undefined {
	const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(request.headers.get("authorization") ?? "");
	return match && match[1]!.length <= MAX_TOKEN_LENGTH ? match[1] : undefined;
}

export async function POST(request: Request) {
	if (!isSameOrigin(request)) {
		return fail(403, "Cross-origin requests are not allowed");
	}
	const token = bearerToken(request);
	if (token === undefined) {
		return fail(401, "Missing Google access token", { code: "no-token" });
	}
	if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
		return fail(415, "Content-Type must be application/json");
	}
	if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) {
		return fail(413, "Request body too large");
	}
	const text = await request.text();
	if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
		return fail(413, "Request body too large");
	}
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return fail(400, "Request body must be JSON");
	}
	const parsed = syncMonthRequestSchema.safeParse(body);
	if (!parsed.success) {
		return fail(400, "Invalid request", { issues: parsed.error.issues });
	}
	const { config, from, to, syncBatchId, calendarId } = parsed.data;
	const place = config.location;

	try {
		const result = await syncMonth(
			{ config, from, to, syncBatchId, calendarId },
			{
				client: createGoogleClient(token),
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
			if (error.status === 401) {
				return fail(401, "Google rejected the access token", { code: "token-expired" });
			}
			if (error.status === 429 || (error.status === 403 && /rate/i.test(error.reason))) {
				return fail(429, "Google is rate limiting this account", { code: "rate-limited" });
			}
			if (error.status === 403 && /insufficient/i.test(error.reason)) {
				return fail(403, "Google denied access: a permission is missing", { code: "scope-missing" });
			}
			if (error.status === 404) {
				return fail(404, "The calendar was not found", { code: "calendar-gone" });
			}
			return fail(502, "Google Calendar failed", { code: "google-error" });
		}
		if (error instanceof RangeError) {
			return fail(400, error.message);
		}
		return fail(502, "Sync failed", { code: "failed" });
	}
}
