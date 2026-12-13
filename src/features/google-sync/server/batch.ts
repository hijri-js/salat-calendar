/**
 * Google Calendar batch requests (plan §4.4): many small calls in one HTTP
 * request, as `multipart/mixed`. Pure encode/parse; the network call lives in
 * `client.ts`. Google documents a limit of 50 calls per batch (spike 3 in the
 * plan re-checks it), so callers split with `splitBatches`.
 */

export const BATCH_ENDPOINT = "https://www.googleapis.com/batch/calendar/v3";
export const BATCH_LIMIT = 50;

export interface BatchOp {
	/** Unique within one batch; comes back on the matching result. */
	id: string;
	method: "GET" | "POST" | "PUT" | "DELETE";
	/** Path under the API root, e.g. `/calendar/v3/calendars/primary/events`. */
	path: string;
	body?: unknown;
}

export interface BatchResult {
	id: string;
	status: number;
	body: unknown;
}

export function splitBatches<T>(items: readonly T[], size: number = BATCH_LIMIT): T[][] {
	const batches: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		batches.push(items.slice(i, i + size));
	}
	return batches;
}

/** The multipart body for one batch. */
export function encodeBatch(ops: readonly BatchOp[], boundary: string): string {
	const parts = ops.map((op) => {
		const lines = [`--${boundary}`, "Content-Type: application/http", `Content-ID: <${op.id}>`, ""];
		lines.push(`${op.method} ${op.path}`);
		if (op.body !== undefined) {
			lines.push("Content-Type: application/json", "", JSON.stringify(op.body));
		} else {
			lines.push("");
		}
		return lines.join("\r\n");
	});
	return `${parts.join("\r\n")}\r\n--${boundary}--\r\n`;
}

/** The boundary from a `Content-Type: multipart/mixed; boundary=...` header. */
export function boundaryOf(contentType: string): string | undefined {
	const match = /boundary="?([^";]+)"?/i.exec(contentType);
	return match?.[1];
}

/**
 * Read the per-call results out of a batch response. A part that cannot be
 * read is skipped; callers treat an op with no result as failed.
 */
export function parseBatch(text: string, boundary: string): BatchResult[] {
	const results: BatchResult[] = [];
	for (const part of text.split(`--${boundary}`)) {
		const normal = part.replace(/\r\n/g, "\n");
		const idMatch = /^content-id:\s*<?(?:response-)?([^>\n]+)>?/im.exec(normal);
		const statusMatch = /^HTTP\/[\d.]+\s+(\d{3})/m.exec(normal);
		if (!idMatch || !statusMatch) {
			continue;
		}
		const statusIndex = normal.indexOf(statusMatch[0]);
		const afterStatus = normal.slice(statusIndex);
		const split = afterStatus.indexOf("\n\n");
		const raw = split === -1 ? "" : afterStatus.slice(split + 2).trim();
		let body: unknown = undefined;
		if (raw !== "") {
			try {
				body = JSON.parse(raw);
			} catch {
				body = raw;
			}
		}
		results.push({ id: idMatch[1]!.trim(), status: Number(statusMatch[1]), body });
	}
	return results;
}
