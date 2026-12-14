"use client";

/**
 * Drives the Google year sync from the browser (plan §4.4, §4.6): asks for a
 * token, then posts one month at a time through `runYearSync`. The token and
 * the calendar id live in refs only; nothing is stored.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { SyncConfig } from "@/lib/prayer-engine/types";
import { chunkDays, monthChunks, todayIn, yearRange } from "@/lib/sync/chunks";

import { readCalendarId, writeCalendarId } from "@/lib/google/calendarMemory";
import { AuthError, loadGoogleScript, requestToken, scopesFor, type AuthFailure } from "@/lib/google/googleAuth";
import {
	EMPTY_TOTALS,
	runYearSync,
	SyncCallError,
	type ChunkResponse,
	type MonthTotals,
	type PauseReason,
	type RunOutcome,
} from "./syncRunner";

export type YearSyncState =
	| { status: "idle" }
	| { status: "connecting" }
	| { status: "running"; done: number; total: number; doneDays: number; totalDays: number; totals: MonthTotals }
	| { status: "paused"; reason: PauseReason; done: number; total: number; doneDays: number; totalDays: number; totals: MonthTotals }
	| { status: "done"; totals: MonthTotals; usedLocal: boolean; from: string; to: string }
	| { status: "authError"; code: AuthFailure };

interface Run {
	config: SyncConfig;
	syncBatchId: string;
	chunks: Array<{ from: string; to: string }>;
	from: string;
	to: string;
	index: number;
	totals: MonthTotals;
	calendarId: string | undefined;
	totalDays: number;
	usedLocal: boolean;
}

/** Days finished before chunk `index`. */
function daysBefore(chunks: Run["chunks"], index: number): number {
	return chunks.slice(0, index).reduce((sum, chunk) => sum + chunkDays(chunk), 0);
}

async function postChunk(
	token: string,
	run: Run,
	chunk: { from: string; to: string },
	calendarId: string | undefined,
	signal: AbortSignal,
): Promise<ChunkResponse> {
	let response: Response;
	try {
		response = await fetch("/api/calendar/sync-month", {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
			body: JSON.stringify({ config: run.config, ...chunk, syncBatchId: run.syncBatchId, calendarId }),
			signal,
		});
	} catch (error) {
		if (signal.aborted) {
			throw error;
		}
		throw new SyncCallError(0, "network");
	}
	if (!response.ok) {
		const body: { code?: string } = await response.json().catch(() => ({}));
		throw new SyncCallError(response.status, body.code);
	}
	return (await response.json()) as ChunkResponse;
}

export function useYearSync(config: SyncConfig) {
	const [state, setState] = useState<YearSyncState>({ status: "idle" });
	const token = useRef<{ value: string; expiresAt: number; scopes: string[] } | null>(null);
	const mounted = useRef(true);
	/** The Salat calendar from an earlier run in this tab, so "Sync again" reuses it. */
	const lastCalendar = useRef<{ id: string; target: string } | null>(null);
	const run = useRef<Run | null>(null);
	const busy = useRef(false);
	const abort = useRef<AbortController | null>(null);

	// Load Google's script when the card appears, so the click can open the popup at once.
	useEffect(() => {
		loadGoogleScript().catch(() => undefined);
	}, []);
	// Leaving the step stops the loop and drops the token.
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			abort.current?.abort();
			token.current = null;
		};
	}, []);

	const loop = useCallback(async (current: Run) => {
		const controller = new AbortController();
		abort.current = controller;
		const total = current.chunks.length;
		const show = (index: number): { done: number; doneDays: number } => ({
			done: index,
			doneDays: daysBefore(current.chunks, index),
		});
		setState({
			status: "running",
			total,
			totalDays: current.totalDays,
			totals: current.totals,
			...show(current.index),
		});
		const outcome: RunOutcome = await runYearSync({
			chunks: current.chunks,
			startIndex: current.index,
			totals: current.totals,
			calendarId: current.calendarId,
			signal: controller.signal,
			post: (chunk, calendarId) => postChunk(token.current?.value ?? "", current, chunk, calendarId, controller.signal),
			onProgress: ({ index, totals }) => {
				current.index = index + 1;
				current.totals = totals;
				setState({ status: "running", total, totalDays: current.totalDays, totals, ...show(index + 1) });
			},
		});
		current.totals = outcome.totals;
		current.calendarId = outcome.calendarId;
		if (outcome.calendarId) {
			lastCalendar.current = { id: outcome.calendarId, target: current.config.target.kind };
			if (current.config.target.kind === "dedicated") {
				writeCalendarId(outcome.calendarId);
			}
		}
		current.usedLocal ||= outcome.usedLocal;
		if (outcome.status === "aborted") {
			return;
		}
		if (outcome.status === "paused") {
			current.index = outcome.index;
			setState({
				status: "paused",
				reason: outcome.reason,
				total,
				totalDays: current.totalDays,
				totals: outcome.totals,
				...show(outcome.index),
			});
			return;
		}
		setState({ status: "done", totals: outcome.totals, usedLocal: current.usedLocal, from: current.from, to: current.to });
	}, []);

	/** Start a fresh year sync, or resume a paused one. Call from a click handler. */
	const start = useCallback(async () => {
		const timeZone = config.location.timezone;
		if (busy.current || timeZone === undefined || timeZone === "") {
			return;
		}
		busy.current = true;
		try {
			// Resume an unfinished run, but only with the rules it started with.
			const unfinished = run.current !== null && run.current.index < run.current.chunks.length ? run.current : null;
			const resuming = unfinished && JSON.stringify(unfinished.config) === JSON.stringify(config) ? unfinished : null;
			const current: Run =
				resuming ??
				(() => {
					const { from, to } = yearRange(todayIn(timeZone));
					const chunks = monthChunks(from, to);
					return {
						config,
						syncBatchId: crypto.randomUUID(),
						chunks,
						from,
						to,
						index: 0,
						totals: EMPTY_TOTALS,
						calendarId:
							config.target.kind !== "dedicated"
								? undefined
								: lastCalendar.current?.target === "dedicated"
									? lastCalendar.current.id
									: readCalendarId(),
						usedLocal: false,
						totalDays: chunks.reduce((sum, chunk) => sum + chunkDays(chunk), 0),
					};
				})();
			// A paused run keeps its token unless the pause was about the token or it has lapsed.
			const wanted = scopesFor(current.config);
			const needsToken =
				token.current === null ||
				!wanted.every((scope) => token.current!.scopes.includes(scope)) ||
				token.current.expiresAt - Date.now() < 60_000 ||
				(state.status === "paused" && (state.reason === "token-expired" || state.reason === "scope-missing"));
			if (needsToken) {
				// First call after the click: the popup keeps its user gesture.
				const pending = requestToken(scopesFor(current.config));
				setState({ status: "connecting" });
				const granted = await pending;
				token.current = { value: granted.token, expiresAt: granted.expiresAt, scopes: wanted };
			}
			// The user may have left the step while the popup was open.
			if (!mounted.current) {
				token.current = null;
				return;
			}
			run.current = current;
			await loop(current);
		} catch (error) {
			// A failed reconnect must not leave a token the server already rejected.
			if (state.status === "paused" && (state.reason === "token-expired" || state.reason === "scope-missing")) {
				token.current = null;
			}
			setState({ status: "authError", code: error instanceof AuthError ? error.code : "denied" });
		} finally {
			busy.current = false;
		}
	}, [config, state, loop]);

	return { state, start };
}
