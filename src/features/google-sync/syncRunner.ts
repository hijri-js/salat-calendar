/**
 * The paced, per-month sync loop (plan §4.6). Framework-free so the retry
 * and pause rules are unit-tested; the hook only turns its callbacks into
 * React state. The server keeps no job state: this loop is the queue.
 */
export interface MonthTotals {
	created: number;
	updated: number;
	deleted: number;
	unchanged: number;
	skipped: number;
	failed: number;
}

export interface ChunkResponse extends MonthTotals {
	calendarId: string;
	source: "aladhan" | "local";
}

/** A failed call to our route; `code` is the route's machine-readable reason. */
export class SyncCallError extends Error {
	constructor(
		readonly status: number,
		readonly code: string | undefined,
	) {
		super(`sync-month answered ${status}`);
		this.name = "SyncCallError";
	}
}

export type PauseReason = "token-expired" | "scope-missing" | "rate-limited" | "failed";

export interface RunOptions {
	chunks: ReadonlyArray<{ from: string; to: string }>;
	post: (chunk: { from: string; to: string }, calendarId: string | undefined) => Promise<ChunkResponse>;
	/** Where to start, for a resume after a pause. */
	startIndex?: number;
	totals?: MonthTotals;
	calendarId?: string;
	/** Waits between months, so the per-user quota is not hammered (plan §5). */
	pacingMs?: number;
	/** Waits before retry 1, 2, ... of one month. */
	backoffMs?: readonly number[];
	/** Longer waits when Google says slow down. */
	rateLimitBackoffMs?: readonly number[];
	sleep?: (ms: number) => Promise<void>;
	signal?: AbortSignal;
	onProgress?: (state: { index: number; totals: MonthTotals; calendarId: string | undefined; usedLocal: boolean }) => void;
}

export type RunOutcome =
	| { status: "done"; totals: MonthTotals; calendarId: string | undefined; usedLocal: boolean }
	| { status: "paused"; index: number; reason: PauseReason; totals: MonthTotals; calendarId: string | undefined; usedLocal: boolean }
	| { status: "aborted"; totals: MonthTotals; calendarId: string | undefined; usedLocal: boolean };

export const EMPTY_TOTALS: MonthTotals = { created: 0, updated: 0, deleted: 0, unchanged: 0, skipped: 0, failed: 0 };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function pauseReasonOf(error: unknown): PauseReason {
	if (error instanceof SyncCallError) {
		if (error.code === "token-expired" || error.status === 401) {
			return "token-expired";
		}
		if (error.code === "scope-missing" || error.status === 403) {
			return "scope-missing";
		}
		if (error.code === "rate-limited" || error.status === 429) {
			return "rate-limited";
		}
	}
	return "failed";
}

/** Add one month's numbers to the running totals. */
export function addTotals(a: MonthTotals, b: MonthTotals): MonthTotals {
	return {
		created: a.created + b.created,
		updated: a.updated + b.updated,
		deleted: a.deleted + b.deleted,
		unchanged: a.unchanged + b.unchanged,
		skipped: a.skipped + b.skipped,
		failed: a.failed + b.failed,
	};
}

export async function runYearSync(options: RunOptions): Promise<RunOutcome> {
	const sleep = options.sleep ?? defaultSleep;
	const pacingMs = options.pacingMs ?? 400;
	const backoff = options.backoffMs ?? [1500, 5000];
	const rateBackoff = options.rateLimitBackoffMs ?? [5000, 15000];
	let totals = options.totals ?? EMPTY_TOTALS;
	let calendarId = options.calendarId;
	let usedLocal = false;

	for (let index = options.startIndex ?? 0; index < options.chunks.length; index++) {
		if (options.signal?.aborted) {
			return { status: "aborted", totals, calendarId, usedLocal };
		}
		let response: ChunkResponse | undefined;
		let lastError: unknown;
		// One try plus two retries (plan §4.6).
		for (let attempt = 0; attempt < 3 && response === undefined; attempt++) {
			try {
				response = await options.post(options.chunks[index]!, calendarId);
			} catch (error) {
				if (options.signal?.aborted) {
					return { status: "aborted", totals, calendarId, usedLocal };
				}
				lastError = error;
				const reason = pauseReasonOf(error);
				// A saved calendar id that no longer works (the calendar was deleted, or
				// Google answers 401/403 for one this app cannot reach): forget it and
				// try again at once; the server then finds or makes a calendar.
				const calendarGone = error instanceof SyncCallError && (error.code === "calendar-gone" || error.status === 404);
				if (calendarId !== undefined && (calendarGone || reason === "token-expired" || reason === "scope-missing")) {
					calendarId = undefined;
					continue;
				}
				if (reason === "token-expired" || reason === "scope-missing") {
					// Retrying cannot fix these; the user must reconnect.
					break;
				}
				if (attempt < 2) {
					const waits = reason === "rate-limited" ? rateBackoff : backoff;
					await sleep(waits[attempt] ?? 0);
					if (options.signal?.aborted) {
						return { status: "aborted", totals, calendarId, usedLocal };
					}
				}
			}
		}
		if (response === undefined) {
			return { status: "paused", index, reason: pauseReasonOf(lastError), totals, calendarId, usedLocal };
		}
		calendarId = response.calendarId;
		usedLocal ||= response.source === "local";
		totals = addTotals(totals, response);
		options.onProgress?.({ index, totals, calendarId, usedLocal });
		if (index < options.chunks.length - 1) {
			await sleep(pacingMs);
		}
	}
	return { status: "done", totals, calendarId, usedLocal };
}
