/**
 * Minimal Google Calendar REST client. The access token is passed in per
 * request and used only for the `Authorization` header: it is never stored,
 * logged, or put in an error message (plan §4.7).
 */
import { BATCH_ENDPOINT, boundaryOf, encodeBatch, parseBatch, splitBatches, type BatchOp, type BatchResult } from "./batch";

/** Wait between the batches of one month (spike 3: bursts of writes hit rateLimitExceeded). */
export const BATCH_PAUSE_MS = 1000;

/** Every event this app writes carries `extendedProperties.private.app` with this value; sync and cleanup touch nothing else. */
export const APP_TAG = "salat-calendar";

const API = "https://www.googleapis.com/calendar/v3";

export class GoogleApiError extends Error {
	constructor(
		readonly status: number,
		readonly reason: string,
	) {
		super(`Google Calendar answered ${status} (${reason})`);
		this.name = "GoogleApiError";
	}
}

/** The few event fields the sync reads. */
export interface GoogleEvent {
	id: string;
	status?: string;
	summary?: string;
	start?: { dateTime?: string; date?: string; timeZone?: string };
	end?: { dateTime?: string; date?: string; timeZone?: string };
	transparency?: string;
	colorId?: string;
	eventType?: string;
	reminders?: { useDefault?: boolean; overrides?: { method: string; minutes: number }[] };
	extendedProperties?: { private?: Record<string, string> };
}

export interface GoogleCalendarEntry {
	id: string;
	summary?: string;
	description?: string;
	accessRole?: string;
}

export interface GoogleClient {
	listEvents(calendarId: string, params: Record<string, string>): Promise<GoogleEvent[]>;
	/** One page only (no paging loop), with the token for the next page. */
	listEventsPage(calendarId: string, params: Record<string, string>): Promise<{ items: GoogleEvent[]; nextPageToken?: string }>;
	listCalendars(): Promise<GoogleCalendarEntry[]>;
	deleteCalendar(calendarId: string): Promise<void>;
	createCalendar(body: { summary: string; description: string; timeZone?: string }): Promise<GoogleCalendarEntry>;
	/** Runs the ops in batches; every op gets a result (a missing one becomes status 0). */
	batch(ops: readonly BatchOp[]): Promise<BatchResult[]>;
}

type Fetch = typeof fetch;

function reasonOf(body: unknown): string {
	const error = (body as { error?: { errors?: { reason?: string }[]; status?: string } } | undefined)?.error;
	return error?.errors?.[0]?.reason ?? error?.status ?? "unknown";
}

export function createGoogleClient(token: string, fetchImpl: Fetch = fetch): GoogleClient {
	const headers = { Authorization: `Bearer ${token}` };

	async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
		const response = await fetchImpl(url, {
			method,
			headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(15_000),
		});
		const parsed: unknown = await response.json().catch(() => undefined);
		if (!response.ok) {
			throw new GoogleApiError(response.status, reasonOf(parsed));
		}
		return parsed as T;
	}

	async function listAll<T>(url: string, params: Record<string, string>): Promise<T[]> {
		const items: T[] = [];
		let pageToken: string | undefined;
		// A year of one user's prayer events is far below this; the cap stops a runaway loop.
		for (let page = 0; page < 20; page++) {
			const query = new URLSearchParams({ ...params, ...(pageToken ? { pageToken } : {}) });
			const data = await request<{ items?: T[]; nextPageToken?: string }>("GET", `${url}?${query}`);
			items.push(...(data.items ?? []));
			pageToken = data.nextPageToken;
			if (!pageToken) {
				break;
			}
		}
		return items;
	}

	return {
		listEvents: (calendarId, params) =>
			listAll<GoogleEvent>(`${API}/calendars/${encodeURIComponent(calendarId)}/events`, { maxResults: "2500", ...params }),
		async listEventsPage(calendarId, params) {
			const query = new URLSearchParams(params);
			const data = await request<{ items?: GoogleEvent[]; nextPageToken?: string }>(
				"GET",
				`${API}/calendars/${encodeURIComponent(calendarId)}/events?${query}`,
			);
			return { items: data.items ?? [], nextPageToken: data.nextPageToken };
		},
		deleteCalendar: async (calendarId) => {
			await request<unknown>("DELETE", `${API}/calendars/${encodeURIComponent(calendarId)}`);
		},
		listCalendars: () => listAll<GoogleCalendarEntry>(`${API}/users/me/calendarList`, { minAccessRole: "owner" }),
		createCalendar: (body) => request<GoogleCalendarEntry>("POST", `${API}/calendars`, body),
		async batch(ops) {
			const results: BatchResult[] = [];
			for (const [n, group] of splitBatches(ops).entries()) {
				// Google rate-limits bursts of writes; a short pause between batches keeps a month under it.
				if (n > 0) {
					await new Promise((resolve) => setTimeout(resolve, BATCH_PAUSE_MS));
				}
				const boundary = `sc_${crypto.randomUUID()}`;
				const response = await fetchImpl(BATCH_ENDPOINT, {
					method: "POST",
					headers: { ...headers, "Content-Type": `multipart/mixed; boundary=${boundary}` },
					body: encodeBatch(group, boundary),
					signal: AbortSignal.timeout(25_000),
				});
				if (!response.ok) {
					throw new GoogleApiError(response.status, reasonOf(await response.json().catch(() => undefined)));
				}
				const responseBoundary = boundaryOf(response.headers.get("content-type") ?? "");
				const parsed = responseBoundary ? parseBatch(await response.text(), responseBoundary) : [];
				for (const op of group) {
					results.push(parsed.find((r) => r.id === op.id) ?? { id: op.id, status: 0, body: undefined });
				}
			}
			return results;
		},
	};
}

/** A batch answers 200 even when single calls were rate limited; surface that so the caller can back off. */
export function throwIfRateLimited(results: readonly BatchResult[]): void {
	for (const result of results) {
		const reason = (result.body as { error?: { errors?: { reason?: string }[] } } | undefined)?.error?.errors?.[0]?.reason ?? "";
		if (result.status === 429 || (result.status === 403 && /rate/i.test(reason))) {
			throw new GoogleApiError(429, reason || "rateLimitExceeded");
		}
	}
}
