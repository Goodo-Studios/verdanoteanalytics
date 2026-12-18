import { describe, expect, it } from "vitest";
import { footageSyncText, toFootageLog } from "@/hooks/useShootFootageLog";

describe("shoot footage log (US-024)", () => {
  it("keeps well-formed rows and drops broken ones", () => {
    const rows = toFootageLog([
      { clickup_task_id: "a", asset_name: "One", from_status: "shooting client", to_status: "ready for editing queue", recorded_at: "2026-12-18T20:00:00Z", source: "manual", sync_state: "sent", sync_error: null },
      { clickup_task_id: "b" },
      null,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clickupTaskId: "a", assetName: "One", source: "manual", syncState: "sent" });
    expect(toFootageLog("nope")).toEqual([]);
  });

  it("says in plain words where the ClickUp write stands", () => {
    expect(footageSyncText({ syncState: "sent", syncError: null })).toEqual({ text: "In ClickUp.", failed: false });
    expect(footageSyncText({ syncState: "queued", syncError: null }).text).toMatch(/Sending to ClickUp/);
    expect(footageSyncText({ syncState: "queued", syncError: "429" }).text).toMatch(/retrying: 429/);
    const failed = footageSyncText({ syncState: "failed", syncError: "boom" });
    expect(failed.failed).toBe(true);
    expect(failed.text).toMatch(/Verdanote kept the change/);
    expect(footageSyncText({ syncState: "held", syncError: null }).text).toMatch(/write-back is off/);
    expect(footageSyncText({ syncState: null, syncError: null }).text).toBe("Not sent to ClickUp.");
  });
});
