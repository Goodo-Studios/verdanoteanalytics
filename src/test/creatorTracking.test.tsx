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
 * - US-017: each row holds the creator's Rolka upload link; copying the row's brief link ticks
 *   "Upload Link" with the date, and the row shows when the creator opened it.
 * Row rules (staff only, client logins and signed-out visitors get nothing) are in
 * supabase/tests/creator_productions_test.sql.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

const api = vi.hoisted(() => ({ loadTracking: vi.fn(), saveCell: vi.fn(), addRow: vi.fn(), deleteRow: vi.fn(), loadClientAssets: vi.fn(), loadProductHistory: vi.fn() }));
const selected = vi.hoisted(() => ({ slug: "brandA" }));
const loadBrandsAndTeam = vi.fn();
vi.mock("@/features/dashboard/creatorTrackingApi", () => api);
const shipApi = vi.hoisted(() => ({ loadTracked: vi.fn(), ensureClientLink: vi.fn() }));
vi.mock("@/features/dashboard/shipmentTrackingApi", () => shipApi);
vi.mock("@/features/dashboard/CreatorDraftsPanel", () => ({ CreatorDraftsPanel: () => null }));
const inventory = vi.hoisted(() => ({ loadClientProducts: vi.fn(), saveClientProduct: vi.fn() }));
vi.mock("@/features/dashboard/inventoryApi", () => inventory);
const briefApi = vi.hoisted(() => ({
  ensureRowBriefLink: vi.fn(), ensureBriefLink: vi.fn(), loadBriefLink: vi.fn(), revokeBriefLink: vi.fn(),
  loadAssetUploadLink: vi.fn(), saveAssetUploadLink: vi.fn(), cleanUploadLink: (s: string) => s.trim() || null,
}));
vi.mock("@/features/public-links/briefLinkApi", () => briefApi);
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
  COLUMNS, cellTone, cellValue, currentMonth, filterRows, footageLate, isNotGreen, isoDay, parseMonth, reminderChecked, sortRows, payeeName, withPayee, type TrackingRow,
} from "@/features/dashboard/creatorTrackingModel";

const dayOffset = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return isoDay(d); };
const TODAY = isoDay(new Date());
const MONTH = currentMonth(new Date());

const row = (id: string, extra: Partial<TrackingRow> = {}): TrackingRow => ({
  id, month: MONTH, client_slug: "brandA", clickup_task_id: null, asset_name: `Asset ${id}`, creator_id: null, creator_name: `Creator ${id}`,
  creator_email: null, shipping_address: null, contract_link: null, contract_start: null, contract_stage: null, gusto_status: null, theme: null,
  product: null, product_tracking: null, product_eta: null, product_stage: null, prop: null, prop_tracking: null, brief_sent: false,
  upload_link: null, upload_link_sent: false, upload_link_sent_at: null, brief_opened_at: null, footage_due: null, footage_received: null, reminder_3d: null, reminder_1d: null, reminder_today: null, status: null,
  payment: null, completed: false, position: 0, created_at: "2026-12-01T00:00:00Z", ...extra,
});
const ALL_GREEN: Partial<TrackingRow> = {
  contract_stage: "Contracted", gusto_status: "In Gusto", product_stage: "Delivered", brief_sent: true, upload_link_sent: true,
  footage_due: dayOffset(-3), footage_received: dayOffset(-4), status: "footage approved", payment: "Paid",
};

