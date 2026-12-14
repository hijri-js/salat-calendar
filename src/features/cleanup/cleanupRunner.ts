/**
 * The paged delete loop (plan §4.6, "Cleaning"): the browser calls the route
 * for one page at a time until nothing is left. Framework-free so the retry,
 * stuck and pause rules are unit-tested. The server keeps no job state.
 */
export interface PageResult {
	deleted: number;
	failed: number;
	more: boolean;
}

/** A failed call to our route; `code` is the route's machine-readable reason. */
export class CleanupCallError extends Error {
	constructor(
		readonly status: number,
		readonly code: string | undefined,
	) {
		super(`cleanup answered ${status}`);
		this.name = "CleanupCallError";
	}
}

export type CleanupPauseReason = "token-expired" | "scope-missing" | "rate-limited" | "calendar-gone" | "failed";

export function pauseReasonOf(error: unknown): CleanupPauseReason {
	if (error instanceof CleanupCallError) {
		if (error.code === "token-expired" || error.status === 401) {
			return "token-expired";
		}
		if (error.code === "scope-missing" || error.status === 403) {
			return "scope-missing";
		}
		if (error.code === "rate-limited" || error.status === 429) {
			return "rate-limited";
		}
		if (error.code === "calendar-gone" || error.status === 404) {
			return "calendar-gone";
		}
	}
	return "failed";
}

export interface CleanupRunOptions {
	deletePage: () => Promise<PageResult>;
	/** Called once everything is deleted without failures, when the calendar itself should go. */
	finish?: () => Promise<{ calendarDeleted: boolean }>;
	pacingMs?: number;
	backoffMs?: readonly number[];
	rateLimitBackoffMs?: readonly number[];
	sleep?: (ms: number) => Promise<void>;
	signal?: AbortSignal;
	onProgress?: (totals: { deleted: number; failed: number }) => void;
}

export type CleanupOutcome =
	| { status: "done"; deleted: number; failed: number; calendarDeleted: boolean }
	| { status: "paused"; reason: CleanupPauseReason; deleted: number; failed: number }
	| { status: "aborted"; deleted: number; failed: number };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runCleanup(options: CleanupRunOptions): Promise<CleanupOutcome> {
	const sleep = options.sleep ?? defaultSleep;
	const pacingMs = options.pacingMs ?? 500;
	const backoff = options.backoffMs ?? [1500, 5000];
	const rateBackoff = options.rateLimitBackoffMs ?? [5000, 15000];
	let deleted = 0;
	let failed = 0;

	/** One try plus two retries; auth and permission errors are not retried. */
	async function withRetry<T>(call: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; reason: CleanupPauseReason } | { ok: "aborted" }> {
		let reason: CleanupPauseReason = "failed";
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				return { ok: true, value: await call() };
			} catch (error) {
				if (options.signal?.aborted) {
					return { ok: "aborted" };
				}
				reason = pauseReasonOf(error);
				if (reason === "token-expired" || reason === "scope-missing" || reason === "calendar-gone") {
					break;
				}
				if (attempt < 2) {
					await sleep((reason === "rate-limited" ? rateBackoff : backoff)[attempt] ?? 0);
				}
			}
		}
		return { ok: false, reason };
	}

	for (;;) {
		if (options.signal?.aborted) {
			return { status: "aborted", deleted, failed };
		}
		const page = await withRetry(options.deletePage);
		if (page.ok === "aborted") {
			return { status: "aborted", deleted, failed };
		}
		if (!page.ok) {
			return { status: "paused", reason: page.reason, deleted, failed };
		}
		deleted += page.value.deleted;
		// Events that failed come back on the next list, so the highest page count is the stuck total.
		failed = Math.max(failed, page.value.failed);
		options.onProgress?.({ deleted, failed });
		// Failed events come back on the next list; stop when a page made no progress.
		if (!page.value.more || page.value.deleted === 0) {
			break;
		}
		await sleep(pacingMs);
	}

	let calendarDeleted = false;
	if (options.finish && failed === 0) {
		const result = await withRetry(options.finish);
		if (result.ok === "aborted") {
			return { status: "aborted", deleted, failed };
		}
		if (!result.ok) {
			return { status: "paused", reason: result.reason, deleted, failed };
		}
		calendarDeleted = result.value.calendarDeleted;
	}
	return { status: "done", deleted, failed, calendarDeleted };
}
