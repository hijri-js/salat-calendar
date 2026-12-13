import { describe, expect, it } from "vitest";

import { boundaryOf, encodeBatch, parseBatch, splitBatches } from "@/features/google-sync/server/batch";

describe("encodeBatch", () => {
	it("writes one application/http part per op, closed by the boundary", () => {
		const text = encodeBatch(
			[
				{ id: "i0", method: "POST", path: "/calendar/v3/calendars/c/events", body: { id: "sc1" } },
				{ id: "d0", method: "DELETE", path: "/calendar/v3/calendars/c/events/sc2" },
			],
			"bnd",
		);
		expect(text.startsWith("--bnd\r\nContent-Type: application/http\r\nContent-ID: <i0>")).toBe(true);
		expect(text).toContain('POST /calendar/v3/calendars/c/events\r\nContent-Type: application/json\r\n\r\n{"id":"sc1"}');
		expect(text).toContain("DELETE /calendar/v3/calendars/c/events/sc2");
		expect(text.endsWith("\r\n--bnd--\r\n")).toBe(true);
	});
});

describe("parseBatch", () => {
	const response = [
		"--resp",
		"Content-Type: application/http",
		"Content-ID: <response-i0>",
		"",
		"HTTP/1.1 200 OK",
		"Content-Type: application/json; charset=UTF-8",
		"",
		'{"id":"sc1"}',
		"--resp",
		"Content-Type: application/http",
		"Content-ID: <response-i1>",
		"",
		"HTTP/1.1 409 Conflict",
		"Content-Type: application/json",
		"",
		'{"error":{"code":409}}',
		"--resp",
		"Content-Type: application/http",
		"Content-ID: <response-d0>",
		"",
		"HTTP/1.1 204 No Content",
		"",
		"",
		"--resp--",
	].join("\r\n");

	it("reads status and body per part, including partial failures", () => {
		const results = parseBatch(response, "resp");
		expect(results.map((r) => [r.id, r.status])).toEqual([
			["i0", 200],
			["i1", 409],
			["d0", 204],
		]);
		expect(results[0]!.body).toEqual({ id: "sc1" });
		expect(results[2]!.body).toBeUndefined();
	});

	it("skips parts it cannot read", () => {
		expect(parseBatch("--resp\r\nnonsense\r\n--resp--", "resp")).toEqual([]);
	});
});

describe("boundaryOf / splitBatches", () => {
	it("reads the boundary, quoted or not", () => {
		expect(boundaryOf("multipart/mixed; boundary=batch_abc")).toBe("batch_abc");
		expect(boundaryOf('multipart/mixed; boundary="batch_abc"')).toBe("batch_abc");
		expect(boundaryOf("application/json")).toBeUndefined();
	});
	it("splits into batches of at most the limit", () => {
		const sizes = splitBatches(Array.from({ length: 155 }, (_, i) => i)).map((b) => b.length);
		expect(sizes).toEqual([50, 50, 50, 5]);
	});
});
