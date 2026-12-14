import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestToken = vi.fn();
const revokeToken = vi.fn(async () => undefined);
vi.mock("@/lib/google/googleAuth", () => ({ requestToken, revokeToken }));

const { currentToken, disconnect, ensureToken, forgetToken, getActivity, hasToken, setActivity, subscribeToken, wasDisconnected } = await import("@/lib/google/tokenStore");

const SCOPE_A = "scope-a";
const SCOPE_B = "scope-b";

beforeEach(() => {
	requestToken.mockReset();
	revokeToken.mockClear();
	forgetToken();
});
afterEach(() => vi.useRealTimers());

describe("tokenStore", () => {
	it("asks Google once and reuses the token while it covers the scopes", async () => {
		requestToken.mockResolvedValue({ token: "t1", expiresAt: Date.now() + 3_600_000 });
		expect(await ensureToken([SCOPE_A])).toBe("t1");
		expect(await ensureToken([SCOPE_A])).toBe("t1");
		expect(requestToken).toHaveBeenCalledTimes(1);
		expect(hasToken()).toBe(true);
	});

	it("asks again for a wider scope set, after renew, and when the token is about to lapse", async () => {
		requestToken.mockResolvedValueOnce({ token: "t1", expiresAt: Date.now() + 3_600_000 }).mockResolvedValue({ token: "t2", expiresAt: Date.now() + 3_600_000 });
		await ensureToken([SCOPE_A]);
		expect(await ensureToken([SCOPE_A, SCOPE_B])).toBe("t2");
		expect(await ensureToken([SCOPE_A, SCOPE_B], true)).toBe("t2");
		expect(requestToken).toHaveBeenCalledTimes(3);
		requestToken.mockResolvedValue({ token: "t3", expiresAt: Date.now() + 30_000 });
		await ensureToken([SCOPE_A], true);
		expect(currentToken()).toBeUndefined();
	});

	it("calls the popup in the same turn as the click, with no await before it", () => {
		requestToken.mockReturnValue(new Promise(() => undefined));
		void ensureToken([SCOPE_A]);
		expect(requestToken).toHaveBeenCalledTimes(1);
	});

	it("never writes the token to storage", async () => {
		const setItem = vi.fn();
		vi.stubGlobal("localStorage", { setItem, getItem: () => null, removeItem: () => undefined });
		requestToken.mockResolvedValue({ token: "secret-token", expiresAt: Date.now() + 3_600_000 });
		await ensureToken([SCOPE_A]);
		expect(setItem).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it("does not keep a token when the popup fails", async () => {
		requestToken.mockRejectedValue(new Error("popup closed"));
		await expect(ensureToken([SCOPE_A])).rejects.toThrow();
		expect(hasToken()).toBe(false);
	});

	it("Disconnect revokes the token at Google and forgets it", async () => {
		requestToken.mockResolvedValue({ token: "t1", expiresAt: Date.now() + 3_600_000 });
		await ensureToken([SCOPE_A]);
		await disconnect();
		expect(revokeToken).toHaveBeenCalledWith("t1");
		expect(hasToken()).toBe(false);
		await disconnect();
		expect(revokeToken).toHaveBeenCalledTimes(1);
	});

	it("tells subscribers when the token appears and goes", async () => {
		const listener = vi.fn();
		const off = subscribeToken(listener);
		requestToken.mockResolvedValue({ token: "t1", expiresAt: Date.now() + 3_600_000 });
		await ensureToken([SCOPE_A]);
		forgetToken();
		expect(listener).toHaveBeenCalledTimes(2);
		off();
		forgetToken();
		expect(listener).toHaveBeenCalledTimes(2);
	});

	it("remembers a Disconnect until the next sign-in, but not a plain forget", async () => {
		requestToken.mockResolvedValue({ token: "t1", expiresAt: Date.now() + 3_600_000 });
		await ensureToken([SCOPE_A]);
		forgetToken();
		expect(wasDisconnected()).toBe(false);
		await disconnect();
		expect(wasDisconnected()).toBe(true);
		await ensureToken([SCOPE_A]);
		expect(wasDisconnected()).toBe(false);
	});

	it("tracks what is using the token and tells subscribers", () => {
		const listener = vi.fn();
		const off = subscribeToken(listener);
		setActivity("sync");
		setActivity("sync");
		expect(getActivity()).toBe("sync");
		setActivity(null);
		expect(listener).toHaveBeenCalledTimes(2);
		off();
	});
});
