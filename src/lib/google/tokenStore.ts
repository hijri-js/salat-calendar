/**
 * The Google access token, held in memory for this tab only (plan §4.7): a
 * module variable, never written to storage, a cookie or a log. Sync and
 * cleanup share it so the user signs in once. It is gone when the tab
 * closes, when the Get it step is left, or on Disconnect (which also
 * revokes it at Google).
 */
import { requestToken, revokeToken } from "./googleAuth";

interface HeldToken {
	value: string;
	expiresAt: number;
	scopes: string[];
}

let held: HeldToken | null = null;
/** What is using the token right now, so sync, cleanup and Disconnect do not collide. */
export type Activity = "sync" | "cleanup" | null;
let activity: Activity = null;
let userDisconnected = false;
const listeners = new Set<() => void>();

function emit(): void {
	for (const listener of listeners) {
		listener();
	}
}

export function subscribeToken(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function getActivity(): Activity {
	return activity;
}

export function setActivity(next: Activity): void {
	if (activity !== next) {
		activity = next;
		emit();
	}
}

/** True after Disconnect, until the next sign-in. */
export function wasDisconnected(): boolean {
	return userDisconnected;
}

export function hasToken(): boolean {
	return held !== null;
}

/** The token if it is not about to lapse. */
export function currentToken(): string | undefined {
	return held !== null && held.expiresAt - Date.now() >= 60_000 ? held.value : undefined;
}

function covers(token: HeldToken, scopes: readonly string[]): boolean {
	return scopes.every((scope) => token.scopes.includes(scope));
}

/**
 * A token with every wanted scope: the held one if it still qualifies,
 * otherwise the Google popup. Call it first in a click handler (no `await`
 * before it) so the popup keeps its user gesture. `renew` skips the held
 * token, for when the server just rejected it.
 */
export function ensureToken(scopes: string[], renew = false): Promise<string> {
	if (!renew && held !== null && currentToken() !== undefined && covers(held, scopes)) {
		return Promise.resolve(held.value);
	}
	return requestToken(scopes).then((granted) => {
		held = { value: granted.token, expiresAt: granted.expiresAt, scopes };
		userDisconnected = false;
		emit();
		return granted.token;
	});
}

export function forgetToken(): void {
	if (held !== null) {
		held = null;
		emit();
	}
}

/** Revoke the token at Google, then forget it. */
export async function disconnect(): Promise<void> {
	const token = held?.value;
	userDisconnected = true;
	forgetToken();
	if (token !== undefined) {
		await revokeToken(token);
	}
}
