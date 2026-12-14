"use client";

/**
 * "Remove all" (plan §4.6): ask for the count, let the user confirm in a
 * dialog, then run the paged delete loop. The token comes from the shared
 * in-memory store; nothing is stored. The Salat calendar is deleted as well
 * only when it is empty afterwards (a hand-made event keeps it).
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { clearCalendarId, readCalendarId } from "@/lib/google/calendarMemory";
import { AuthError, loadGoogleScript, scopesFor, type AuthFailure } from "@/lib/google/googleAuth";
import { currentToken, ensureToken, forgetToken, getActivity, setActivity } from "@/lib/google/tokenStore";

import { CleanupCallError, pauseReasonOf, runCleanup, type CleanupPauseReason, type PageResult } from "./cleanupRunner";

export type CleanupState =
	| { status: "idle" }
	| { status: "counting" }
	| { status: "confirm"; count: number }
	| { status: "running"; deleted: number; total: number }
	| { status: "done"; deleted: number; failed: number; calendarDeleted: boolean }
	| { status: "nothing" }
	| { status: "unknownCalendar" }
	| { status: "paused"; reason: CleanupPauseReason; deleted: number }
	| { status: "authError"; code: AuthFailure };

type Target = "dedicated" | "primary";

async function call<T>(token: string, action: "count" | "delete" | "finish", calendarId: string, signal?: AbortSignal): Promise<T> {
	let response: Response;
	try {
		response = await fetch("/api/calendar/cleanup", {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
			body: JSON.stringify({ action, calendarId }),
			signal,
		});
	} catch (error) {
		if (signal?.aborted) {
			throw error;
		}
		throw new CleanupCallError(0, "network");
	}
	if (!response.ok) {
		const body: { code?: string } = await response.json().catch(() => ({}));
		throw new CleanupCallError(response.status, body.code);
	}
	return (await response.json()) as T;
}

export function useCleanup(target: Target) {
	const [state, setState] = useState<CleanupState>({ status: "idle" });
	const busy = useRef(false);
	const mounted = useRef(true);
	const abort = useRef<AbortController | null>(null);
	const pending = useRef<{ calendarId: string; count: number } | null>(null);

	useEffect(() => {
		loadGoogleScript().catch(() => undefined);
		mounted.current = true;
		return () => {
			mounted.current = false;
			abort.current?.abort();
		};
	}, []);

	const scopes = scopesFor({ ooo: { enabled: false, keywords: [] }, target: { kind: target } });

	/** Step 1, from the click: sign in if needed, then count what would be removed. */
	const begin = useCallback(async () => {
		if (busy.current || getActivity() !== null) {
			return;
		}
		const calendarId = target === "primary" ? "primary" : readCalendarId();
		if (calendarId === undefined) {
			setState({ status: "unknownCalendar" });
			return;
		}
		busy.current = true;
		setActivity("cleanup");
		try {
			// First call after the click: the popup keeps its user gesture.
			const signedIn = ensureToken(scopes, state.status === "paused" && (state.reason === "token-expired" || state.reason === "scope-missing"));
			setState({ status: "counting" });
			const token = await signedIn;
			let count: number;
			try {
				({ count } = await call<{ count: number }>(token, "count", calendarId));
			} catch (error) {
				// Right after a fresh sign-in, a 401/403/404 on a dedicated calendar means
				// the saved calendar is gone or out of reach: forget it.
				const reason = pauseReasonOf(error);
				if (target === "dedicated" && (reason === "calendar-gone" || reason === "token-expired" || reason === "scope-missing")) {
					clearCalendarId();
					if (mounted.current) {
						setState({ status: "nothing" });
					}
					return;
				}
				throw error;
			}
			if (!mounted.current) {
				return;
			}
			if (count === 0) {
				// A dedicated calendar that is already empty can still be removed.
				pending.current = { calendarId, count };
				setState(target === "dedicated" ? { status: "confirm", count } : { status: "nothing" });
				return;
			}
			pending.current = { calendarId, count };
			setState({ status: "confirm", count });
		} catch (error) {
			handleFailure(error, setState);
		} finally {
			busy.current = false;
			setActivity(null);
		}
	}, [target, scopes, state]);

	/** Step 2, from the dialog: delete page by page. */
	const confirm = useCallback(async () => {
		const job = pending.current;
		if (busy.current || job === null) {
			return;
		}
		busy.current = true;
		setActivity("cleanup");
		const controller = new AbortController();
		abort.current = controller;
		try {
			// Back in a click handler: renew the token here if it lapsed while the dialog was open.
			const signedIn = currentToken() !== undefined ? Promise.resolve(currentToken()!) : ensureToken(scopes);
			setState({ status: "running", deleted: 0, total: job.count });
			await signedIn;
			const outcome = await runCleanup({
				signal: controller.signal,
				deletePage: () => call<PageResult>(currentToken() ?? "", "delete", job.calendarId, controller.signal),
				finish: target === "dedicated" ? () => call<{ calendarDeleted: boolean }>(currentToken() ?? "", "finish", job.calendarId, controller.signal) : undefined,
				onProgress: ({ deleted }) => mounted.current && setState({ status: "running", deleted, total: job.count }),
			});
			if (outcome.status === "aborted" || !mounted.current) {
				return;
			}
			if (outcome.status === "paused") {
				if (outcome.reason === "calendar-gone") {
					clearCalendarId();
					setState({ status: "nothing" });
				} else {
					setState({ status: "paused", reason: outcome.reason, deleted: outcome.deleted });
				}
				return;
			}
			if (outcome.calendarDeleted) {
				clearCalendarId();
			}
			setState({ status: "done", deleted: outcome.deleted, failed: outcome.failed, calendarDeleted: outcome.calendarDeleted });
		} catch (error) {
			handleFailure(error, setState);
		} finally {
			busy.current = false;
			setActivity(null);
		}
	}, [target, scopes]);

	const cancel = useCallback(() => {
		// Only a dialog that is still waiting is cancelled: a result must not be overwritten by its close event.
		pending.current = null;
		setState((s) => (s.status === "confirm" ? { status: "idle" } : s));
	}, []);

	return { state, begin, confirm, cancel };
}

function handleFailure(error: unknown, setState: (state: CleanupState) => void): void {
	if (error instanceof AuthError) {
		setState({ status: "authError", code: error.code });
		return;
	}
	const reason = pauseReasonOf(error);
	if (reason === "token-expired" || reason === "scope-missing") {
		forgetToken();
	}
	if (reason === "calendar-gone") {
		clearCalendarId();
		setState({ status: "nothing" });
		return;
	}
	setState({ status: "paused", reason, deleted: 0 });
}
