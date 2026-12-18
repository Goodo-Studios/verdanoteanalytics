/**
 * US-059: the draft run of show. Ordering rules (talent first, optional no-talent block after,
 * grouped by location and setup, talking before b-roll), editing, publishing, and a regenerate that
 * asks before replacing edits.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanItems,
  dayStartMinutes,
  generateRunOfShow,
  itemsOf,
  moveItem,
  newItem,
  normalizeOrder,
  setupKey,
  shotKind,
  shotLocation,
  withStarts,
  type RosInput,
  type RosItem,
} from "@/features/dashboard/runOfShowModel";

const api = { saveRunOfShow: vi.fn() };
vi.mock("@/features/dashboard/callSheetsApi", () => ({ saveRunOfShow: (...a: unknown[]) => api.saveRunOfShow(...a) }));

import { RunOfShowPanel } from "@/features/dashboard/RunOfShowPanel";
import type { CallSheet, ShootAsset } from "@/features/dashboard/callSheetsModel";

const input: RosInput = {
  assets: [
    { id: "a1", position: 0, name: "Video one" },
    { id: "a2", position: 1, name: "Video two" },
    { id: "a3", position: 2, name: "Product only" },
  ],
  talentAssetIds: ["a1", "a2"],
  blocks: [
    { label: "Living room", start_time: "13:00:00", location: "Living room" },
    { label: "Kitchen", start_time: "08:00:00", location: "Kitchen" },
  ],
  sheetLocation: "Loft",
  shots: [
    { id: "s1", shoot_asset_id: "a2", position: 0, description: "Wide of the living room", est_minutes: 20 },
    { id: "s2", shoot_asset_id: "a1", position: 1, description: "B-roll of kitchen island", est_minutes: 10, support: "slider" },
    { id: "s3", shoot_asset_id: "a1", position: 2, description: "Ana talking to camera in the kitchen", est_minutes: 15 },
    { id: "s4", shoot_asset_id: "a3", position: 3, description: "Product packshot", est_minutes: 5 },
    { id: "s5", shoot_asset_id: "a2", position: 4, description: "Bo says the hook in the kitchen", est_minutes: null },
    { id: "s6", shoot_asset_id: null, position: 5, description: "Bin of props", est_minutes: null },
    { id: "s7", shoot_asset_id: "a1", position: 6, description: "  ", est_minutes: 5 },
  ],
};

describe("generateRunOfShow", () => {
  const draft = generateRunOfShow(input);

  it("puts talent shots in the talent block and no-talent shots in a separate block after it", () => {
    expect(draft.map((i) => i.block)).toEqual(["talent", "talent", "talent", "talent", "optional", "optional"]);
    expect(itemsOf(draft, "optional").map((i) => i.id)).toEqual(["s4", "s6"]);
  });

  it("groups by location in the order the day visits places, then by video, then talking before b-roll", () => {
    // Kitchen (08:00 block) comes before Living room (13:00 block). In the kitchen: video one, talking before b-roll, then video two.
    expect(itemsOf(draft, "talent").map((i) => i.id)).toEqual(["s3", "s2", "s5", "s1"]);
    expect(draft.find((i) => i.id === "s3")?.location).toBe("Kitchen");
    expect(draft.find((i) => i.id === "s1")?.location).toBe("Living room");
  });

  it("keeps the shot's own details, drops blank shots, and falls back to the sheet's place", () => {
    expect(draft.some((i) => i.id === "s7")).toBe(false);
    const s2 = draft.find((i) => i.id === "s2")!;
    expect(s2).toMatchObject({ text: "B-roll of kitchen island", minutes: 10, setup: "slider", asset: "Video one", kind: "broll", shot_id: "s2" });
    expect(draft.find((i) => i.id === "s4")?.location).toBe("Loft");
  });

  it("groups shots that need the same setup inside a location and video", () => {
    const d = generateRunOfShow({
      ...input,
      blocks: [],
      sheetLocation: "Loft",
      shots: [
        { id: "x1", shoot_asset_id: "a1", position: 0, description: "Hands close-up", est_minutes: 5, support: "slider" },
        { id: "x2", shoot_asset_id: "a1", position: 1, description: "Pour", est_minutes: 5, support: "tripod" },
        { id: "x3", shoot_asset_id: "a1", position: 2, description: "Stir", est_minutes: 5, support: "slider" },
      ],
    });
    expect(d.map((i) => i.id)).toEqual(["x1", "x3", "x2"]);
  });

  it("is stable: the same input gives the same draft", () => {
    expect(generateRunOfShow(input)).toEqual(draft);
  });
});

describe("helpers", () => {
  it("classifies shots, setups and places", () => {
    expect(shotKind("Ana talking to camera")).toBe("talking");
    expect(shotKind("Wide of the room")).toBe("broll");
    expect(setupKey({ support: "Slider", lens: "35mm", camera_motion: null })).toBe("slider / 35mm");
    expect(shotLocation("In the KITCHEN", input.blocks, "Loft")).toBe("Kitchen");
    expect(shotLocation("Somewhere", input.blocks, null)).toBeNull();
  });

  it("starts the day at the call time or the first block, then runs item after item", () => {
    expect(dayStartMinutes(input.blocks, "07:30:00")).toBe(450);
    expect(dayStartMinutes(input.blocks, null)).toBe(480);
    expect(dayStartMinutes([], null)).toBeNull();
    const items = generateRunOfShow(input);
    const starts = withStarts(items, 480).map((x) => x.start);
    expect(starts.slice(0, 3)).toEqual([480, 495, 505]);
    expect(withStarts(items, null).every((x) => x.start === null)).toBe(true);
  });

  it("moves an item only inside its own block, and keeps the talent block first", () => {
    const items = generateRunOfShow(input);
    const moved = moveItem(items, "s2", -1);
    expect(itemsOf(moved, "talent").map((i) => i.id).slice(0, 2)).toEqual(["s2", "s3"]);
    expect(moveItem(items, "s3", -1)).toEqual(items);
    const opt = newItem("optional", "Extra");
    const mixed: RosItem[] = [opt, ...items];
    expect(normalizeOrder(mixed).map((i) => i.block)).toEqual(["talent", "talent", "talent", "talent", "optional", "optional", "optional"]);
  });

  it("cleans items read back from the database", () => {
    expect(cleanItems("nope")).toEqual([]);
    const out = cleanItems([{ id: "a", text: "x", block: "optional", minutes: 1000, kind: "talking" }, { id: 5 }, null, { id: "b", text: "y", block: "weird", minutes: -3 }]);
    expect(out).toEqual([
      { id: "a", block: "optional", text: "x", minutes: 600, location: null, setup: null, shot_id: null, asset: null, kind: "talking" },
      { id: "b", block: "talent", text: "y", minutes: null, location: null, setup: null, shot_id: null, asset: null, kind: "broll" },
    ]);
  });
});

const asset = (id: string, position: number): ShootAsset => ({ id, clickup_task_id: `t${id}`, asset_name: `Video ${id}`, client_slug: "h", position, created_at: "2026-12-01" });
const sheet = (extra: Partial<CallSheet> = {}): CallSheet => ({
  id: "cs1", shoot_id: "s", token: "t".repeat(40), call_time: "08:00:00", wrap_time_estimate: null, general_notes: null, location_name: "Loft", location_address: null, entry_instructions: null,
  parking_instructions: null, wifi: null, location_contact: null, nearest_hospital: null, revoked: false, created_at: "", updated_at: "", call_sheet_crew: [], call_sheet_talent_entries: [],
  call_sheet_shots: [
    { id: "s1", shoot_asset_id: "a1", position: 0, description: "Ana talking to camera", est_minutes: 10, got_it: false, got_it_at: null, got_it_by: null },
    { id: "s2", shoot_asset_id: "a2", position: 1, description: "Product shot", est_minutes: 5, got_it: false, got_it_at: null, got_it_by: null },
  ],
  call_sheet_talent_assets: [{ actor_assignment_id: "x", shoot_asset_id: "a1" }], ...extra,
});
const run = vi.fn(async (fn: () => Promise<string>) => { await fn(); return true; });
const confirm = vi.fn();
const mount = (s: CallSheet) => render(<RunOfShowPanel sheet={s} assets={[asset("a1", 0), asset("a2", 1)]} blocks={[]} busy={false} run={run} confirm={confirm} />);

beforeEach(() => {
  api.saveRunOfShow.mockReset().mockResolvedValue(undefined);
  run.mockClear();
  confirm.mockReset();
});

describe("RunOfShowPanel", () => {
  it("drafts from the shot list into the talent and optional blocks, unedited and unpublished", async () => {
    mount(sheet());
    fireEvent.click(screen.getByRole("button", { name: "Generate run of show" }));
    await waitFor(() => expect(api.saveRunOfShow).toHaveBeenCalledTimes(1));
    const [id, row] = api.saveRunOfShow.mock.calls[0] as [string, { items: RosItem[]; edited: boolean; published: boolean; generated: boolean }];
    expect(id).toBe("cs1");
    expect(row.items.map((i) => [i.id, i.block])).toEqual([["s1", "talent"], ["s2", "optional"]]);
    expect(row).toMatchObject({ edited: false, published: false, generated: true });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows the saved list in two blocks and publishes it to the live call sheet", async () => {
    const items = generateRunOfShow({ ...input, shots: input.shots.slice(0, 4) });
    mount(sheet({ call_sheet_run_of_show: { items, edited: false, published: false, generated_at: "2026-12-18T00:00:00Z" } }));
    expect(within(screen.getByTestId("ros-block-talent")).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(within(screen.getByTestId("ros-block-optional")).getByDisplayValue("Product packshot")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Published to the live call sheet"));
    await waitFor(() => expect(api.saveRunOfShow).toHaveBeenCalledWith("cs1", expect.objectContaining({ published: true, edited: false })));
  });

  it("asks before regenerating a draft that was edited, and keeps it when declined", async () => {
    const items = generateRunOfShow(input);
    mount(sheet({ call_sheet_run_of_show: [{ items, edited: true, published: true, generated_at: null }] }));
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate run of show" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(api.saveRunOfShow).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate run of show" }));
    await waitFor(() => expect(api.saveRunOfShow).toHaveBeenCalledTimes(1));
    expect(api.saveRunOfShow.mock.calls[0][1]).toMatchObject({ edited: false, published: true, generated: true });
  });

  it("does not ask before replacing a draft nobody edited", async () => {
    mount(sheet({ call_sheet_run_of_show: { items: generateRunOfShow(input), edited: false, published: false, generated_at: null } }));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate run of show" }));
    await waitFor(() => expect(api.saveRunOfShow).toHaveBeenCalledTimes(1));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("an edit, a move and a removal are saved as edited", async () => {
    const items = generateRunOfShow({ ...input, shots: input.shots.slice(0, 3) });
    mount(sheet({ call_sheet_run_of_show: { items, edited: false, published: false, generated_at: null } }));
    const first = items.find((i) => i.block === "talent")!;
    const field = screen.getByDisplayValue(first.text);
    fireEvent.change(field, { target: { value: "Rewritten shot" } });
    fireEvent.blur(field);
    await waitFor(() => expect(api.saveRunOfShow).toHaveBeenCalledTimes(1));
    expect((api.saveRunOfShow.mock.calls[0][1] as { items: RosItem[] }).items.some((i) => i.text === "Rewritten shot")).toBe(true);
    expect(api.saveRunOfShow.mock.calls[0][1]).toMatchObject({ edited: true });
    fireEvent.click(screen.getByLabelText(`Remove: ${first.text}`));
    await waitFor(() => expect(api.saveRunOfShow).toHaveBeenCalledTimes(2));
    expect((api.saveRunOfShow.mock.calls[1][1] as { items: RosItem[] }).items.some((i) => i.id === first.id)).toBe(false);
  });

  it("adds an item to the optional block", async () => {
    mount(sheet());
    fireEvent.change(screen.getByLabelText("New item"), { target: { value: "Reset lights" } });
    fireEvent.click(screen.getByLabelText("Optional (no talent)"));
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    await waitFor(() => expect(api.saveRunOfShow).toHaveBeenCalledTimes(1));
    expect((api.saveRunOfShow.mock.calls[0][1] as { items: RosItem[] }).items[0]).toMatchObject({ text: "Reset lights", block: "optional" });
  });
});
