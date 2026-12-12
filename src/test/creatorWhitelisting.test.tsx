/**
 * Creators > Tracking > Whitelisting (US-003): Ellie's "Whitelisted Creators" tab as a Verdanote table.
 *
 * - A Whitelisting view next to Production in Creators > Tracking, filtered by the top client picker.
 * - Rows whose whitelist ends within 14 days (or has ended) are highlighted.
 * - Rows whose follow-up date is today or past sit at the top.
 * - Every cell saves on change; payment terms show as typed.
 * Row rules (staff only) are in supabase/tests/creator_whitelisting_test.sql; the import is tested
 * in scripts/import-creator-tracking.test.mjs.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const wl = vi.hoisted(() => ({ loadWhitelisting: vi.fn(), saveWhitelistCell: vi.fn(), addWhitelistRow: vi.fn(), deleteWhitelistRow: vi.fn() }));
const tracking = vi.hoisted(() => ({ loadTracking: vi.fn(), saveCell: vi.fn(), addRow: vi.fn(), deleteRow: vi.fn(), loadClientAssets: vi.fn() }));
const selected = vi.hoisted(() => ({ slug: "brandB" }));
const loadBrandsAndTeam = vi.fn();
vi.mock("@/features/dashboard/creatorWhitelistingApi", () => wl);
vi.mock("@/features/dashboard/creatorTrackingApi", () => tracking);
vi.mock("@/features/dashboard/inventoryApi", () => ({ loadClientProducts: () => Promise.resolve([]) }));
vi.mock("@/features/dashboard/api", () => ({ loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/contexts/ClientSelectionContext", () => ({ useSelectedClientSlug: () => selected.slug }));
vi.mock("@/features/home/OpenAssetPanel", () => ({ OpenAssetPanel: () => null }));
// The Tracking tab's asset status chips (US-023) read through React Query; not under test here.
vi.mock("@/hooks/useTaskStatuses", () => ({ useAssetStatuses: () => ({ data: undefined }) }));

import { answerConfirm } from "@/test/productionConfirm";
import CreatorTrackingPage from "@/features/dashboard/CreatorTrackingPage";
import { WHITELIST_TABLE, endingState, followUpDue, sortWhitelist, type WhitelistRow } from "@/features/dashboard/creatorWhitelistingModel";
import { isoDay } from "@/features/dashboard/creatorTrackingModel";

const dayOffset = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return isoDay(d); };
const TODAY = isoDay(new Date());

const row = (id: string, extra: Partial<WhitelistRow> = {}): WhitelistRow => ({
  id, client_slug: "brandB", creator_id: null, creator_name: `Creator ${id}`, creator_email: null, contract_link: null, content_link: null,
  ad_code: null, whitelist_start: null, whitelist_end: null, follow_up_on: null, contract_start: null, contract_stage: null, gusto_status: null,
  payment_terms: "$150/month", payment: null, renewal_notes: null, created_at: "2026-12-01T00:00:00Z", ...extra,
});

describe("whitelisting model", () => {
  it("has Ellie's columns in her order, with renewal notes last", () => {
    expect(WHITELIST_TABLE.map((c) => c.label)).toEqual([
      "Brand", "Creator", "Creator email", "Contract Link", "Link to Content", "Ad Code", "Date of whitelist", "Contract Start", "Contract Stage",
      "Gusto Status", "Payment Terms", "Whitelist end", "Follow up on", "payment", "Renewal notes",
    ]);
  });

  it("flags whitelists ending within 14 days, and ended ones", () => {
    expect(endingState(row("a", { whitelist_end: dayOffset(7) }), TODAY)).toBe("soon");
    expect(endingState(row("a", { whitelist_end: dayOffset(14) }), TODAY)).toBe("soon");
    expect(endingState(row("a", { whitelist_end: TODAY }), TODAY)).toBe("soon");
    expect(endingState(row("a", { whitelist_end: dayOffset(-1) }), TODAY)).toBe("ended");
    expect(endingState(row("a", { whitelist_end: dayOffset(15) }), TODAY)).toBeNull();
    expect(endingState(row("a"), TODAY)).toBeNull();
  });

  it("puts follow-ups due today or earlier first, oldest first, then by end date", () => {
    expect(followUpDue(row("a", { follow_up_on: TODAY }), TODAY)).toBe(true);
    expect(followUpDue(row("a", { follow_up_on: dayOffset(1) }), TODAY)).toBe(false);
    const rows = [
      row("later", { whitelist_end: dayOffset(30), follow_up_on: dayOffset(20) }),
      row("noend"),
      row("today", { follow_up_on: TODAY, whitelist_end: dayOffset(40) }),
      row("soon", { whitelist_end: dayOffset(5), follow_up_on: dayOffset(3) }),
      row("overdue", { follow_up_on: dayOffset(-2), whitelist_end: dayOffset(60) }),
    ];
    expect(sortWhitelist(rows, TODAY).map((r) => r.id)).toEqual(["overdue", "today", "soon", "later", "noend"]);
  });
});

describe("Whitelisting view", () => {
  const ENDING = row("ending", { creator_name: "Ending Creator", whitelist_end: dayOffset(7), follow_up_on: dayOffset(5), ad_code: "adcode-1", contract_link: "https://drive.example.test/c1" });
  const FOLLOW = row("follow", { creator_name: "Follow Creator", whitelist_end: dayOffset(40), follow_up_on: dayOffset(-1) });
  const LATER = row("later", { creator_name: "Later Creator", whitelist_end: dayOffset(60) });

  beforeEach(() => {
    selected.slug = "brandB";
    for (const f of [...Object.values(wl), ...Object.values(tracking), loadBrandsAndTeam]) f.mockReset();
    wl.loadWhitelisting.mockResolvedValue([LATER, ENDING, FOLLOW]);
    wl.saveWhitelistCell.mockResolvedValue(undefined);
    wl.addWhitelistRow.mockResolvedValue(undefined);
    wl.deleteWhitelistRow.mockResolvedValue(undefined);
    tracking.loadTracking.mockResolvedValue([]);
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "brandB", name: "BrandB", active: true }], users: [] });
  });

  const renderAt = (q = "?view=whitelisting") => render(<MemoryRouter initialEntries={[`/x${q}`]}><Routes><Route path="/x" element={<CreatorTrackingPage />} /></Routes></MemoryRouter>);

  it("keeps the selected client's contracts when a prior client loads late", async () => {
    let finishBrandB!: (rows: WhitelistRow[]) => void;
    const brandB = new Promise<WhitelistRow[]>((resolve) => { finishBrandB = resolve; });
    wl.loadWhitelisting.mockReturnValueOnce(brandB).mockResolvedValueOnce([{ ...LATER, client_slug: "brandA" }]);
    const page = () => <MemoryRouter initialEntries={["/x?view=whitelisting"]}><CreatorTrackingPage /></MemoryRouter>;
    const { rerender } = render(page());
    expect(wl.loadWhitelisting).toHaveBeenCalledWith("brandB");
    selected.slug = "brandA";
    rerender(page());
    await screen.findByTestId("whitelist-row-later");
    expect(wl.loadWhitelisting).toHaveBeenCalledWith("brandA");
    await act(async () => { finishBrandB([ENDING]); await brandB; });
    expect(screen.queryByTestId("whitelist-row-ending")).toBeNull();
    expect(screen.getByTestId("wl-cell-later-client_slug")).toHaveTextContent("brandA");
  });

  it("opens from the Production view's Whitelisting tab", async () => {
    renderAt("");
    await screen.findByTestId("creator-tracking-page");
    fireEvent.click(screen.getByRole("tab", { name: "Whitelisting" }));
    await screen.findByTestId("whitelist-row-ending");
    expect(wl.loadWhitelisting).toHaveBeenCalledWith("brandB");
    expect(screen.getByRole("tab", { name: "Whitelisting" }).getAttribute("aria-selected")).toBe("true");
  });

  it("highlights a row ending in 7 days and puts the overdue follow-up at the top", async () => {
    renderAt();
    const ending = await screen.findByTestId("whitelist-row-ending");
    expect(ending.getAttribute("data-ending")).toBe("soon");
    expect(ending.className).toMatch(/bg-amber/);
    expect(screen.getByTestId("whitelist-row-later").getAttribute("data-ending")).toBeNull();
    const order = screen.getAllByTestId(/^whitelist-row-/).map((el) => el.getAttribute("data-testid"));
    expect(order).toEqual(["whitelist-row-follow", "whitelist-row-ending", "whitelist-row-later"]);
    expect(screen.getByTestId("whitelist-row-follow").getAttribute("data-followup")).toBe("due");
    expect(screen.getByText("1 to follow up on today or earlier.")).toBeTruthy();
    expect(within(screen.getByTestId("wl-cell-ending-client_slug")).getByText("BrandB")).toBeTruthy();
    expect((screen.getByLabelText("Payment Terms for Ending Creator") as HTMLInputElement).value).toBe("$150/month");
    expect(within(screen.getByTestId("wl-cell-ending-contract_link")).getByText("open").getAttribute("href")).toBe("https://drive.example.test/c1");
  });

  it("saves each cell inline", async () => {
    renderAt();
    await screen.findByTestId("whitelist-row-ending");
    fireEvent.change(screen.getByLabelText("payment for Ending Creator"), { target: { value: "Paid" } });
    await waitFor(() => expect(wl.saveWhitelistCell).toHaveBeenCalledWith("ending", "payment", "Paid"));
    fireEvent.change(screen.getByLabelText("Follow up on for Later Creator"), { target: { value: TODAY } });
    await waitFor(() => expect(wl.saveWhitelistCell).toHaveBeenCalledWith("later", "follow_up_on", TODAY));
    const notes = screen.getByLabelText("Renewal notes for Ending Creator");
    fireEvent.change(notes, { target: { value: " Renewal confirmed " } });
    fireEvent.blur(notes);
    await waitFor(() => expect(wl.saveWhitelistCell).toHaveBeenCalledWith("ending", "renewal_notes", "Renewal confirmed"));
    fireEvent.change(screen.getByLabelText("Whitelist end for Later Creator"), { target: { value: "" } });
    await waitFor(() => expect(wl.saveWhitelistCell).toHaveBeenCalledWith("later", "whitelist_end", null));
  });

  it("shows an error and reloads when a save fails", async () => {
    wl.saveWhitelistCell.mockRejectedValue(new Error("The change was not saved: the row is gone or you no longer have access."));
    renderAt();
    await screen.findByTestId("whitelist-row-ending");
    fireEvent.change(screen.getByLabelText("Gusto Status for Ending Creator"), { target: { value: "In Gusto" } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/not saved/);
    await waitFor(() => expect(wl.loadWhitelisting).toHaveBeenCalledTimes(2));
  });

  it("adds a row for the picked client, needs a client to add, and deletes after a confirm", async () => {
    renderAt();
    await screen.findByTestId("whitelist-row-ending");
    fireEvent.click(screen.getByText("Add whitelisting row"));
    await waitFor(() => expect(wl.addWhitelistRow).toHaveBeenCalledWith("brandB"));
    fireEvent.click(screen.getByLabelText("Delete the whitelisting row for Later Creator"));
    await answerConfirm("Delete");
    await waitFor(() => expect(wl.deleteWhitelistRow).toHaveBeenCalledWith("later"));
  });

  it("loads every client without a picked client, and says how to add", async () => {
    selected.slug = "";
    renderAt();
    await screen.findByTestId("whitelist-row-ending");
    expect(wl.loadWhitelisting).toHaveBeenCalledWith("");
    expect((screen.getByText("Add whitelisting row").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an empty table plainly", async () => {
    wl.loadWhitelisting.mockResolvedValue([]);
    renderAt();
    expect(await screen.findByText("No whitelisted creators for BrandB.")).toBeTruthy();
  });
});
