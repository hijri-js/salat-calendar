import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/calendar/sync-month/route";
import { defaultConfig } from "@/features/wizard";

const ORIGIN = "http://localhost:3200";
const CONFIG = { ...defaultConfig, location: { latitude: 51.5, longitude: -0.1, timezone: "Europe/London", label: "London" } };
const BODY = { config: CONFIG, from: "2026-11-01", to: "2026-11-30", syncBatchId: "3f2b8c1e-5d4a-4e8b-9a1c-7d6e5f4a3b2c" };

function call(init: { headers?: Record<string, string | undefined>; body?: unknown; raw?: string } = {}) {
	const headers: Record<string, string> = { origin: ORIGIN, authorization: "Bearer ya29.test-token", "content-type": "application/json" };
	for (const [key, value] of Object.entries(init.headers ?? {})) {
		if (value === undefined) {
			delete headers[key];
		} else {
			headers[key] = value;
		}
	}
	return POST(new Request(`${ORIGIN}/api/calendar/sync-month`, { method: "POST", headers, body: init.raw ?? JSON.stringify(init.body ?? BODY) }));
}

afterEach(() => vi.unstubAllGlobals());

describe("POST /api/calendar/sync-month validation", () => {
	it("rejects a missing or foreign Origin", async () => {
		expect((await call({ headers: { origin: undefined } })).status).toBe(403);
		expect((await call({ headers: { origin: "https://evil.example" } })).status).toBe(403);
	});
	it("rejects a missing or malformed token before reading the body", async () => {
		for (const authorization of [undefined, "", "Bearer", "Basic abc", "Bearer a b"]) {
			const response = await call({ headers: { authorization } });
			expect(response.status).toBe(401);
			expect((await response.json()).code).toBe("no-token");
		}
	});
	it("rejects other content types, oversize and non-JSON bodies", async () => {
		expect((await call({ headers: { "content-type": "text/plain" } })).status).toBe(415);
		expect((await call({ raw: " ".repeat(31_000) })).status).toBe(413);
		expect((await call({ raw: "{nope" })).status).toBe(400);
	});
	it("enforces the schema caps: range, offsets, timezone, batch id", async () => {
		expect((await call({ body: { ...BODY, to: "2026-12-15" } })).status).toBe(400);
		expect((await call({ body: { ...BODY, to: "2026-10-01" } })).status).toBe(400);
		const wild = { ...CONFIG, defaults: { ...CONFIG.defaults, offsetMin: 500 } };
		expect((await call({ body: { ...BODY, config: wild } })).status).toBe(400);
		const noZone = { ...CONFIG, location: { latitude: 1, longitude: 1 } };
		expect((await call({ body: { ...BODY, config: noZone } })).status).toBe(400);
		expect((await call({ body: { ...BODY, syncBatchId: "not-a-uuid" } })).status).toBe(400);
	});
	it("never puts the token in a response", async () => {
		const response = await call({ body: { ...BODY, syncBatchId: "x" } });
		expect(await response.text()).not.toContain("ya29.test-token");
	});
	it("maps an expired token from Google to 401 token-expired", async () => {
		vi.stubGlobal("fetch", vi.fn(async (url: string) => {
			if (String(url).includes("calendar/v3/calendars")) {
				return new Response(JSON.stringify({ error: { errors: [{ reason: "authError" }] } }), { status: 401 });
			}
			return new Response("{}", { status: 500 });
		}));
		const response = await call({ body: { ...BODY, calendarId: "c", to: "2026-11-02", config: { ...CONFIG, ooo: { enabled: false, keywords: [] } } } });
		expect(response.status).toBe(401);
		expect((await response.json()).code).toBe("token-expired");
	});
});
