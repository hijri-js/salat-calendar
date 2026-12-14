/**
 * Guards shared by the routes that act on a user's Google Calendar
 * (`sync-month`, `cleanup`): same-origin, bearer token, bounded JSON body,
 * and one mapping from Google's errors to our status codes (plan §4.12).
 * Standard `Request`/`Response` only, so the helpers need no framework.
 */
import { GoogleApiError } from "./client";

const MAX_TOKEN_LENGTH = 2_048;

export function fail(status: number, error: string, extra: Record<string, unknown> = {}): Response {
	return Response.json({ error, ...extra }, { status });
}

/**
 * Unlike the public preview route, a missing `Origin` is rejected: these
 * routes act on a user's calendar, and the browser always sends `Origin` on
 * a POST.
 */
export function isSameOrigin(request: Request): boolean {
	return request.headers.get("origin") === new URL(request.url).origin;
}

export function bearerToken(request: Request): string | undefined {
	const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(request.headers.get("authorization") ?? "");
	return match && match[1]!.length <= MAX_TOKEN_LENGTH ? match[1] : undefined;
}

/** Origin, token, content type and size checks, then the parsed JSON. Returns a `Response` on any failure. */
export async function readGuardedJson(
	request: Request,
	maxBytes: number,
): Promise<{ token: string; body: unknown } | Response> {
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
	if (Number(request.headers.get("content-length") ?? "0") > maxBytes) {
		return fail(413, "Request body too large");
	}
	const text = await request.text();
	if (new TextEncoder().encode(text).length > maxBytes) {
		return fail(413, "Request body too large");
	}
	try {
		return { token, body: JSON.parse(text) };
	} catch {
		return fail(400, "Request body must be JSON");
	}
}

/** Our status code and machine-readable reason for a failed Google call. */
export function googleErrorResponse(error: GoogleApiError): Response {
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
