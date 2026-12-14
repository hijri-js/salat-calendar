import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/calendar/cleanup/route";

const ORIGIN = "http://localhost:3200";
const BODY = { action: "count", calendarId: "abc123@group.calendar.google.com" };

function call(init: { headers?: Record<string, string | undefined>; body?: unknown; raw?: string } = {}) {
	const headers: Record<string, string> = { origin: ORIGIN, authorization: "Bearer ya29.test-token", "content-type": "application/json" };
	for (const [key, value] of Object.entries(init.headers ?? {})) {
		if (value === undefined) {
			delete headers[key];
		} else {
			headers[key] = value;
		}
	}
	return POST(new Request(`${ORIGIN}/api/calendar/cleanup`, { method: "POST", headers, body: init.raw ?? JSON.stringify(init.body ?? BODY) }));
}

const googleSays = (status: number, body: unknown) =>
	vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("POST /api/calendar/cleanup guards", () => {
	it("rejects a missing or foreign Origin", async () => {
		expect((await call({ headers: { origin: undefined } })).status).toBe(403);
		expect((await call({ headers: { origin: "https://evil.example" } })).status).toBe(403);
	});
	it("rejects a missing or malformed token", async () => {
		for (const authorization of [undefined, "", "Bearer", "Basic abc", "Bearer a b"]) {
			const response = await call({ headers: { authorization } });
			expect(response.status).toBe(401);
			expect((await response.json()).code).toBe("no-token");
		}
	});
	it("rejects other content types, oversize and non-JSON bodies", async () => {
		expect((await call({ headers: { "content-type": "text/plain" } })).status).toBe(415);
		expect((await call({ raw: " ".repeat(2_000) })).status).toBe(413);
		expect((await call({ raw: "{nope" })).status).toBe(400);
	});
	it("validates the body", async () => {
		expect((await call({ body: { action: "wipe", calendarId: "c" } })).status).toBe(400);
		expect((await call({ body: { action: "count" } })).status).toBe(400);
		expect((await call({ body: { action: "count", calendarId: "a/../b" } })).status).toBe(400);
		expect((await call({ body: { action: "finish", calendarId: "primary" } })).status).toBe(400);
		// An email-style id is someone's main calendar, never ours to delete.
		expect((await call({ body: { action: "finish", calendarId: "someone@gmail.com" } })).status).toBe(400);
	});
	it("never puts the token in a response", async () => {
		expect(await (await call({ body: { action: "x" } })).text()).not.toContain("ya29.test-token");
	});
});

describe("POST /api/calendar/cleanup actions", () => {
	it("counts only our tagged events", async () => {
		googleSays(200, {
			items: [
				{ id: "a", status: "confirmed", extendedProperties: { private: { app: "salat-calendar" } } },
				{ id: "b", status: "confirmed" },
			],
		});
		const response = await call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ count: 1 });
	});
	it("maps an expired token and a vanished calendar", async () => {
		googleSays(401, { error: { errors: [{ reason: "authError" }] } });
		expect((await (await call()).json()).code).toBe("token-expired");
		googleSays(404, { error: { errors: [{ reason: "notFound" }] } });
		expect((await call()).status).toBe(404);
	});
});
