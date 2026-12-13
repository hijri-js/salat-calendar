/**
 * Google Identity Services token popup (plan §4.7). The access token is
 * returned to the caller and kept only in memory: no storage, no cookie, no
 * refresh token. The script is loaded when the card mounts, not on click:
 * waiting for it inside the click handler would lose the user gesture and
 * the browser would block the popup.
 */
import type { SyncConfig } from "@/lib/prayer-engine/types";

const GIS_SRC = "https://accounts.google.com/gsi/client";
const SCOPE_BASE = "https://www.googleapis.com/auth/calendar";

export const SCOPES = {
	appCreated: `${SCOPE_BASE}.app.created`,
	eventsReadonly: `${SCOPE_BASE}.events.readonly`,
	events: `${SCOPE_BASE}.events`,
} as const;

/** Only what the user's choices need (plan §4.7). */
export function scopesFor(config: Pick<SyncConfig, "ooo" | "target">): string[] {
	const scopes: string[] = [SCOPES.appCreated];
	if (config.ooo.enabled) {
		scopes.push(SCOPES.eventsReadonly);
	}
	if (config.target.kind === "primary") {
		scopes.push(SCOPES.events);
	}
	return scopes;
}

interface TokenResponse {
	access_token?: string;
	expires_in?: number;
	error?: string;
	scope?: string;
}

interface TokenClient {
	requestAccessToken(overrides?: { prompt?: string }): void;
}

interface GoogleOauth2 {
	initTokenClient(config: {
		client_id: string;
		scope: string;
		include_granted_scopes?: boolean;
		callback: (response: TokenResponse) => void;
		error_callback?: (error: { type: string }) => void;
	}): TokenClient;
	hasGrantedAllScopes(response: TokenResponse, ...scopes: string[]): boolean;
	revoke(token: string, done?: () => void): void;
}

declare global {
	interface Window {
		google?: { accounts?: { oauth2?: GoogleOauth2 } };
	}
}

export type AuthFailure = "not-configured" | "script-failed" | "popup-closed" | "popup-blocked" | "denied" | "scope-missing";

export class AuthError extends Error {
	constructor(readonly code: AuthFailure) {
		super(code);
		this.name = "AuthError";
	}
}

let scriptPromise: Promise<void> | undefined;

/** Load Google's sign-in script once. Call when the card mounts. */
export function loadGoogleScript(): Promise<void> {
	if (window.google?.accounts?.oauth2) {
		return Promise.resolve();
	}
	scriptPromise ??= new Promise<void>((resolve, reject) => {
		const script = document.createElement("script");
		script.src = GIS_SRC;
		script.async = true;
		script.onload = () => resolve();
		script.onerror = () => {
			scriptPromise = undefined;
			script.remove();
			reject(new AuthError("script-failed"));
		};
		document.head.append(script);
	});
	return scriptPromise;
}

export function isConfigured(): boolean {
	return (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "") !== "";
}

/**
 * Open the popup and resolve with an access token that carries every
 * requested scope. With granular consent the user can untick one; that is
 * reported as `scope-missing`, not silently accepted. Must be called from a
 * click handler, with the script already loaded.
 */
export function requestToken(scopes: string[]): Promise<{ token: string; expiresAt: number }> {
	return new Promise((resolve, reject) => {
		const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "";
		const oauth2 = window.google?.accounts?.oauth2;
		if (clientId === "") {
			reject(new AuthError("not-configured"));
			return;
		}
		if (!oauth2) {
			reject(new AuthError("script-failed"));
			return;
		}
		oauth2
			.initTokenClient({
				client_id: clientId,
				scope: scopes.join(" "),
				include_granted_scopes: true,
				callback: (response) => {
					if (response.error || !response.access_token) {
						reject(new AuthError("denied"));
					} else if (!oauth2.hasGrantedAllScopes(response, ...scopes)) {
						reject(new AuthError("scope-missing"));
					} else {
						resolve({ token: response.access_token, expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000 });
					}
				},
				error_callback: (error) => {
					reject(new AuthError(error.type === "popup_failed_to_open" ? "popup-blocked" : "popup-closed"));
				},
			})
			.requestAccessToken();
	});
}

/** Revoke a token at Google (used by Disconnect in PR 8). */
export function revokeToken(token: string): Promise<void> {
	return new Promise((resolve) => {
		const oauth2 = window.google?.accounts?.oauth2;
		if (!oauth2) {
			resolve();
			return;
		}
		oauth2.revoke(token, () => resolve());
	});
}
