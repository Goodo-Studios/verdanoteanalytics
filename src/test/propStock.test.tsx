/**
 * US-057: the prop checklist against the studio inventory, the buy list export and return dates.
 * The match is a plain name comparison (never the AI), a person's choice wins, and sourcing is
 * never set here.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buyList,
  buyListCsv,
  matchInventory,
  nameTokens,
  returnLabel,
  returnsByDay,
  returnsDue,
  stockUpdates,
  suggestedLink,
  suggestedReturnBy,
  type InventoryItem,
  type ReturnProp,
} from "@/features/dashboard/propStockModel";

const api = { matchSheetProps: vi.fn(), updateProp: vi.fn(), loadReturnsDue: vi.fn() };
vi.mock("@/features/dashboard/callSheetsApi", () => ({
  matchSheetProps: (...a: unknown[]) => api.matchSheetProps(...a),
  updateProp: (...a: unknown[]) => api.updateProp(...a),
  loadReturnsDue: (...a: unknown[]) => api.loadReturnsDue(...a),
}));

import { PropRowStock, PropToolbar } from "@/features/dashboard/PropStockControls";
import { PropReturnsDue } from "@/features/dashboard/PropReturnsDue";
import type { SheetProp } from "@/features/dashboard/callSheetsModel";

const INV: InventoryItem[] = [
  { id: "i1", name: "Ceramic mug", at_studio: true },
  { id: "i2", name: "Notepad", at_studio: true },
  { id: "i3", name: "Yoga mat", at_studio: false },
  { id: "i4", name: "Wine glasses", at_studio: true },
];

describe("inventory match", () => {
  it("compares meaningful words, singular and plural, either way round", () => {
    expect(nameTokens("A pair of 2 Wine Glasses!")).toEqual(["wine", "glass"]);
    expect(matchInventory("mug", INV)).toEqual({ status: "have_it", inventoryId: "i1" });
    expect(matchInventory("Mugs", INV).status).toBe("have_it");
    // A different kind of mug is not a match: the person can override, the matcher stays careful.
    expect(matchInventory("white mug", INV).status).toBe("need_to_buy");
    expect(matchInventory("ceramic white mug", INV).status).toBe("have_it");
    expect(matchInventory("a wine glass", INV).status).toBe("have_it");
    expect(matchInventory("Notepads", INV).inventoryId).toBe("i2");
  });

  it("needs to buy what the studio does not have, including items not at the studio", () => {
    expect(matchInventory("yoga mat", INV)).toEqual({ status: "need_to_buy", inventoryId: null });
    expect(matchInventory("blender", INV).status).toBe("need_to_buy");
    expect(matchInventory("", INV).status).toBe("need_to_buy");
    expect(matchInventory("wine", [{ id: "x", name: "", at_studio: true }]).status).toBe("need_to_buy");
  });

  it("only proposes changes for rows a person has not chosen", () => {
    const rows = [
      { id: "a", item: "mug", stock_status: null, stock_overridden: false },
      { id: "b", item: "mug", stock_status: "need_to_buy" as const, stock_overridden: true },
      { id: "c", item: "blender", stock_status: "need_to_buy" as const, stock_overridden: false },
      { id: "d", item: "blender", stock_status: "have_it" as const, stock_overridden: false },
    ];
    expect(stockUpdates(rows, INV)).toEqual([{ id: "a", stock_status: "have_it" }, { id: "d", stock_status: "need_to_buy" }]);
  });
});

describe("buy list", () => {
  const props = [
    { item: "Mug", quantity: 2, stock_status: "have_it" as const, have_it: false, buy_link: null },
    { item: "Blender", quantity: 1, stock_status: "need_to_buy" as const, have_it: false, buy_link: "https://shop.example/blender" },
    { item: "Cutting board", quantity: 3, stock_status: "need_to_buy" as const, have_it: false, buy_link: null },
    { item: "Already bought", quantity: 1, stock_status: "need_to_buy" as const, have_it: true, buy_link: null },
    { item: "Unchecked", quantity: 1, stock_status: null, have_it: false, buy_link: null },
  ];

  it("lists what is not in the studio and not checked off, with a link for each", () => {
    expect(buyList(props)).toEqual([
      { item: "Blender", quantity: 1, link: "https://shop.example/blender" },
      { item: "Cutting board", quantity: 3, link: "https://www.amazon.com/s?k=Cutting%20board" },
      { item: "Unchecked", quantity: 1, link: suggestedLink("Unchecked") },
    ]);
  });

  it("exports a spreadsheet file that cannot run a formula", () => {
    const csv = buyListCsv([{ item: '=HYPERLINK("x")', quantity: 1, link: "https://a.example/?q=1,2" }, { item: 'Mug, "big"', quantity: 2, link: "https://b.example" }]);
    expect(csv.split("\r\n")).toEqual([
      "Item,Quantity,Suggested link",
      `"'=HYPERLINK(""x"")",1,"https://a.example/?q=1,2"`,
      `"Mug, ""big""",2,https://b.example`,
    ]);
  });
});

describe("returns", () => {
  const r = (id: string, by: string | null, needed = true): ReturnProp => ({ id, item: `Item ${id}`, quantity: 1, return_by: by, return_needed: needed, client_name: "Harbor", shoot_date: "2026-12-20" });

  it("suggests a return-by date from the purchase date and leaves bad dates alone", () => {
    expect(suggestedReturnBy("2026-12-20")).toBe("2027-01-19");
    expect(suggestedReturnBy("2026-12-20", 14)).toBe("2027-01-03");
    expect(suggestedReturnBy("nope")).toBeNull();
  });

  it("lists only props that need a return and have a date, soonest first, grouped by day", () => {
    const list = [r("c", "2026-12-30"), r("a", "2026-12-24"), r("x", null), r("y", "2026-12-25", false), r("b", "2026-12-24")];
    expect(returnsDue(list).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect([...returnsByDay(list).keys()]).toEqual(["2026-12-24", "2026-12-30"]);
    expect(returnsByDay(list).get("2026-12-24")).toHaveLength(2);
  });

  it("says how close a return is", () => {
    expect(returnLabel("2026-12-24", "2026-12-24")).toBe("due today");
    expect(returnLabel("2026-12-26", "2026-12-24")).toBe("due in 2 days");
    expect(returnLabel("2026-12-25", "2026-12-24")).toBe("due in 1 day");
    expect(returnLabel("2026-12-23", "2026-12-24")).toBe("overdue by 1 day");
  });
});

const prop = (extra: Partial<SheetProp> = {}): SheetProp => ({
  id: "p1", shoot_asset_id: null, item: "Blender", quantity: 1, sourcing: null, have_it: false, prop_id: null, origin: "ai", edited: false, position: 0,
  stock_status: "need_to_buy", stock_overridden: false, buy_link: null, purchased_on: null, return_by: null, return_needed: false, ...extra,
});
const run = vi.fn(async (fn: () => Promise<string>) => { await fn(); return true; });

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  run.mockClear();
  api.updateProp.mockResolvedValue(undefined);
});

describe("prop controls", () => {
  it("a person's choice is saved as overridden, and never touches sourcing", async () => {
    render(<PropRowStock p={prop({ stock_status: "have_it" })} busy={false} run={run} />);
    fireEvent.change(screen.getByLabelText("Studio stock for Blender"), { target: { value: "need_to_buy" } });
    await waitFor(() => expect(api.updateProp).toHaveBeenCalledWith("p1", { stock_status: "need_to_buy", stock_overridden: true }));
    expect(Object.keys(api.updateProp.mock.calls[0][1] as object)).not.toContain("sourcing");
  });

  it("buying details show for a prop to buy: a purchase date suggests a return-by date, the return flag saves", async () => {
    render(<PropRowStock p={prop()} busy={false} run={run} />);
    fireEvent.change(screen.getByLabelText("Bought on for Blender"), { target: { value: "2026-12-20" } });
    await waitFor(() => expect(api.updateProp).toHaveBeenCalledWith("p1", { purchased_on: "2026-12-20", return_by: "2027-01-19" }));
    fireEvent.click(screen.getByLabelText("Return needed: Blender"));
    await waitFor(() => expect(api.updateProp).toHaveBeenCalledWith("p1", { return_needed: true }));
  });

  it("a prop the studio has shows no buying fields", () => {
    render(<PropRowStock p={prop({ stock_status: "have_it" })} busy={false} run={run} />);
    expect(screen.queryByLabelText("Bought on for Blender")).toBeNull();
  });

  it("the toolbar matches the inventory and counts the buy list", async () => {
    api.matchSheetProps.mockResolvedValue(2);
    render(<PropToolbar sheetId="cs1" props={[prop(), prop({ id: "p2", item: "Mug", stock_status: "have_it" })]} busy={false} run={run} />);
    expect(screen.getByRole("button", { name: "Buy list (1)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Match studio inventory" }));
    await waitFor(() => expect(api.matchSheetProps).toHaveBeenCalledWith("cs1"));
  });

  it("the production calendar lists returns due in the month, and says so when they cannot load", async () => {
    api.loadReturnsDue.mockResolvedValueOnce([{ id: "r1", item: "Blender", quantity: 2, return_by: "2026-12-24", return_needed: true, client_name: "Harbor", shoot_date: "2026-12-20" }]);
    const { unmount } = render(<PropReturnsDue from="2026-12-01" to="2026-12-31" today="2026-12-22" />);
    expect((await screen.findByTestId("returns-due")).textContent).toContain("2 x Blender (Harbor)");
    expect(screen.getByTestId("returns-due").textContent).toContain("due in 2 days");
    expect(api.loadReturnsDue).toHaveBeenCalledWith("2026-12-01", "2026-12-31");
    unmount();
    api.loadReturnsDue.mockRejectedValueOnce(new Error("down"));
    render(<PropReturnsDue from="2026-12-01" to="2026-12-31" today="2026-12-22" />);
    expect(await screen.findByTestId("returns-due-error")).toBeTruthy();
  });
});
