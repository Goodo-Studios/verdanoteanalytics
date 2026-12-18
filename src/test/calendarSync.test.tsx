/**
 * US-053: the shoot's time blocks are the one schedule. Creating, moving or deleting a block brings
 * the Google Calendar event in step, and the shoot shows a failed sync or a direct edit that was
 * replaced.
 */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const sync = vi.fn();
vi.mock("@/features/dashboard/api", () => ({
  DashboardError: class extends Error {},
  db: { rpc: (...a: unknown[]) => rpc(...a), from: vi.fn() },
  unwrap: async (p: Promise<{ data: unknown; error: { message: string } | null }>) => {
    const r = await p;
    if (r.error) throw new Error(r.error.message);
    return r.data;
  },
  unwrapOne: async (p: Promise<{ data: unknown }>) => (await p).data,
}));
vi.mock("@/features/dashboard/shootCalendarSync", () => ({ syncShootCalendar: (id: string) => sync(id) }));

import { createBlock, deleteBlock, updateBlock } from "@/features/dashboard/productionApi";
import { CalendarSyncNotes } from "@/features/dashboard/CalendarSyncNotes";
import { calendarNotes } from "@/features/dashboard/calendarSyncModel";

const ARGS = { p_label: "Hair", p_start_time: "08:00", p_end_time: "09:00", p_location: null, p_notes: null, p_actor_assignment_ids: ["a1"], p_crew_member_ids: ["c1"] };

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  sync.mockReset();
});

describe("block changes bring the calendar in step", () => {
  it("creating, moving and deleting a block each ask for a sync of that shoot", async () => {
    await createBlock("s1", ARGS);
    await updateBlock("b1", { ...ARGS, p_start_time: "10:00", p_end_time: "11:00" }, "s1");
    await deleteBlock("b1", "s1");
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["create_shoot_schedule_block", "update_shoot_schedule_block", "delete_shoot_schedule_block"]);
    expect(sync.mock.calls).toEqual([["s1"], ["s1"], ["s1"]]);
  });

  it("a failed block change does not ask for a sync", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "no" } });
    await expect(updateBlock("b1", ARGS, "s1")).rejects.toThrow("no");
    expect(sync).not.toHaveBeenCalled();
  });
});

describe("calendar notes on a shoot", () => {
  it("shows nothing when the sync is fine", () => {
    const { container } = render(<CalendarSyncNotes shoot={{ id: "s1", shoot_calendar_state: { error: null, synced_at: "2026-12-18T00:00:00Z" }, shoot_calendar_log: [] }} />);
    expect(container.textContent).toBe("");
  });

  it("shows a visible error and says it retries", () => {
    render(<CalendarSyncNotes shoot={{ id: "s1", shoot_calendar_state: [{ error: "Google Calendar create failed (500)", synced_at: null }] }} />);
    expect(screen.getByTestId("shoot-calendar-error-s1").textContent).toContain("create failed (500)");
    expect(screen.getByTestId("shoot-calendar-error-s1").textContent).toContain("tries again every 10 minutes");
  });

  it("lists up to three direct edits that were replaced, newest first, and ignores error log lines", () => {
    const log = [
      { kind: "overwritten", detail: "title", created_at: "2026-12-10T10:00:00Z" },
      { kind: "error", detail: "x", created_at: "2026-12-19T10:00:00Z" },
      { kind: "overwritten", detail: "start, end", created_at: "2026-12-12T10:00:00Z" },
      { kind: "overwritten", detail: "location", created_at: "2026-12-11T10:00:00Z" },
      { kind: "overwritten", detail: "description", created_at: "2026-12-09T10:00:00Z" },
    ];
    expect(calendarNotes({ id: "s1", shoot_calendar_log: log }).edits.map((e) => e.fields)).toEqual(["start, end", "location", "title"]);
    render(<CalendarSyncNotes shoot={{ id: "s1", shoot_calendar_log: log }} />);
    expect(screen.getAllByTestId("shoot-calendar-edit-s1")).toHaveLength(3);
    expect(screen.getAllByTestId("shoot-calendar-edit-s1")[0].textContent).toContain("Verdanote put it back");
  });
});
