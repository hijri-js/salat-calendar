import { describe, expect, it, vi } from "vitest";

import { scopesFor, SCOPES } from "@/lib/google/googleAuth";
import { addTotals, EMPTY_TOTALS, runYearSync, SyncCallError, type ChunkResponse } from "@/features/google-sync/syncRunner";

const CHUNKS = [
	{ from: "2026-11-19", to: "2026-11-30" },
	{ from: "2026-12-01", to: "2026-12-31" },
	{ from: "2027-01-01", to: "2027-01-31" },
];

function reply(over: Partial<ChunkResponse> = {}): ChunkResponse {
	return { ...EMPTY_TOTALS, created: 5, calendarId: "cal", source: "aladhan", ...over };
}

const noWait = async () => undefined;

describe("runYearSync", () => {
	it("posts each month in order, adds the totals, and reuses the calendar id", async () => {
		const post = vi.fn<(chunk: { from: string; to: string }, calendarId: string | undefined) => Promise<ChunkResponse>>(async () => reply());
		const outcome = await runYearSync({ chunks: CHUNKS, post, sleep: noWait });
		expect(outcome).toMatchObject({ status: "done", totals: { created: 15 }, calendarId: "cal" });
		expect(post.mock.calls.map((c) => c[0].from)).toEqual(["2026-11-19", "2026-12-01", "2027-01-01"]);
		expect(post.mock.calls.map((c) => c[1])).toEqual([undefined, "cal", "cal"]);
	});

	it("paces months apart but not after the last one", async () => {
		const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
		await runYearSync({ chunks: CHUNKS, post: async () => reply(), sleep, pacingMs: 400 });
		expect(sleep).toHaveBeenCalledTimes(2);
		expect(sleep).toHaveBeenCalledWith(400);
	});

	it("retries a failing month twice, then succeeds", async () => {
		let calls = 0;
		const post = vi.fn(async () => {
			calls += 1;
			if (calls <= 2) {
				throw new SyncCallError(502, "google-error");
			}
			return reply();
		});
		const outcome = await runYearSync({ chunks: CHUNKS.slice(0, 1), post, sleep: noWait });
		expect(outcome.status).toBe("done");
		expect(post).toHaveBeenCalledTimes(3);
	});

	it("pauses on the failing month after two retries and keeps earlier months", async () => {
		const post = vi.fn(async (chunk: { from: string }) => {
			if (chunk.from === "2026-12-01") {
				throw new SyncCallError(502, "google-error");
			}
			return reply();
		});
		const outcome = await runYearSync({ chunks: CHUNKS, post, sleep: noWait });
		expect(outcome).toMatchObject({ status: "paused", index: 1, reason: "failed", totals: { created: 5 } });
		expect(post).toHaveBeenCalledTimes(4);
	});

	it("resumes from the paused month with the saved totals", async () => {
		const post = vi.fn(async () => reply());
		const outcome = await runYearSync({
			chunks: CHUNKS,
			post,
			sleep: noWait,
			startIndex: 1,
			totals: { ...EMPTY_TOTALS, created: 5 },
			calendarId: "cal",
		});
		expect(outcome).toMatchObject({ status: "done", totals: { created: 15 } });
		expect(post).toHaveBeenCalledTimes(2);
	});

	it("does not retry an expired token or a missing permission", async () => {
		for (const [error, reason] of [
			[new SyncCallError(401, "token-expired"), "token-expired"],
			[new SyncCallError(403, "scope-missing"), "scope-missing"],
		] as const) {
			const post = vi.fn(async () => {
				throw error;
			});
			const outcome = await runYearSync({ chunks: CHUNKS, post, sleep: noWait });
			expect(outcome).toMatchObject({ status: "paused", index: 0, reason });
			expect(post).toHaveBeenCalledTimes(1);
		}
	});

	it("retries once without a saved calendar id that Google refuses, even with a 401", async () => {
		const post = vi
			.fn<(chunk: unknown, calendarId: string | undefined) => Promise<ChunkResponse>>()
			.mockRejectedValueOnce(new SyncCallError(401, "token-expired"))
			.mockResolvedValue(reply({ calendarId: "fresh" }));
		const outcome = await runYearSync({ chunks: CHUNKS.slice(0, 1), post, sleep: noWait, calendarId: "deleted-one" });
		expect(post.mock.calls.map((c) => c[1])).toEqual(["deleted-one", undefined]);
		expect(outcome).toMatchObject({ status: "done", calendarId: "fresh" });
	});

	it("still pauses when a 401 persists without a saved calendar id", async () => {
		const post = vi.fn(async (): Promise<ChunkResponse> => {
			throw new SyncCallError(401, "token-expired");
		});
		const outcome = await runYearSync({ chunks: CHUNKS.slice(0, 1), post, sleep: noWait, calendarId: "deleted-one" });
		expect(outcome).toMatchObject({ status: "paused", reason: "token-expired" });
		expect(post).toHaveBeenCalledTimes(2);
	});

	it("backs off longer when rate limited", async () => {
		const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
		const post = vi.fn(async () => {
			throw new SyncCallError(429, "rate-limited");
		});
		const outcome = await runYearSync({ chunks: CHUNKS.slice(0, 1), post, sleep, rateLimitBackoffMs: [111, 222] });
		expect(outcome).toMatchObject({ status: "paused", reason: "rate-limited" });
		expect(sleep.mock.calls.map((c) => c[0])).toEqual([111, 222]);
	});

	it("forgets a calendar that is gone and lets the server make a new one", async () => {
		const post = vi
			.fn<(chunk: unknown, calendarId: string | undefined) => Promise<ChunkResponse>>()
			.mockRejectedValueOnce(new SyncCallError(404, "calendar-gone"))
			.mockResolvedValue(reply({ calendarId: "fresh" }));
		const outcome = await runYearSync({ chunks: CHUNKS.slice(0, 1), post, sleep: noWait, calendarId: "old" });
		expect(post.mock.calls.map((c) => c[1])).toEqual(["old", undefined]);
		expect(outcome).toMatchObject({ status: "done", calendarId: "fresh" });
	});

	it("stops when aborted and reports whether the local fallback was used", async () => {
		const controller = new AbortController();
		const post = vi.fn(async () => {
			controller.abort();
			return reply({ source: "local" });
		});
		const outcome = await runYearSync({ chunks: CHUNKS, post, sleep: noWait, signal: controller.signal });
		expect(outcome).toMatchObject({ status: "aborted", usedLocal: true });
		expect(post).toHaveBeenCalledTimes(1);
	});

	it("reports progress after every month", async () => {
		const seen: number[] = [];
		await runYearSync({ chunks: CHUNKS, post: async () => reply(), sleep: noWait, onProgress: ({ index }) => seen.push(index) });
		expect(seen).toEqual([0, 1, 2]);
	});
});

describe("addTotals", () => {
	it("adds every counter", () => {
		expect(addTotals({ ...EMPTY_TOTALS, failed: 1 }, { ...EMPTY_TOTALS, failed: 2, skipped: 3 })).toMatchObject({ failed: 3, skipped: 3 });
	});
});

describe("scopesFor", () => {
	const base = { ooo: { enabled: false, keywords: [] }, target: { kind: "dedicated" as const } };
	it("asks only for the calendar the app creates by default", () => {
		expect(scopesFor(base)).toEqual([SCOPES.appCreated]);
	});
	it("adds reading for out-of-office and writing for the main calendar", () => {
		expect(scopesFor({ ...base, ooo: { enabled: true, keywords: [] } })).toEqual([SCOPES.appCreated, SCOPES.eventsReadonly]);
		expect(scopesFor({ ooo: { enabled: true, keywords: [] }, target: { kind: "primary" } })).toEqual([
			SCOPES.appCreated,
			SCOPES.eventsReadonly,
			SCOPES.events,
		]);
	});
});
