/**
 * US-040: a shoot's Google Calendar event follows the shoot. After a shoot is added, changed,
 * deleted or gets a schedule block, the app asks shoot-calendar-sync for that shoot, without ever
 * turning a calendar failure into a save error. The function itself is tested in
 * supabase/functions/shoot-calendar-sync/index.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("@/features/dashboard/api", () => ({
  DashboardError: class extends Error {},
  db: { rpc: (...a: unknown[]) => rpc(...a) },
  unwrap: async (p: Promise<{ data: unknown; error: unknown }>) => { const r = await p; if (r.error) throw r.error; return r.data; },
  unwrapOne: async (p: Promise<{ data: unknown; error: unknown }>) => { const r = await p; if (r.error) throw r.error; return Array.isArray(r.data) ? r.data[0] : r.data; },
}));

import { createBlock, createShoot, deleteShoot, updateShoot } from "@/features/dashboard/productionApi";
import { syncShootCalendar } from "@/features/dashboard/shootCalendarSync";

const ARGS = { p_client_slug: "bearaby", p_shoot_date: "2026-12-20", p_location: "Studio A", p_notes: null, p_location_id: null };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("shoot calendar sync from the app", () => {
  beforeEach(() => {
    invoke.mockReset().mockResolvedValue({ data: { status: "ok" }, error: null });
    rpc.mockReset().mockResolvedValue({ data: [{ id: "s1" }], error: null });
  });

  it("asks for the shoot's event after a shoot is added, changed, deleted or gets a schedule block", async () => {
    expect(await createShoot(ARGS as never)).toBe("s1");
    await updateShoot("s1", ARGS as never);
    await createBlock("s1", { p_label: "Setup", p_start_time: "08:00", p_end_time: "09:00", p_location: null, p_notes: null } as never);
    await deleteShoot("s1");
    await flush();
    expect(invoke).toHaveBeenCalledTimes(4);
    for (const call of invoke.mock.calls) expect(call).toEqual(["shoot-calendar-sync", { body: { shoot_id: "s1" } }]);
  });

  it("does not ask when the save itself failed", async () => {
    rpc.mockResolvedValue({ data: null, error: new Error("Only staff can change shoots.") });
    await expect(updateShoot("s1", ARGS as never)).rejects.toThrow("Only staff");
    await flush();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("never turns a calendar failure into an error", async () => {
    invoke.mockRejectedValue(new Error("network down"));
    expect(() => syncShootCalendar("s1")).not.toThrow();
    await flush();
    invoke.mockImplementation(() => { throw new Error("sync throw"); });
    expect(() => syncShootCalendar("s1")).not.toThrow();
    await flush();
    await expect(deleteShoot("s1")).resolves.toBeUndefined();
  });
});
