// US-023: two-way asset status sync, the parts that run in the browser. The status shown beside a
// linked asset (ClickUp's name and colour for the task's own list) and the write-back banner text.
import { describe, expect, it } from "vitest";
import { toAssetStatuses, ASSET_STATUS_REFRESH_MS } from "@/hooks/useTaskStatuses";
import { allowedListsText } from "@/features/integration-health/writebackModel";

describe("toAssetStatuses", () => {
  it("uses ClickUp's name and colour from the task's own list", () => {
    const out = toAssetStatuses(
      [
        { clickup_task_id: "t1", clickup_list_id: "L1", status: "shooting client", is_stuck: false },
        { clickup_task_id: "t2", clickup_list_id: "L2", status: "editing", is_stuck: true },
      ],
      [
        { list_id: "L1", status: "shooting client", name: "Shooting Client", color: "#f8ae00" },
        { list_id: "L1", status: "editing", name: "Editing L1", color: "#000000" },
      ],
    );
    expect(out.get("t1")).toEqual({ clickupTaskId: "t1", status: "shooting client", name: "Shooting Client", color: "#f8ae00", stuck: false });
    // No stored name for list L2: the app status shows as is, and stuck is kept.
    expect(out.get("t2")).toEqual({ clickupTaskId: "t2", status: "editing", name: "editing", color: null, stuck: true });
  });

  it("drops malformed rows instead of showing a broken chip", () => {
    const out = toAssetStatuses([{ clickup_task_id: "t1" }, { status: "x" }, null, { clickup_task_id: "t3", status: "" }], null);
    expect(out.size).toBe(0);
    expect(toAssetStatuses(null, null).size).toBe(0);
  });

  it("re-reads often enough that a ClickUp change shows within two minutes", () => {
    expect(ASSET_STATUS_REFRESH_MS).toBeLessThanOrEqual(60_000);
  });
});

describe("allowedListsText", () => {
  it("says what the project-views word means", () => {
    expect(allowedListsText(["project-views"])).toBe("every client Project View list (the production lists)");
    expect(allowedListsText(["project-views", "901423283756"])).toBe("every client Project View list (the production lists) and ClickUp list 901423283756");
    expect(allowedListsText(["1", "2"])).toBe("ClickUp lists 1, 2");
    expect(allowedListsText([])).toBe("no lists");
  });
});
