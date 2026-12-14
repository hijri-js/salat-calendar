import { describe, expect, it } from "vitest";

import { CLEANUP_PAGE_SIZE, countAppEvents, deleteAppEventsPage, deleteCalendarIfEmpty } from "@/features/cleanup/server/cleanup";
import type { BatchOp, BatchResult } from "@/lib/google/batch";
import { GoogleApiError, type GoogleClient, type GoogleEvent } from "@/lib/google/client";

const ours = (id: string, extra: Partial<GoogleEvent> = {}): GoogleEvent => ({
	id,
	status: "confirmed",
	extendedProperties: { private: { app: "salat-calendar" } },
	...extra,
});
const handMade = (id: string): GoogleEvent => ({ id, status: "confirmed", summary: "Dentist" });

function fake(options: { page?: GoogleEvent[]; next?: string; all?: GoogleEvent[]; status?: (op: BatchOp) => number; body?: (op: BatchOp) => unknown } = {}) {
	const ops: BatchOp[] = [];
	const lists: Record<string, string>[] = [];
	const deletedCalendars: string[] = [];
	const client: GoogleClient = {
		async listEvents(_c, params) {
			lists.push(params);
			return options.all ?? [];
		},
		async listEventsPage(_c, params) {
			lists.push(params);
			return { items: options.page ?? [], nextPageToken: options.next };
		},
		async listCalendars() {
			return [];
		},
		async createCalendar() {
			return { id: "x" };
		},
		async deleteCalendar(id) {
			deletedCalendars.push(id);
		},
		async batch(batch): Promise<BatchResult[]> {
			ops.push(...batch);
			return batch.map((op) => ({ id: op.id, status: options.status?.(op) ?? 204, body: options.body?.(op) }));
		},
	};
	return { client, ops, lists, deletedCalendars };
}

describe("countAppEvents", () => {
	it("asks Google for our tag and counts only live events that carry it", async () => {
		const f = fake({ all: [ours("a"), ours("b"), ours("c", { status: "cancelled" }), handMade("h")] });
		expect(await countAppEvents(f.client, "cal")).toBe(2);
		expect(f.lists[0]).toMatchObject({ privateExtendedProperty: "app=salat-calendar", showDeleted: "false" });
	});
});

describe("deleteAppEventsPage", () => {
	it("deletes ours and never an event without the tag, even if Google returned it", async () => {
		const f = fake({ page: [ours("sc1"), handMade("dentist"), ours("sc2")] });
		const result = await deleteAppEventsPage(f.client, "cal");
		expect(result).toEqual({ deleted: 2, failed: 0, more: false });
		expect(f.ops.map((op) => op.path)).toEqual([
			"/calendar/v3/calendars/cal/events/sc1",
			"/calendar/v3/calendars/cal/events/sc2",
		]);
		expect(f.ops.every((op) => op.method === "DELETE")).toBe(true);
	});

	it("asks for one page of the tag only, and reports that more remain", async () => {
		const f = fake({ page: [ours("sc1")], next: "token" });
		const result = await deleteAppEventsPage(f.client, "cal");
		expect(result.more).toBe(true);
		expect(f.lists[0]).toMatchObject({ privateExtendedProperty: "app=salat-calendar", maxResults: String(CLEANUP_PAGE_SIZE) });
	});

	it("does no batch call for an empty page", async () => {
		const f = fake();
		expect(await deleteAppEventsPage(f.client, "cal")).toEqual({ deleted: 0, failed: 0, more: false });
		expect(f.ops).toEqual([]);
	});

	it("counts 410 as deleted and other failures as failed", async () => {
		const f = fake({ page: [ours("a"), ours("b"), ours("c")], status: (op) => ({ d0: 410, d1: 500, d2: 204 })[op.id] ?? 204 });
		expect(await deleteAppEventsPage(f.client, "cal")).toEqual({ deleted: 2, failed: 1, more: false });
	});

	it("turns a rate-limited call into a 429", async () => {
		const f = fake({
			page: [ours("a")],
			status: () => 403,
			body: () => ({ error: { errors: [{ reason: "rateLimitExceeded" }] } }),
		});
		await expect(deleteAppEventsPage(f.client, "cal")).rejects.toMatchObject({ status: 429 });
	});

	it("encodes ids in the path", async () => {
		const f = fake({ page: [ours("a/b")] });
		await deleteAppEventsPage(f.client, "x@group.calendar.google.com");
		expect(f.ops[0]!.path).toBe("/calendar/v3/calendars/x%40group.calendar.google.com/events/a%2Fb");
	});
});

describe("deleteCalendarIfEmpty", () => {
	it("deletes the calendar when nothing is left in it", async () => {
		const f = fake();
		expect(await deleteCalendarIfEmpty(f.client, "cal")).toEqual({ calendarDeleted: true });
		expect(f.deletedCalendars).toEqual(["cal"]);
	});
	it("keeps a calendar that still holds a hand-made event", async () => {
		const f = fake({ page: [handMade("mine")] });
		expect(await deleteCalendarIfEmpty(f.client, "cal")).toEqual({ calendarDeleted: false });
		expect(f.deletedCalendars).toEqual([]);
	});
	it("never deletes the primary calendar", async () => {
		const f = fake();
		await expect(deleteCalendarIfEmpty(f.client, "primary")).rejects.toThrow(RangeError);
		expect(f.deletedCalendars).toEqual([]);
	});
	it("lets a Google error surface", async () => {
		const f = fake();
		f.client.deleteCalendar = async () => {
			throw new GoogleApiError(403, "insufficientPermissions");
		};
		await expect(deleteCalendarIfEmpty(f.client, "cal")).rejects.toBeInstanceOf(GoogleApiError);
	});
});
