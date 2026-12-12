/**
 * Creators > Tracking (US-001): Ellie's creator tracking sheet as a Verdanote table.
 *
 * - Her columns in her order, Client / Asset / Creator frozen.
 * - One month at a time (defaults to this month), filtered by the top client picker, a status filter
 *   and "Not green".
 * - Status cells are green (done), amber (in progress) or red (late); footage due turns red once the
 *   date has passed with nothing received.
 * - Every cell saves on change, reminder boxes follow footage due unless ticked by hand, and a
 *   linked asset opens its task panel.
 * Row rules (staff only, client logins and signed-out visitors get nothing) are in
 * supabase/tests/creator_productions_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadTracking: vi.fn(), saveCell: vi.fn(), addRow: vi.fn(), deleteRow: vi.fn(), loadClientAssets: vi.fn() }));
const selected = vi.hoisted(() => ({ slug: "bearaby" }));
const loadBrandsAndTeam = vi.fn();
vi.mock("@/features/dashboard/creatorTrackingApi", () => api);
vi.mock("@/features/dashboard/api", () => ({ loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/contexts/ClientSelectionContext", () => ({ useSelectedClientSlug: () => selected.slug }));
vi.mock("@/hooks/useTaskStatuses", () => ({
  useAssetStatuses: () => ({ data: new Map([["cu-1", { clickupTaskId: "cu-1", status: "editing", name: "Editing", color: "#f8ae00", stuck: false }]]) }),
}));
vi.mock("@/features/home/OpenAssetPanel", () => ({
  OpenAssetPanel: ({ clickupTaskId }: { clickupTaskId: string | null }) => (clickupTaskId ? <div data-testid="asset-panel">{clickupTaskId}</div> : null),
}));

import { answerConfirm } from "@/test/productionConfirm";
import CreatorTrackingPage from "@/features/dashboard/CreatorTrackingPage";
import {
  COLUMNS, cellTone, cellValue, currentMonth, filterRows, footageLate, isNotGreen, isoDay, parseMonth, reminderChecked, sortRows, type TrackingRow,
} from "@/features/dashboard/creatorTrackingModel";

const dayOffset = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return isoDay(d); };
const TODAY = isoDay(new Date());
const MONTH = currentMonth(new Date());

const row = (id: string, extra: Partial<TrackingRow> = {}): TrackingRow => ({
  id, month: MONTH, client_slug: "bearaby", clickup_task_id: null, asset_name: `Asset ${id}`, creator_id: null, creator_name: `Creator ${id}`,
  creator_email: null, shipping_address: null, contract_link: null, contract_start: null, contract_stage: null, gusto_status: null, theme: null,
  product: null, product_tracking: null, product_eta: null, product_stage: null, prop: null, prop_tracking: null, brief_sent: false,
  upload_link_sent: false, footage_due: null, footage_received: null, reminder_3d: null, reminder_1d: null, reminder_today: null, status: null,
  payment: null, completed: false, position: 0, created_at: "2026-12-01T00:00:00Z", ...extra,
});
const ALL_GREEN: Partial<TrackingRow> = {
  contract_stage: "Contracted", gusto_status: "In Gusto", product_stage: "Delivered", brief_sent: true, upload_link_sent: true,
  footage_due: dayOffset(-3), footage_received: dayOffset(-4), status: "footage approved", payment: "Paid",
};

describe("creator tracking model", () => {
  it("has Ellie's columns in her order, with Client, Asset and Creator frozen", () => {
    expect(COLUMNS.map((c) => c.label)).toEqual([
      "Client", "Asset Name", "Creator", "Creator email", "Shipping address", "Contract Link", "Contract Start", "Contract Stage", "Gusto Status",
      "Theme", "Product", "Product tracking", "ETA", "Product stage", "Prop", "Prop Tracking", "Brief Sent", "Upload Link", "Footage Due",
      "Footage received", "3 day", "1 day", "Today", "Status", "payment", "Completed",
    ]);
    expect(COLUMNS.filter((c) => c.frozen).map((c) => c.label)).toEqual(["Client", "Asset Name", "Creator"]);
  });

  it("offers the Gusto, payment and status values Ellie uses", () => {
    const opts = (f: string) => COLUMNS.find((c) => c.field === f)!.options;
    expect(opts("gusto_status")).toEqual(expect.arrayContaining(["Need to send to Gusto", "Sent to Gusto", "In Gusto", "Sent to tottax"]));
    expect(opts("payment")).toEqual(expect.arrayContaining(["Approved", "Paid"]));
    expect(opts("status")).toEqual(["Shooting", "footage due", "needs review", "sent to queue", "Stuck/reshoot", "footage approved"]);
  });

  it("turns footage due red once the date has passed with nothing received", () => {
    expect(footageLate(row("a", { footage_due: dayOffset(-1) }), TODAY)).toBe(true);
    expect(cellTone(row("a", { footage_due: dayOffset(-1) }), "footage_due", TODAY)).toBe("late");
    expect(cellTone(row("a", { footage_due: TODAY }), "footage_due", TODAY)).toBe("progress");
    expect(cellTone(row("a", { footage_due: dayOffset(-1), footage_received: TODAY }), "footage_due", TODAY)).toBe("done");
  });

  it("colors statuses green when done, amber in progress and red when late", () => {
    expect(cellTone(row("a", { product_stage: "DELAY" }), "product_stage", TODAY)).toBe("late");
    expect(cellTone(row("a", { status: "Stuck/reshoot" }), "status", TODAY)).toBe("late");
    expect(cellTone(row("a", { gusto_status: "Need to send to Gusto" }), "gusto_status", TODAY)).toBe("progress");
    expect(cellTone(row("a", { payment: "Paid" }), "payment", TODAY)).toBe("done");
    expect(cellTone(row("a"), "contract_stage", TODAY)).toBe("progress");
    expect(isNotGreen(row("g", ALL_GREEN), TODAY)).toBe(false);
    expect(isNotGreen(row("g", { ...ALL_GREEN, payment: "Approved" }), TODAY)).toBe(true);
  });

  it("ticks reminder boxes from footage due unless Ellie set them by hand", () => {
    const due2 = row("a", { footage_due: dayOffset(2) });
    expect(reminderChecked(due2, "reminder_3d", 3, TODAY)).toBe(true);
    expect(reminderChecked(due2, "reminder_1d", 1, TODAY)).toBe(false);
    expect(reminderChecked({ ...due2, reminder_1d: true }, "reminder_1d", 1, TODAY)).toBe(true);
    expect(reminderChecked({ ...due2, reminder_3d: false }, "reminder_3d", 3, TODAY)).toBe(false);
    expect(reminderChecked(row("a", { footage_due: TODAY }), "reminder_today", 0, TODAY)).toBe(true);
    expect(reminderChecked(row("a", { footage_due: TODAY, footage_received: TODAY }), "reminder_today", 0, TODAY)).toBe(false);
  });

  it("filters by status and by not green, and checks typed values", () => {
    const rows = [row("a", { status: "Shooting" }), row("b", ALL_GREEN), row("c")];
    expect(filterRows(rows, { status: "Shooting", notGreen: false }, TODAY).map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(rows, { status: "__none", notGreen: false }, TODAY).map((r) => r.id)).toEqual(["c"]);
    expect(filterRows(rows, { status: "", notGreen: true }, TODAY).map((r) => r.id)).toEqual(["a", "c"]);
    expect(cellValue("text", "  ")).toBeNull();
    expect(cellValue("date", "2026-12-20")).toBe("2026-12-20");
    expect(() => cellValue("date", "12/20")).toThrow(/date/);
    expect(parseMonth("2026-13", new Date(2026, 11, 3))).toBe("2026-12");
    expect(sortRows([row("b", { asset_name: "Asset 10" }), row("a", { asset_name: "Asset 2" })], (s) => s).map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("Creator tracking page", () => {
  const LATE = row("late", { creator_name: "Late Creator", footage_due: dayOffset(-1), clickup_task_id: "cu-1", asset_name: "December Asset 1" });
  const GREEN = row("green", { ...ALL_GREEN, creator_name: "Done Creator", asset_name: "December Asset 2" });

  beforeEach(() => {
    selected.slug = "bearaby";
    for (const f of [...Object.values(api), loadBrandsAndTeam]) f.mockReset();
    api.loadTracking.mockResolvedValue([LATE, GREEN]);
    api.saveCell.mockResolvedValue(undefined);
    api.addRow.mockResolvedValue(undefined);
    api.deleteRow.mockResolvedValue(undefined);
    api.loadClientAssets.mockResolvedValue([{ clickup_task_id: "cu-9", task_name: "December Asset 2" }]);
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "bearaby", name: "Bearaby", active: true }], users: [] });
  });

  const renderAt = (q = "") => render(<MemoryRouter initialEntries={[`/x${q}`]}><Routes><Route path="/x" element={<CreatorTrackingPage />} /></Routes></MemoryRouter>);

  it("loads this month for the picked client, shows the late footage cell in red and lists it under Not green", async () => {
    renderAt();
    await screen.findByTestId("tracking-row-late");
    expect(api.loadTracking).toHaveBeenCalledWith(MONTH, "bearaby");
    expect(screen.getByTestId("cell-late-footage_due").getAttribute("data-tone")).toBe("late");
    expect(screen.getByTestId("cell-late-footage_due").className).toMatch(/bg-red/);
    expect(screen.getByTestId("cell-green-footage_due").getAttribute("data-tone")).toBe("done");
    expect(within(screen.getByTestId("cell-late-client_slug")).getByText("Bearaby")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Not green only"));
    await waitFor(() => expect(screen.queryByTestId("tracking-row-green")).toBeNull());
    expect(screen.getByTestId("tracking-row-late")).toBeTruthy();
  });

  it("picks out the row a calendar link names (?row=)", async () => {
    renderAt("?row=late");
    const tr = await screen.findByTestId("tracking-row-late");
    expect(tr.getAttribute("data-focused")).toBe("true");
    expect(tr.className).toMatch(/outline/);
    expect(screen.getByTestId("tracking-row-green").getAttribute("data-focused")).toBeNull();
  });

  it("shows one creator's rows from the pipeline's See tracking link, with a way back to everyone (US-018)", async () => {
    api.loadTracking.mockResolvedValue([{ ...LATE, creator_id: "c-late" }, { ...GREEN, creator_id: "c-green" }]);
    renderAt("?creator=c-late&month=2026-11");
    await screen.findByTestId("tracking-row-late");
    expect(api.loadTracking).toHaveBeenCalledWith("2026-11", "bearaby");
    expect(screen.queryByTestId("tracking-row-green")).toBeNull();
    expect(screen.getByTestId("tracking-creator-filter")).toHaveTextContent("Showing Late Creator");
    fireEvent.click(screen.getByRole("button", { name: "Show every creator" }));
    expect(await screen.findByTestId("tracking-row-green")).toBeTruthy();
  });

  it("filters by status", async () => {
    api.loadTracking.mockResolvedValue([LATE, GREEN]);
    renderAt();
    await screen.findByTestId("tracking-row-late");
    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "footage approved" } });
    await waitFor(() => expect(screen.queryByTestId("tracking-row-late")).toBeNull());
    expect(screen.getByTestId("tracking-row-green")).toBeTruthy();
  });

  it("saves each cell inline: dropdowns, text, dates, boxes and reminders", async () => {
    renderAt();
    await screen.findByTestId("tracking-row-late");
    fireEvent.change(screen.getByLabelText("Gusto Status for Late Creator"), { target: { value: "Need to send to Gusto" } });
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("late", "gusto_status", "Need to send to Gusto", {}));
    const email = screen.getByLabelText("Creator email for Late Creator");
    fireEvent.change(email, { target: { value: "  creator@example.test " } });
    fireEvent.blur(email);
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("late", "creator_email", "creator@example.test", {}));
    fireEvent.change(screen.getByLabelText("Footage received for Late Creator"), { target: { value: TODAY } });
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("late", "footage_received", TODAY, {}));
    expect(screen.getByTestId("cell-late-footage_due").getAttribute("data-tone")).toBe("done");
    fireEvent.click(screen.getByLabelText("Brief Sent for Late Creator"));
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("late", "brief_sent", true, {}));
    expect((screen.getByLabelText("1 day reminder for Done Creator") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByLabelText("1 day reminder for Done Creator"));
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("green", "reminder_1d", true, {}));
  });

  it("shows an error and reloads when a save fails", async () => {
    api.saveCell.mockRejectedValue(new Error("The change was not saved: the row is gone or you no longer have access."));
    renderAt();
    await screen.findByTestId("tracking-row-late");
    fireEvent.change(screen.getByLabelText("payment for Late Creator"), { target: { value: "Paid" } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/not saved/);
    await waitFor(() => expect(api.loadTracking).toHaveBeenCalledTimes(2));
  });

  it("opens a linked asset, and offers to link one when a row has none", async () => {
    renderAt();
    fireEvent.click(await screen.findByText("December Asset 1"));
    expect((await screen.findByTestId("asset-panel")).textContent).toBe("cu-1");
    expect(within(screen.getByTestId("cell-late-asset_name")).getByRole("button", { name: "Copy brief link" })).toBeTruthy();
    // US-023: the linked asset shows its current ClickUp status.
    expect(within(screen.getByTestId("cell-late-asset_name")).getByTestId("asset-status-cu-1").textContent).toContain("Editing");
    const cell = screen.getByTestId("cell-green-asset_name");
    expect(within(cell).getByText(/No asset linked/)).toBeTruthy();
    fireEvent.click(within(cell).getByText("link"));
    await waitFor(() => expect(api.loadClientAssets).toHaveBeenCalledWith("bearaby"));
    const pick = await within(cell).findByLabelText("Link an asset for Done Creator");
    await within(pick).findByText("December Asset 2");
    fireEvent.change(pick, { target: { value: "cu-9" } });
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("green", "clickup_task_id", "cu-9", { asset_name: "December Asset 2" }));
  });

  it("adds a row for the picked client and month, and asks for a client first", async () => {
    renderAt("?month=2026-11");
    await screen.findByTestId("tracking-row-late");
    expect(api.loadTracking).toHaveBeenCalledWith("2026-11", "bearaby");
    expect(screen.getByTestId("tracking-month").textContent).toBe("November 2026");
    fireEvent.click(screen.getByText("Add row"));
    await waitFor(() => expect(api.addRow).toHaveBeenCalledWith("2026-11", "bearaby"));
  });

  it("needs a client to add a row and loads every client without one", async () => {
    selected.slug = "";
    renderAt();
    await screen.findByTestId("tracking-row-late");
    expect(api.loadTracking).toHaveBeenCalledWith(MONTH, "");
    expect((screen.getByText("Add row").closest("button") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Pick a client at the top to add a row.")).toBeTruthy();
  });

  it("deletes a row after a confirm", async () => {
    renderAt();
    fireEvent.click(await screen.findByLabelText("Delete the row for Late Creator"));
    await answerConfirm("Delete");
    await waitFor(() => expect(api.deleteRow).toHaveBeenCalledWith("late"));
  });

  it("shows product tracking, ETA and stage from a linked shipment, read only (US-021)", async () => {
    api.loadTracking.mockResolvedValue([row("ship", { creator_name: "Shipped Creator", product_tracking: "UPS 1Z9", product_eta: "2026-12-20", product_stage: "Delivered", prop_tracking: "typed prop", shipment_tracking: [{ item: "product" }] })]);
    renderAt();
    await screen.findByTestId("tracking-row-ship");
    expect(screen.getByTestId("from-shipment-ship-product_stage").textContent).toMatch(/Delivered/);
    expect(screen.getByTestId("from-shipment-ship-product_tracking").textContent).toMatch(/UPS 1Z9/);
    expect(screen.getByTestId("from-shipment-ship-product_eta").textContent).toMatch(/2026-12-20/);
    expect(screen.getByTestId("cell-ship-product_stage").getAttribute("data-tone")).toBe("done");
    expect(screen.queryByLabelText("Product stage for Shipped Creator")).toBeNull();
    expect((screen.getByLabelText("Prop Tracking for Shipped Creator") as HTMLInputElement).value).toBe("typed prop");
  });

  it("links product and prop tracking to the detected carrier (US-021)", async () => {
    api.loadTracking.mockResolvedValue([row("trk", { creator_name: "Tracked Creator", product_tracking: "USPS 9400 1118 9922 3344 5566 77", prop_tracking: "N/A" })]);
    renderAt();
    await screen.findByTestId("tracking-row-trk");
    const link = within(screen.getByTestId("track-trk-product_tracking")).getByRole("link");
    expect(link.textContent).toBe("USPS");
    expect(link.getAttribute("href")).toBe("https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111899223344556677");
    expect(screen.queryByTestId("track-trk-prop_tracking")).toBeNull();
  });

  it("shows an empty month plainly", async () => {
    api.loadTracking.mockResolvedValue([]);
    renderAt("?month=2026-04");
    expect(await screen.findByText("No creator rows in April 2026 for Bearaby.")).toBeTruthy();
  });
});
