import { describe, expect, it, vi } from "vitest";

import { CleanupCallError, runCleanup, type PageResult } from "@/features/cleanup/cleanupRunner";

const noWait = async () => undefined;
const page = (deleted: number, more: boolean, failed = 0): PageResult => ({ deleted, failed, more });

function pages(...results: PageResult[]) {
	let n = 0;
	return vi.fn(async () => results[Math.min(n++, results.length - 1)]!);
}

describe("runCleanup", () => {
	it("keeps deleting pages until none remain and adds the counts", async () => {
		const deletePage = pages(page(100, true), page(100, true), page(37, false));
		const outcome = await runCleanup({ deletePage, sleep: noWait });
		expect(outcome).toEqual({ status: "done", deleted: 237, failed: 0, calendarDeleted: false });
		expect(deletePage).toHaveBeenCalledTimes(3);
	});

	it("reports progress after every page and paces between them", async () => {
		const seen: number[] = [];
		const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
		await runCleanup({ deletePage: pages(page(100, true), page(5, false)), sleep, pacingMs: 123, onProgress: ({ deleted }) => seen.push(deleted) });
		expect(seen).toEqual([100, 105]);
		expect(sleep).toHaveBeenCalledTimes(1);
		expect(sleep).toHaveBeenCalledWith(123);
	});

	it("stops when a page makes no progress, so a stuck event cannot loop forever", async () => {
		const deletePage = pages(page(50, true, 0), page(0, true, 3));
		const outcome = await runCleanup({ deletePage, sleep: noWait });
		expect(outcome).toEqual({ status: "done", deleted: 50, failed: 3, calendarDeleted: false });
		expect(deletePage).toHaveBeenCalledTimes(2);
	});

	it("counts stuck events once, not once per page", async () => {
		const outcome = await runCleanup({ deletePage: pages(page(99, true, 1), page(99, true, 1), page(10, false, 1)), sleep: noWait });
		expect(outcome).toMatchObject({ deleted: 208, failed: 1 });
	});

	it("keeps the stuck count and skips the calendar when an earlier page had failures", async () => {
		const finish = vi.fn(async () => ({ calendarDeleted: true }));
		const outcome = await runCleanup({ deletePage: pages(page(98, true, 2), page(40, false, 0)), finish, sleep: noWait });
		expect(outcome).toMatchObject({ deleted: 138, failed: 2, calendarDeleted: false });
		expect(finish).not.toHaveBeenCalled();
	});

	it("removes the calendar only after a clean run, and not when events failed", async () => {
		const finish = vi.fn(async () => ({ calendarDeleted: true }));
		expect(await runCleanup({ deletePage: pages(page(3, false)), finish, sleep: noWait })).toMatchObject({ calendarDeleted: true });
		expect(finish).toHaveBeenCalledTimes(1);
		finish.mockClear();
		expect(await runCleanup({ deletePage: pages(page(2, false, 1)), finish, sleep: noWait })).toMatchObject({ calendarDeleted: false, failed: 1 });
		expect(finish).not.toHaveBeenCalled();
	});

	it("retries a failing call twice and then succeeds", async () => {
		let calls = 0;
		const deletePage = vi.fn(async () => {
			calls += 1;
			if (calls <= 2) {
				throw new CleanupCallError(502, "google-error");
			}
			return page(4, false);
		});
		expect(await runCleanup({ deletePage, sleep: noWait })).toMatchObject({ status: "done", deleted: 4 });
		expect(deletePage).toHaveBeenCalledTimes(3);
	});

	it("pauses after two retries and keeps what was deleted", async () => {
		let calls = 0;
		const deletePage = vi.fn(async () => {
			calls += 1;
			if (calls > 1) {
				throw new CleanupCallError(502, "google-error");
			}
			return page(100, true);
		});
		expect(await runCleanup({ deletePage, sleep: noWait })).toEqual({ status: "paused", reason: "failed", deleted: 100, failed: 0 });
		expect(deletePage).toHaveBeenCalledTimes(4);
	});

	it("does not retry an expired token, a missing permission or a vanished calendar", async () => {
		for (const [error, reason] of [
			[new CleanupCallError(401, "token-expired"), "token-expired"],
			[new CleanupCallError(403, "scope-missing"), "scope-missing"],
			[new CleanupCallError(404, "calendar-gone"), "calendar-gone"],
		] as const) {
			const deletePage = vi.fn(async (): Promise<PageResult> => {
				throw error;
			});
			expect(await runCleanup({ deletePage, sleep: noWait })).toMatchObject({ status: "paused", reason });
			expect(deletePage).toHaveBeenCalledTimes(1);
		}
	});

	it("backs off longer when rate limited", async () => {
		const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
		const deletePage = vi.fn(async (): Promise<PageResult> => {
			throw new CleanupCallError(429, "rate-limited");
		});
		await runCleanup({ deletePage, sleep, rateLimitBackoffMs: [11, 22] });
		expect(sleep.mock.calls.map((c) => c[0])).toEqual([11, 22]);
	});

	it("stops when aborted", async () => {
		const controller = new AbortController();
		const deletePage = vi.fn(async () => {
			controller.abort();
			return page(10, true);
		});
		expect(await runCleanup({ deletePage, sleep: noWait, signal: controller.signal })).toMatchObject({ status: "aborted", deleted: 10 });
		expect(deletePage).toHaveBeenCalledTimes(1);
	});
});