describe("creator tracking model", () => {
  it("has Ellie's columns in her order (plus the read-only Payee column, US-049), with Client, Asset and Creator frozen", () => {
    expect(COLUMNS.map((c) => c.label)).toEqual([
      "Client", "Asset Name", "Creator", "Creator email", "Payee (contract and payment)", "Shipping address", "Contract Link", "Contract Start", "Contract Stage", "Gusto Status",
      "Theme", "Product", "Product tracking", "ETA", "Product stage", "Prop", "Prop Tracking", "Brief Sent", "Rolka upload link", "Upload Link", "Footage Due",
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
    expect(cellValue("link", " https://rolka.example/u/abc ")).toBe("https://rolka.example/u/abc");
    expect(cellValue("link", "")).toBeNull();
    expect(() => cellValue("link", "rolka.example/u/abc")).toThrow(/https/);
    expect(() => cellValue("link", "javascript:alert(1)")).toThrow(/https/);
    expect(parseMonth("2026-13", new Date(2026, 11, 3))).toBe("2026-12");
    expect(sortRows([row("b", { asset_name: "Asset 10" }), row("a", { asset_name: "Asset 2" })], (s) => s).map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("Creator tracking page", () => {
  const LATE = row("late", { creator_name: "Late Creator", footage_due: dayOffset(-1), clickup_task_id: "cu-1", asset_name: "December Asset 1" });
  const GREEN = row("green", { ...ALL_GREEN, creator_name: "Done Creator", asset_name: "December Asset 2" });

  beforeEach(() => {
    selected.slug = "brandA";
    inventory.loadClientProducts.mockResolvedValue([]);
    inventory.saveClientProduct.mockReset();
    for (const f of [...Object.values(api), loadBrandsAndTeam]) f.mockReset();
    shipApi.loadTracked.mockReset();
    shipApi.ensureClientLink.mockReset();
    shipApi.loadTracked.mockResolvedValue([]);
    api.loadTracking.mockResolvedValue([LATE, GREEN]);
    api.saveCell.mockResolvedValue(undefined);
    api.addRow.mockResolvedValue(undefined);
    api.deleteRow.mockResolvedValue(undefined);
    api.loadClientAssets.mockResolvedValue([{ clickup_task_id: "cu-9", task_name: "December Asset 2" }]);
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "brandA", name: "Brand A", active: true }], users: [] });
  });

  const renderAt = (q = "") => render(<MemoryRouter initialEntries={[`/x${q}`]}><Routes><Route path="/x" element={<CreatorTrackingPage />} /></Routes></MemoryRouter>);

  it("loads this month for the picked client, shows the late footage cell in red and lists it under Not green", async () => {
    renderAt();
    await screen.findByTestId("tracking-row-late");
    expect(api.loadTracking).toHaveBeenCalledWith(MONTH, "brandA");
    expect(screen.getByTestId("cell-late-footage_due").getAttribute("data-tone")).toBe("late");
    expect(screen.getByTestId("cell-late-footage_due").className).toMatch(/bg-red/);
    expect(screen.getByTestId("cell-green-footage_due").getAttribute("data-tone")).toBe("done");
    expect(within(screen.getByTestId("cell-late-client_slug")).getByText("Brand A")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Not green only"));
    await waitFor(() => expect(screen.queryByTestId("tracking-row-green")).toBeNull());
    expect(screen.getByTestId("tracking-row-late")).toBeTruthy();
  });

  it("shows the payee on each row: LLC, else legal name, else the creator name (US-049)", async () => {
    api.loadTracking.mockResolvedValue([
      { ...LATE, payee_name: "Stone Media LLC" },
      { ...GREEN, payee_name: "Done Creator" },
    ]);
    renderAt();
    expect((await screen.findByTestId("payee-late")).textContent).toBe("Stone Media LLC");
    expect(screen.getByTestId("payee-green").textContent).toBe("Done Creator");
    expect(screen.getByRole("columnheader", { name: "Payee (contract and payment)" })).toBeTruthy();
  });

  it("links the creator on a row to the creator page, and only when the row has a creator (US-050)", async () => {
    api.loadTracking.mockResolvedValue([{ ...LATE, creator_id: "c-late" }, GREEN]);
    renderAt();
    const link = await screen.findByTestId("creator-link-late");
    expect(link.getAttribute("href")).toMatch(/\/creators\/c-late$/);
    expect(screen.queryByTestId("creator-link-green")).toBeNull();
  });

  it("lists product shipments still without a tracking number two business days after the request, with a ready-to-copy nudge (US-047)", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const old = new Date(Date.now() - 14 * 86400000).toISOString();
    const fresh = new Date().toISOString();
    const ship = (id: string, extra: Record<string, unknown>) => ({ id, lane: "creator", item: "product", client_slug: "brandA", status: "No tracking yet", tracking_number: null, created_at: old, client_token: null,
      creator_productions: { creator_name: `Creator ${id}`, asset_name: "December Asset 1", month: "2026-12" }, ...extra });
    shipApi.loadTracked.mockResolvedValue([ship("due", {}), ship("fresh", { created_at: fresh }), ship("hasnum", { tracking_number: "1Z999AA10123456784" }), ship("otherclient", { client_slug: "brandB" })]);
    shipApi.ensureClientLink.mockResolvedValue("nudgetok");
    renderAt();
    const panel = await screen.findByTestId("tracking-nudges");
    expect(panel).toHaveTextContent("Waiting on tracking numbers (1)");
    expect(screen.getByTestId("nudge-due")).toHaveTextContent("Creator due");
    expect(screen.queryByTestId("nudge-fresh")).toBeNull();
    expect(screen.queryByTestId("nudge-hasnum")).toBeNull();
    expect(screen.queryByTestId("nudge-otherclient")).toBeNull();
    fireEvent.click(within(screen.getByTestId("nudge-due")).getByRole("button", { name: "Copy nudge" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(shipApi.ensureClientLink).toHaveBeenCalledWith("due");
    expect(writeText.mock.calls[0][0]).toMatch(/Brand A.*\/add-tracking\/nudgetok/s);
    expect(await screen.findByText("Nudge copied.")).toBeTruthy();
  });

  it("shows no nudge panel when nothing is waiting", async () => {
    renderAt();
    await screen.findByTestId("tracking-row-late");
    expect(screen.queryByTestId("tracking-nudges")).toBeNull();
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
    expect(api.loadTracking).toHaveBeenCalledWith("2026-11", "brandA");
    expect(screen.queryByTestId("tracking-row-green")).toBeNull();
    expect(screen.getByTestId("tracking-creator-filter")).toHaveTextContent("Showing Late Creator");
    fireEvent.click(screen.getByRole("button", { name: "Show every creator" }));
    expect(await screen.findByTestId("tracking-row-green")).toBeTruthy();
  });

  it("keeps the selected month editable when the prior request finishes last", async () => {
    let finishNovember!: (rows: TrackingRow[]) => void;
    const november = new Promise<TrackingRow[]>((resolve) => { finishNovember = resolve; });
    api.loadTracking.mockReturnValueOnce(november).mockResolvedValueOnce([GREEN]);
    renderAt("?month=2026-11");
    expect(api.loadTracking).toHaveBeenCalledWith("2026-11", "brandA");
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-12" } });
    await screen.findByTestId("tracking-row-green");
    await act(async () => { finishNovember([LATE]); await november; });
    expect(screen.queryByTestId("tracking-row-late")).toBeNull();
    fireEvent.click(screen.getByLabelText("Completed for Done Creator"));
    expect(api.saveCell).toHaveBeenCalledWith("green", "completed", true, {});
  });

  it("reports a failed save after switching months without replacing the new rows", async () => {
    const notify = vi.spyOn(toast, "error");
    let failSave!: (error: Error) => void;
    api.saveCell.mockReturnValueOnce(new Promise((_, reject) => { failSave = reject; }));
    api.loadTracking.mockResolvedValueOnce([LATE]).mockResolvedValueOnce([GREEN]);
    renderAt("?month=2026-11");
    fireEvent.click(await screen.findByLabelText("Completed for Late Creator"));
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-12" } });
    await screen.findByTestId("tracking-row-green");
    await act(async () => { failSave(new Error("Offline")); });
    expect(notify).toHaveBeenCalledWith("Change failed for Brand A, November 2026", expect.objectContaining({ description: "Offline" }));
    expect(screen.queryByTestId("tracking-row-late")).toBeNull();
    notify.mockRestore();
  });

  it("retains unrecognized names and lists only this client's active products for selection", async () => {
    inventory.loadClientProducts.mockResolvedValue([
      { id: "p1", client_slug: "brandA", name: "Velvet", active: true },
      { id: "p2", client_slug: "brandA", name: "Cotton", active: false },
      { id: "p3", client_slug: "other", name: "Sample", active: true },
    ]);
    api.loadTracking.mockResolvedValue([{ ...LATE, product: "Original" }, { ...GREEN, product: " velvet " }]);
    api.loadProductHistory.mockResolvedValue([{ ...LATE, product: "Original" }, { ...GREEN, product: " velvet " }]);
    renderAt();
    const picker = await screen.findByLabelText("Product for Late Creator");
    expect(picker).toHaveValue("Original");
    expect(screen.getByLabelText("Product for Done Creator")).toHaveValue("Velvet");
    expect(within(picker).queryByText("Sample")).toBeNull();
    expect(within(picker).queryByText("Cotton")).toBeNull();
    expect(api.saveCell).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Review unmatched products"));
    expect(await screen.findByText(/1 unmatched row across/)).toBeTruthy();
    fireEvent.change(picker, { target: { value: "Velvet" } });
    expect(api.saveCell).toHaveBeenCalledWith("late", "product", "Velvet", {});
  });

  it("adds, renames and deactivates a shared inventory product", async () => {
    inventory.saveClientProduct.mockImplementation(async (_id, client_slug, name, active) => ({ id: "p1", name, client_slug, active }));
    renderAt();
    fireEvent.click(await screen.findByText("Manage products"));
    const input = screen.getByLabelText("Product name");
    const picker = screen.getByLabelText("Product for Late Creator");
    fireEvent.change(input, { target: { value: "Velvet" } });
    fireEvent.click(screen.getByText("Add product"));
    await within(picker).findByText("Velvet");
    fireEvent.change(screen.getByLabelText("Product to manage"), { target: { value: "p1" } });
    fireEvent.change(input, { target: { value: "Throw" } });
    fireEvent.click(screen.getByText("Rename product"));
    await within(picker).findByText("Throw");
    fireEvent.change(screen.getByLabelText("Product to manage"), { target: { value: "p1" } });
    fireEvent.click(screen.getByText("Deactivate"));
    await waitFor(() => expect(within(picker).queryByText("Throw")).toBeNull());
    expect(inventory.saveClientProduct).toHaveBeenLastCalledWith("p1", "brandA", "Throw", false);
  });

  it("finds a client's product across months and jumps to the matching creator", async () => {
    api.loadProductHistory.mockResolvedValue([{ ...LATE, month: "2026-09", product: "Velvet blanket" }, { ...GREEN, product: "Cotton throw" }]);
    renderAt("?month=2026-12&status=Shooting");
    fireEvent.change(screen.getByLabelText("Product across all months"), { target: { value: "velvet" } });
    fireEvent.click(screen.getByText("Search products"));
    fireEvent.click(await screen.findByText(/September 2026 · Late Creator/));
    expect(api.loadProductHistory).toHaveBeenCalledWith("brandA");
    expect(api.loadTracking).toHaveBeenCalledWith("2026-09", "brandA");
    expect(await screen.findByTestId("tracking-row-late")).toHaveAttribute("data-focused", "true");
  });

  it("filters by a product picked from the client's list, across every month", async () => {
    inventory.loadClientProducts.mockResolvedValue([
      { id: "p1", client_slug: "brandA", name: "Velvet blanket", active: true },
      { id: "p2", client_slug: "brandA", name: "Cotton throw", active: true },
    ]);
    api.loadProductHistory.mockResolvedValue([
      { ...LATE, month: "2026-09", product: "velvet blanket " },
      { ...GREEN, month: "2026-11", product: "Cotton throw" },
    ]);
    renderAt("?month=2026-12");
    const filter = await screen.findByLabelText("Product filter");
    await waitFor(() => expect(filter).not.toBeDisabled());
    fireEvent.change(filter, { target: { value: "Velvet blanket" } });
    expect(await screen.findByText(/September 2026 · Late Creator/)).toBeInTheDocument();
    expect(screen.queryByText(/November 2026/)).toBeNull();
    expect(screen.getByText(/1 matching row across all months/)).toBeInTheDocument();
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
    await waitFor(() => expect(api.loadClientAssets).toHaveBeenCalledWith("brandA"));
    const pick = await within(cell).findByLabelText("Link an asset for Done Creator");
    await within(pick).findByText("December Asset 2");
    fireEvent.change(pick, { target: { value: "cu-9" } });
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("green", "clickup_task_id", "cu-9", { asset_name: "December Asset 2" }));
  });

  it("saves the Rolka upload link typed on a row and refuses one that is not a link (US-017)", async () => {
    renderAt();
    await screen.findByTestId("tracking-row-late");
    const input = screen.getByLabelText("Rolka upload link for Late Creator");
    fireEvent.change(input, { target: { value: "not a link" } });
    fireEvent.blur(input);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Rolka link/);
    expect(api.saveCell).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: " https://rolka.example/u/late " } });
    fireEvent.blur(input);
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("late", "upload_link", "https://rolka.example/u/late", {}));
    expect(within(screen.getByTestId("cell-late-upload_link")).getByRole("link", { name: "open" }).getAttribute("href")).toBe("https://rolka.example/u/late");
  });

  it("copying a row's brief link with an upload link ticks Upload Link with the date (US-017)", async () => {
    const withLink = { ...LATE, upload_link: "https://rolka.example/u/late" };
    api.loadTracking.mockResolvedValue([withLink, GREEN]);
    briefApi.ensureRowBriefLink.mockResolvedValue({ id: "l1", clickup_task_id: "cu-1", token: "t".repeat(40), created_at: "2026-12-12T00:00:00Z", upload_link: withLink.upload_link, upload_link_sent_at: "2026-12-12T18:00:00Z" });
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    renderAt();
    await screen.findByTestId("tracking-row-late");
    expect((screen.getByLabelText("Upload Link for Late Creator") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(screen.getByTestId("cell-late-asset_name")).getByRole("button", { name: "Copy brief link" }));
    await waitFor(() => expect(briefApi.ensureRowBriefLink).toHaveBeenCalledWith("late"));
    await waitFor(() => expect((screen.getByLabelText("Upload Link for Late Creator") as HTMLInputElement).checked).toBe(true));
    expect(screen.getByTestId("upload-sent-late").textContent).toBe(new Date("2026-12-12T18:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }));
    expect(screen.getByTestId("cell-late-upload_link_sent").getAttribute("data-tone")).toBe("done");
    expect(briefApi.ensureBriefLink).not.toHaveBeenCalled();
  });

  it("copying a row's brief link with no upload link leaves Upload Link alone (US-017)", async () => {
    briefApi.ensureRowBriefLink.mockResolvedValue({ id: "l1", clickup_task_id: "cu-1", token: "t".repeat(40), created_at: "2026-12-12T00:00:00Z", upload_link: null, upload_link_sent_at: null });
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    renderAt();
    await screen.findByTestId("tracking-row-late");
    fireEvent.click(within(screen.getByTestId("cell-late-asset_name")).getByRole("button", { name: "Copy brief link" }));
    expect((await within(screen.getByTestId("cell-late-asset_name")).findByRole("status")).textContent).toBe("Copied, no upload link");
    expect((screen.getByLabelText("Upload Link for Late Creator") as HTMLInputElement).checked).toBe(false);
  });

  it("shows when the creator opened the row's brief link, and a hand untick clears the sent date (US-017)", async () => {
    api.loadTracking.mockResolvedValue([{ ...LATE, upload_link_sent: true, upload_link_sent_at: "2026-12-10T18:00:00Z", brief_opened_at: "2026-12-11T17:05:00Z" }, GREEN]);
    renderAt();
    expect((await screen.findByTestId("brief-opened-late")).textContent).toMatch(/^Opened /);
    fireEvent.click(screen.getByLabelText("Upload Link for Late Creator"));
    await waitFor(() => expect(api.saveCell).toHaveBeenCalledWith("late", "upload_link_sent", false, { upload_link_sent_at: null }));
  });

  it("adds a row for the picked client and month, and asks for a client first", async () => {
    renderAt("?month=2026-11");
    await screen.findByTestId("tracking-row-late");
    expect(api.loadTracking).toHaveBeenCalledWith("2026-11", "brandA");
    expect(screen.getByTestId("tracking-month").textContent).toBe("November 2026");
    fireEvent.click(screen.getByText("Add row"));
    await waitFor(() => expect(api.addRow).toHaveBeenCalledWith("2026-11", "brandA"));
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
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("sends a tracking number in an unknown format to the free universal lookup, in a new tab (US-022 decision)", async () => {
    api.loadTracking.mockResolvedValue([row("odd", { creator_name: "Odd Creator", product_tracking: "ZZ99887766554433", prop_tracking: "regional ZZ11223344556677" })]);
    renderAt();
    await screen.findByTestId("tracking-row-odd");
    for (const [field, n] of [["product_tracking", "ZZ99887766554433"], ["prop_tracking", "ZZ11223344556677"]]) {
      const link = within(screen.getByTestId(`track-odd-${field}`)).getByRole("link");
      expect(link.getAttribute("href")).toBe(`https://t.17track.net/en#nums=${n}`);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("shows an empty month plainly", async () => {
    api.loadTracking.mockResolvedValue([]);
    renderAt("?month=2026-04");
    expect(await screen.findByText("No creator rows in April 2026 for Brand A.")).toBeTruthy();
  });
});

describe("payee name (US-049)", () => {
  it("prefers the LLC, falls back to the legal name, then to the creator name", () => {
    expect(payeeName({ legal_name: "Avery J Stone", llc_name: "Stone Media LLC" }, "Avery")).toBe("Stone Media LLC");
    expect(payeeName({ legal_name: "Avery J Stone", llc_name: null }, "Avery")).toBe("Avery J Stone");
    expect(payeeName({ legal_name: "Avery J Stone", llc_name: "   " }, "Avery")).toBe("Avery J Stone");
    expect(payeeName({ legal_name: null, llc_name: null }, "Avery")).toBe("Avery");
    expect(payeeName(null, "Avery")).toBe("Avery");
    expect(payeeName(undefined, null)).toBeNull();
  });

  it("fills the payee on a loaded row", () => {
    expect(withPayee(row("p1", { creator_name: "Avery", dashboard_creators: { legal_name: "Avery J Stone", llc_name: null } })).payee_name).toBe("Avery J Stone");
    expect(withPayee(row("p2", { creator_name: "Blake" })).payee_name).toBe("Blake");
  });

  it("is a read-only column after the creator email", () => {
    const i = COLUMNS.findIndex((c) => c.field === "payee_name");
    expect(COLUMNS[i].kind).toBe("readonly");
    expect(COLUMNS[i - 1].field).toBe("creator_email");
  });
});
