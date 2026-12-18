/**
 * Production > Prop purchases (US-051): a purchase is logged once (cost, vendor, date, receipt),
 * the register reads from it, and staff tick "matched to Mercury" by hand.
 * The row rules and the receipts bucket are in supabase/tests/prop_purchases_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  loadPurchases: vi.fn(),
  savePurchase: vi.fn(),
  setMatched: vi.fn(),
  deletePurchase: vi.fn(),
  uploadReceipt: vi.fn(),
  receiptUrl: vi.fn(),
  removeReceipt: vi.fn(),
}));
const loadClientOptions = vi.hoisted(() => vi.fn());
vi.mock("@/features/dashboard/propPurchasesApi", () => api);
vi.mock("@/features/dashboard/inventoryApi", () => ({ loadClientOptions: () => loadClientOptions() }));

import { answerConfirm } from "@/test/productionConfirm";
import PropPurchasesPage from "@/features/dashboard/PropPurchasesPage";
import {
  filterPurchases,
  formatMoney,
  parseCost,
  purchaseFormToValues,
  purchaseTotals,
  receiptPath,
  receiptProblem,
  type PropPurchase,
} from "@/features/dashboard/propPurchasesModel";

const purchase = (id: string, extra: Partial<PropPurchase> = {}): PropPurchase => ({
  id, item: `Item ${id}`, cost: 10, vendor: "Target", purchased_on: "2026-12-10", client_slug: null, prop_id: null, receipt_path: null,
  mercury_matched: false, mercury_matched_at: null, notes: null, created_at: "2026-12-10T12:00:00Z", ...extra,
});
const ROWS = [
  purchase("p1", { item: "Ceramic mug", cost: 12.5, vendor: "Target", client_slug: "glow", receipt_path: "2026/r1.pdf" }),
  purchase("p2", { item: "Linen throw", cost: 40, vendor: "Amazon", purchased_on: "2026-11-20", mercury_matched: true, mercury_matched_at: "2026-11-25T00:00:00Z" }),
];

describe("prop purchases model", () => {
  it("parses a dollar amount to the cent and refuses anything else", () => {
    expect(parseCost("12.5")).toBe(12.5);
    expect(parseCost("$1,200.00")).toBe(1200);
    expect(parseCost(" 0 ")).toBe(0);
    expect(() => parseCost("")).toThrow("Enter the cost.");
    expect(() => parseCost("-3")).toThrow("dollar amount");
    expect(() => parseCost("12.345")).toThrow("dollar amount");
    expect(() => parseCost("abc")).toThrow("dollar amount");
  });

  it("turns the form into a row, trimming and blanking empty optional fields", () => {
    const r = purchaseFormToValues({ item: "  Mug ", cost: "12.50", vendor: " ", purchased_on: "2026-12-10", client_slug: "", notes: "" });
    expect(r).toEqual({ values: { item: "Mug", cost: 12.5, vendor: null, purchased_on: "2026-12-10", client_slug: null, notes: null } });
    expect("error" in purchaseFormToValues({ item: "", cost: "1", vendor: "", purchased_on: "2026-12-10", client_slug: "", notes: "" })).toBe(true);
    expect("error" in purchaseFormToValues({ item: "Mug", cost: "1", vendor: "", purchased_on: "", client_slug: "", notes: "" })).toBe(true);
  });

  it("filters by month and Mercury match, newest first, and totals in cents", () => {
    expect(filterPurchases(ROWS, { month: "", match: "all" }).map((r) => r.id)).toEqual(["p1", "p2"]);
    expect(filterPurchases(ROWS, { month: "2026-11", match: "all" }).map((r) => r.id)).toEqual(["p2"]);
    expect(filterPurchases(ROWS, { month: "", match: "unmatched" }).map((r) => r.id)).toEqual(["p1"]);
    expect(filterPurchases(ROWS, { month: "", match: "matched" }).map((r) => r.id)).toEqual(["p2"]);
    expect(purchaseTotals(ROWS)).toEqual({ count: 2, total: 52.5, unmatched: 1, unmatchedTotal: 12.5 });
    expect(purchaseTotals([purchase("a", { cost: 0.1 }), purchase("b", { cost: 0.2 })]).total).toBe(0.3);
    expect(formatMoney(1234.5)).toBe("$1,234.50");
  });

  it("accepts photos and PDFs under 10 MB for a receipt", () => {
    expect(receiptProblem({ type: "application/pdf", size: 1000 })).toBeNull();
    expect(receiptProblem({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(receiptProblem({ type: "text/html", size: 10 })).toMatch(/photo/);
    expect(receiptProblem({ type: "image/png", size: 11 * 1024 * 1024 })).toMatch(/10 MB/);
    expect(receiptPath("2026-12-10", "abc", "application/pdf")).toBe("2026/abc.pdf");
  });
});

describe("Prop purchases page", () => {
  beforeEach(() => {
    for (const f of [...Object.values(api), loadClientOptions]) f.mockReset();
    api.loadPurchases.mockResolvedValue(ROWS);
    api.savePurchase.mockImplementation((_id, v) => Promise.resolve(purchase("new", v)));
    api.setMatched.mockResolvedValue(undefined);
    api.deletePurchase.mockResolvedValue(undefined);
    api.uploadReceipt.mockResolvedValue("2026/new.pdf");
    api.receiptUrl.mockResolvedValue("https://signed.example/r1.pdf");
    api.removeReceipt.mockResolvedValue(undefined);
    loadClientOptions.mockResolvedValue([{ slug: "glow", name: "Glow Co", active: true }]);
  });
  const renderPage = () => render(<MemoryRouter><PropPurchasesPage /></MemoryRouter>);

  it("lists the register with cost, vendor, client, receipt and the Mercury flag, with totals", async () => {
    renderPage();
    const row = await screen.findByTestId("purchase-row-p1");
    expect(row).toHaveTextContent("Ceramic mug");
    expect(row).toHaveTextContent("Target");
    expect(row).toHaveTextContent("Glow Co");
    expect(row).toHaveTextContent("$12.50");
    expect(within(row).getByRole("button", { name: "Receipt" })).toBeTruthy();
    expect((within(row).getByLabelText("Ceramic mug matched to Mercury") as HTMLInputElement).checked).toBe(false);
    expect((within(screen.getByTestId("purchase-row-p2")).getByLabelText("Linen throw matched to Mercury") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("purchase-totals")).toHaveTextContent("2 purchases · $52.50 · 1 not yet matched to Mercury ($12.50)");
  });

  it("logs a purchase once, with its receipt, and shows it in the register", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Log a purchase" }));
    fireEvent.change(screen.getByLabelText("What was bought"), { target: { value: "Plant pot" } });
    fireEvent.change(screen.getByLabelText("Cost"), { target: { value: "23.99" } });
    fireEvent.change(screen.getByLabelText("Vendor"), { target: { value: "IKEA" } });
    fireEvent.change(screen.getByLabelText("Purchase date"), { target: { value: "2026-12-15" } });
    const file = new File(["%PDF"], "receipt.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Receipt"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.savePurchase).toHaveBeenCalledTimes(1));
    expect(api.uploadReceipt).toHaveBeenCalledTimes(1);
    const [id, values, path] = api.savePurchase.mock.calls[0];
    expect(id).toBeNull();
    expect(values).toEqual({ item: "Plant pot", cost: 23.99, vendor: "IKEA", purchased_on: "2026-12-15", client_slug: null, notes: null });
    expect(path).toBe("2026/new.pdf");
    expect(await screen.findByRole("status")).toHaveTextContent("Logged Plant pot ($23.99).");
  });

  it("refuses a bad cost and a wrong receipt type without writing", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Log a purchase" }));
    fireEvent.change(screen.getByLabelText("What was bought"), { target: { value: "Plant pot" } });
    fireEvent.change(screen.getByLabelText("Cost"), { target: { value: "lots" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("dollar amount");
    fireEvent.change(screen.getByLabelText("Cost"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Receipt"), { target: { files: [new File(["x"], "r.html", { type: "text/html" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("photo");
    expect(api.savePurchase).not.toHaveBeenCalled();
    expect(api.uploadReceipt).not.toHaveBeenCalled();
  });

  it("removes the uploaded receipt when the save fails", async () => {
    api.savePurchase.mockRejectedValue(new Error("nope"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Log a purchase" }));
    fireEvent.change(screen.getByLabelText("What was bought"), { target: { value: "Plant pot" } });
    fireEvent.change(screen.getByLabelText("Cost"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Receipt"), { target: { files: [new File(["%PDF"], "r.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("nope");
    expect(api.removeReceipt).toHaveBeenCalledWith("2026/new.pdf");
  });

  it("edits a purchase in place, keeping its receipt when no new one is picked", async () => {
    renderPage();
    const row = await screen.findByTestId("purchase-row-p1");
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("Cost") as HTMLInputElement).value).toBe("12.50");
    fireEvent.change(screen.getByLabelText("Cost"), { target: { value: "13" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.savePurchase).toHaveBeenCalledTimes(1));
    const [id, values, path] = api.savePurchase.mock.calls[0];
    expect(id).toBe("p1");
    expect(values.cost).toBe(13);
    expect(path).toBeUndefined();
    expect(api.uploadReceipt).not.toHaveBeenCalled();
  });

  it("sets the matched-to-Mercury flag by hand", async () => {
    renderPage();
    const row = await screen.findByTestId("purchase-row-p1");
    fireEvent.click(within(row).getByLabelText("Ceramic mug matched to Mercury"));
    await waitFor(() => expect(api.setMatched).toHaveBeenCalledWith("p1", true));
    expect(await screen.findByRole("status")).toHaveTextContent("Ceramic mug matched to Mercury.");
  });

  it("filters to purchases not yet matched to Mercury", async () => {
    renderPage();
    await screen.findByTestId("purchase-row-p1");
    fireEvent.change(screen.getByLabelText("Mercury filter"), { target: { value: "unmatched" } });
    expect(screen.queryByTestId("purchase-row-p2")).toBeNull();
    expect(screen.getByTestId("purchase-row-p1")).toBeTruthy();
  });

  it("opens a receipt through a signed link", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    renderPage();
    const row = await screen.findByTestId("purchase-row-p1");
    fireEvent.click(within(row).getByRole("button", { name: "Receipt" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://signed.example/r1.pdf", "_blank", "noopener,noreferrer"));
    expect(api.receiptUrl).toHaveBeenCalledWith("2026/r1.pdf");
    open.mockRestore();
  });

  it("deletes a purchase and its receipt after a confirm", async () => {
    renderPage();
    const row = await screen.findByTestId("purchase-row-p1");
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
    await answerConfirm("Delete");
    await waitFor(() => expect(api.deletePurchase).toHaveBeenCalledWith("p1"));
    expect(api.removeReceipt).toHaveBeenCalledWith("2026/r1.pdf");
  });

  it("says so when there are no purchases and when a read fails", async () => {
    api.loadPurchases.mockResolvedValueOnce([]);
    const { unmount } = renderPage();
    expect(await screen.findByText("No prop purchases logged yet.")).toBeTruthy();
    unmount();
    api.loadPurchases.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    expect(await screen.findByText("boom")).toBeTruthy();
  });
});
