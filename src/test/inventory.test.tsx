/**
 * Studio inventory (US-026): Production > Bins and Production > Products.
 *
 * - Model: bin codes, sorting, a bin's contents (here and gone), checked today, search by name,
 *   client or bin, product rows and filters, quantity parsing, photo size.
 * - Bins list: search finds an item and its bin; add a bin; a bin card opens its page.
 * - Bin page (the phone flow): add a prop and a client product with quantity, condition and a
 *   photo; tick Here; mark Gone and undo; change quantity; move an item in from another bin.
 * - Labels: one per bin with its label and a QR that opens the bin page.
 * - Products: filtering by Bearaby lists every Bearaby product at the studio with its bin.
 * Row rules and functions are in supabase/tests/product_inventory_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prop } from "@/features/dashboard/propsModel";
import type { ClientOption, ClientProduct, ProductItem, StorageBin } from "@/features/dashboard/inventoryModel";

const { FakeDashboardError } = vi.hoisted(() => ({
  FakeDashboardError: class extends Error {
    code?: string;
    constructor(e: { code?: string; message: string }) {
      super(e.message);
      this.code = e.code;
    }
  },
}));
const api = {
  loadInventory: vi.fn(),
  saveBin: vi.fn(),
  saveClientProduct: vi.fn(),
  saveProductItem: vi.fn(),
  deleteProductItem: vi.fn(),
  setPropInventory: vi.fn(),
  moveItem: vi.fn(),
  markItem: vi.fn(),
  uploadPhoto: vi.fn(),
  signedPhotoUrls: vi.fn(),
  createProp: vi.fn(),
};
vi.mock("@/features/dashboard/api", () => ({ DashboardError: FakeDashboardError }));
vi.mock("@/features/dashboard/inventoryApi", () => ({
  loadInventory: () => api.loadInventory(),
  saveBin: (...a: unknown[]) => api.saveBin(...a),
  saveClientProduct: (...a: unknown[]) => api.saveClientProduct(...a),
  saveProductItem: (...a: unknown[]) => api.saveProductItem(...a),
  deleteProductItem: (...a: unknown[]) => api.deleteProductItem(...a),
  setPropInventory: (...a: unknown[]) => api.setPropInventory(...a),
  moveItem: (...a: unknown[]) => api.moveItem(...a),
  markItem: (...a: unknown[]) => api.markItem(...a),
  uploadPhoto: (...a: unknown[]) => api.uploadPhoto(...a),
  signedPhotoUrls: (...a: unknown[]) => api.signedPhotoUrls(...a),
}));
vi.mock("@/features/dashboard/propsApi", () => ({ createProp: (...a: unknown[]) => api.createProp(...a) }));

import BinsPage from "@/features/dashboard/BinsPage";
import ProductInventoryPage from "@/features/dashboard/ProductInventoryPage";
import { answerConfirm } from "@/test/productionConfirm";
import {
  DEFAULT_PRODUCT_FILTERS,
  allEntries,
  binSummaries,
  binUrl,
  checkedToday,
  entriesInBin,
  filterProductRows,
  findBin,
  fitSize,
  normalizeBinCode,
  parseQuantity,
  photoPath,
  productRows,
  searchEntries,
  sortBins,
} from "@/features/dashboard/inventoryModel";

const bin = (id: string, code: string, extra: Partial<StorageBin> = {}): StorageBin => ({ id, code, kind: "bin", area: null, notes: null, active: true, ...extra });
const B2 = bin("b2", "B2", { area: "Back room" });
const B10 = bin("b10", "B10");
const SHELF = bin("s1", "SHELF-A", { kind: "shelf" });
const BINS = [B10, SHELF, B2];

const CLIENTS: ClientOption[] = [
  { slug: "bearaby", name: "Bearaby", active: true },
  { slug: "royo", name: "Royo", active: true },
];
const PRODUCTS: ClientProduct[] = [
  { id: "cp1", client_slug: "bearaby", name: "Velvet blanket", active: true },
  { id: "cp2", client_slug: "bearaby", name: "Cotton napper", active: true },
  { id: "cp3", client_slug: "royo", name: "Briefs pack", active: true },
];
const item = (id: string, productId: string, extra: Partial<ProductItem> = {}): ProductItem => ({
  id, client_product_id: productId, bin_id: null, quantity: 1, condition: null, received_on: "2026-12-01", notes: null, photo_path: null,
  outcome: null, checked_at: null, updated_at: "2026-12-01T00:00:00Z", ...extra,
});
const VELVET = item("i1", "cp1", { bin_id: "b2", quantity: 2 });
const NAPPER = item("i2", "cp2", { bin_id: "b10" });
const NAPPER_GONE = item("i4", "cp2", { bin_id: "b10", outcome: "Returned" });
const BRIEFS = item("i3", "cp3", { bin_id: "b2" });
const ITEMS = [VELVET, NAPPER, NAPPER_GONE, BRIEFS];

const prop = (id: string, name: string, extra: Partial<Prop> = {}): Prop => ({
  id, name, store: null, price: null, return_status: null, client: null, at_studio: true, client_supplied: false, bin_number: null, notes: null,
  updated_at: "2026-11-01T00:00:00Z", bin_id: null, quantity: 1, condition: null, photo_path: null, checked_at: null, ...extra,
});
const NOW = new Date();
const LAMP = prop("p1", "Brass lamp", { bin_id: "b2", bin_number: "B2", photo_path: "prop/p1/a.jpg", checked_at: NOW.toISOString() });
const RUG = prop("p2", "Round rug", { bin_id: "b2", bin_number: "B2", return_status: "Returned", at_studio: false });
const VASE = prop("p3", "Glass vase");
const PROPS = [LAMP, RUG, VASE];

const DATA = { bins: BINS, products: PRODUCTS, items: ITEMS, props: PROPS, clients: CLIENTS };

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/production/bins" element={<><BinsPage /><Where /></>} />
        <Route path="/production/products" element={<><ProductInventoryPage /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("inventory model", () => {
  it("normalizes bin codes, sorts them as labels and builds the QR address", () => {
    expect(normalizeBinCode(" b12 ")).toBe("B12");
    expect(sortBins(BINS).map((b) => b.code)).toEqual(["B2", "B10", "SHELF-A"]);
    expect(findBin(BINS, "shelf-a")?.id).toBe("s1");
    expect(binUrl("https://www.verdanote.com/", " b2 ")).toBe("https://www.verdanote.com/production/bins?bin=B2");
  });

  it("splits a bin into what is here and what has gone, props and products together", () => {
    const entries = allEntries(PROPS, ITEMS, PRODUCTS, CLIENTS);
    const b2 = entriesInBin(entries, "b2");
    expect(b2.here.map((e) => e.name)).toEqual(["Brass lamp", "Briefs pack", "Velvet blanket"]);
    expect(b2.gone.map((e) => e.name)).toEqual(["Round rug"]);
    expect(entriesInBin(entries, null).here.map((e) => e.name)).toEqual(["Glass vase"]);
    const velvet = b2.here.find((e) => e.name === "Velvet blanket");
    expect(velvet).toMatchObject({ kind: "product", client: "Bearaby", quantity: 2, client_supplied: true });
  });

  it("counts what was checked today per bin", () => {
    expect(checkedToday({ checked_at: NOW.toISOString() }, NOW)).toBe(true);
    expect(checkedToday({ checked_at: "2020-01-01T12:00:00Z" }, NOW)).toBe(false);
    expect(checkedToday({ checked_at: null }, NOW)).toBe(false);
    const entries = allEntries(PROPS, ITEMS, PRODUCTS, CLIENTS);
    const b2 = binSummaries(BINS, entries, NOW).find((s) => s.bin.code === "B2");
    expect(b2).toMatchObject({ here: 3, checked: 1 });
  });

  it("searches items still at the studio by name, client or bin label", () => {
    const entries = allEntries(PROPS, ITEMS, PRODUCTS, CLIENTS);
    expect(searchEntries(entries, BINS, "bearaby").map((e) => e.name)).toEqual(["Cotton napper", "Velvet blanket"]);
    expect(searchEntries(entries, BINS, "b10").map((e) => e.name)).toEqual(["Cotton napper"]);
    expect(searchEntries(entries, BINS, "rug")).toEqual([]);
    expect(searchEntries(entries, BINS, "no bin").map((e) => e.name)).toEqual(["Glass vase"]);
    expect(searchEntries(entries, BINS, "  ")).toEqual([]);
  });

  it("builds product rows and filters them by client, bin and gone", () => {
    const rows = productRows(ITEMS, PRODUCTS, CLIENTS, BINS);
    expect(filterProductRows(rows, DEFAULT_PRODUCT_FILTERS).map((r) => r.id)).toEqual(["i2", "i1", "i3"]);
    expect(filterProductRows(rows, { ...DEFAULT_PRODUCT_FILTERS, client: "bearaby" }).map((r) => [r.product_name, r.bin_code])).toEqual([["Cotton napper", "B10"], ["Velvet blanket", "B2"]]);
    expect(filterProductRows(rows, { ...DEFAULT_PRODUCT_FILTERS, client: "bearaby", showGone: true }).map((r) => r.id)).toEqual(["i2", "i4", "i1"]);
    expect(filterProductRows(rows, { ...DEFAULT_PRODUCT_FILTERS, bin: "b2" }).map((r) => r.id)).toEqual(["i1", "i3"]);
    expect(filterProductRows(rows, { ...DEFAULT_PRODUCT_FILTERS, search: "velvet" }).map((r) => r.id)).toEqual(["i1"]);
  });

  it("parses a quantity and sizes photos", () => {
    expect(parseQuantity("")).toBe(1);
    expect(parseQuantity(" 4 ")).toBe(4);
    expect(parseQuantity("0")).toBe(0);
    expect(() => parseQuantity("1.5")).toThrow(/whole number/);
    expect(() => parseQuantity("-1")).toThrow(/whole number/);
    expect(fitSize(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(photoPath("prop", "p1", "u")).toBe("prop/p1/u.jpg");
  });
});

describe("Bins page", () => {
  beforeEach(() => {
    for (const f of Object.values(api)) f.mockReset();
    api.loadInventory.mockResolvedValue(DATA);
    api.signedPhotoUrls.mockResolvedValue({ "prop/p1/a.jpg": "https://signed.example/a.jpg" });
    for (const f of [api.setPropInventory, api.moveItem, api.markItem, api.deleteProductItem]) f.mockResolvedValue(undefined);
    api.createProp.mockResolvedValue("new-prop");
    api.uploadPhoto.mockResolvedValue("prop/new-prop/x.jpg");
    api.saveBin.mockImplementation((_id: unknown, a: { code: string; kind: string }) => Promise.resolve({ id: "nb", code: a.code.toUpperCase(), kind: a.kind }));
    api.saveClientProduct.mockResolvedValue({ id: "cp1", client_slug: "bearaby", name: "Velvet blanket", active: true });
    api.saveProductItem.mockResolvedValue({ ...item("new-item", "cp1"), received_on: "2026-12-12" });
  });

  it("lists bins in label order with counts, and finds an item's bin", async () => {
    renderAt("/production/bins");
    const b2 = await screen.findByTestId("bin-card-B2");
    expect(b2.textContent).toContain("3 items · 1 checked today");
    expect(within(screen.getByRole("list", { name: "Bins" })).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/production/bins?bin=B2", "/production/bins?bin=B10", "/production/bins?bin=SHELF-A", "/production/bins?bin=none",
    ]);
    fireEvent.change(screen.getByLabelText("Find an item or a bin"), { target: { value: "velvet" } });
    const found = screen.getByRole("region", { name: "Items found" });
    expect(within(found).getByText("Velvet blanket")).toBeTruthy();
    fireEvent.click(within(found).getByText("B2"));
    expect(await screen.findByTestId("bin-title")).toHaveTextContent("Bin B2");
  });

  it("adds a bin", async () => {
    renderAt("/production/bins");
    await screen.findByTestId("bin-card-B2");
    fireEvent.click(screen.getByText("Add bin or shelf"));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "b11" } });
    fireEvent.change(screen.getByLabelText("Where (optional)"), { target: { value: "Loft" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.saveBin).toHaveBeenCalledWith(null, { code: "b11", kind: "bin", area: "Loft", notes: null, active: true }));
    expect((await screen.findByRole("status")).textContent).toBe("Added bin B11.");
  });

  it("shows a bin's items with photos, and hides gone ones until asked", async () => {
    renderAt("/production/bins?bin=b2");
    expect(await screen.findByTestId("bin-title")).toHaveTextContent("Bin B2");
    expect(screen.getByTestId("bin-count")).toHaveTextContent("3 items here · 1 checked today · 1 gone");
    const list = screen.getByRole("list", { name: "In Bin B2" });
    expect(within(list).getAllByRole("listitem").map((li) => li.querySelector(".font-medium")?.textContent)).toEqual(["Brass lamp", "Briefs pack", "Velvet blanket"]);
    await waitFor(() => expect(screen.getByLabelText("Replace photo of Brass lamp").querySelector("img")?.getAttribute("src")).toBe("https://signed.example/a.jpg"));
    expect(screen.queryByText("Round rug")).toBeNull();
    fireEvent.click(screen.getByText("Show gone (1)"));
    expect(screen.getByText("Round rug")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("list", { name: "Gone" })).getByText("Undo"));
    await waitFor(() => expect(api.markItem).toHaveBeenCalledWith("prop", "p2", "here"));
  });

  it("adds a prop to the bin with quantity, condition, client supplied and a photo", async () => {
    renderAt("/production/bins?bin=B2");
    await screen.findByTestId("bin-title");
    fireEvent.change(screen.getByLabelText("What is it"), { target: { value: "Throw pillow" } });
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Condition"), { target: { value: "Good" } });
    fireEvent.click(screen.getByLabelText("Client supplied"));
    const file = new File(["x"], "pillow.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Photo of the item"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Add to B2" }));
    await waitFor(() => expect(api.createProp).toHaveBeenCalledWith(expect.objectContaining({ p_name: "Throw pillow", p_bin_number: "B2", p_at_studio: true, p_client_supplied: true })));
    await waitFor(() => expect(api.setPropInventory).toHaveBeenCalledWith("new-prop", 2, "Good", "prop/new-prop/x.jpg"));
    expect(api.uploadPhoto).toHaveBeenCalledWith("prop", "new-prop", file);
    expect((await screen.findByRole("status")).textContent).toBe("Added Throw pillow (2) to B2.");
    expect((screen.getByLabelText("What is it") as HTMLInputElement).value).toBe("");
  });

  it("adds a client product to the bin, creating it on the client's list", async () => {
    renderAt("/production/bins?bin=B2");
    await screen.findByTestId("bin-title");
    fireEvent.click(screen.getByRole("button", { name: "Client product" }));
    fireEvent.change(screen.getByLabelText("Product"), { target: { value: "Velvet blanket" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to B2" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Pick the client this product belongs to.");
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "bearaby" } });
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to B2" }));
    await waitFor(() => expect(api.saveClientProduct).toHaveBeenCalledWith(null, "bearaby", "Velvet blanket"));
    await waitFor(() => expect(api.saveProductItem).toHaveBeenCalledWith(null, expect.objectContaining({ client_product_id: "cp1", bin_id: "b2", quantity: 3 })));
  });

  it("ticks an item off, marks one gone and changes a quantity", async () => {
    renderAt("/production/bins?bin=B2");
    const velvet = await screen.findByTestId("item-product-i1");
    fireEvent.click(within(velvet).getByRole("button", { name: "Here" }));
    await waitFor(() => expect(api.markItem).toHaveBeenCalledWith("product", "i1", "here"));
    fireEvent.click(within(velvet).getByLabelText("One more Velvet blanket"));
    await waitFor(() => expect(api.saveProductItem).toHaveBeenCalledWith("i1", expect.objectContaining({ quantity: 3, client_product_id: "cp1", bin_id: "b2", received_on: "2026-12-01" })));
    const lamp = screen.getByTestId("item-prop-p1");
    expect(within(lamp).getByRole("button", { name: "Checked" })).toBeTruthy();
    fireEvent.change(within(lamp).getByLabelText("Brass lamp gone"), { target: { value: "Thrown away" } });
    await waitFor(() => expect(api.markItem).toHaveBeenCalledWith("prop", "p1", "Thrown away"));
    expect(within(screen.getByTestId("item-product-i1")).queryByRole("option", { name: "Used up" })).toBeTruthy();
    expect(within(lamp).queryByRole("option", { name: "Used up" })).toBeNull();
  });

  it("moves an item in from elsewhere", async () => {
    renderAt("/production/bins?bin=B2");
    await screen.findByTestId("bin-title");
    fireEvent.change(screen.getByLabelText("Move an item into B2"), { target: { value: "vase" } });
    fireEvent.click(screen.getByRole("button", { name: "Move here" }));
    await waitFor(() => expect(api.moveItem).toHaveBeenCalledWith("prop", "p3", "b2"));
  });

  it("adds a photo to an item already in the bin, even when the picker answers at once", async () => {
    api.uploadPhoto.mockResolvedValue("product/i1/p.jpg");
    renderAt("/production/bins?bin=B2");
    const velvet = await screen.findByTestId("item-product-i1");
    const file = new File(["x"], "velvet.jpg", { type: "image/jpeg" });
    // Click the photo button and pick the file in the same tick, before any re-render.
    fireEvent.click(within(velvet).getByLabelText("Add photo of Velvet blanket"));
    const picker = document.querySelector('input[type="file"][aria-hidden="true"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [file] } });
    await waitFor(() => expect(api.uploadPhoto).toHaveBeenCalledWith("product", "i1", file));
    await waitFor(() => expect(api.saveProductItem).toHaveBeenCalledWith("i1", expect.objectContaining({ photo_path: "product/i1/p.jpg", quantity: 2 })));
  });

  it("shows the No bin card before the first bin exists", async () => {
    api.loadInventory.mockResolvedValue({ ...DATA, bins: [], items: [] });
    renderAt("/production/bins");
    expect(await screen.findByText("No bins yet.")).toBeTruthy();
    expect(screen.getByTestId("bin-card-none").textContent).toContain("1 item to put away");
  });

  it("says when a bin label does not exist", async () => {
    renderAt("/production/bins?bin=Z9");
    expect(await screen.findByText("There is no bin labelled Z9.")).toBeTruthy();
  });

  it("prints labels with the bin name and a QR code for each bin", async () => {
    renderAt("/production/bins?labels=all");
    const labels = await screen.findByTestId("bin-labels");
    expect(within(labels).getAllByText(/^(B2|B10|SHELF-A)$/).map((n) => n.textContent)).toEqual(["B2", "B10", "SHELF-A"]);
    await waitFor(() => expect(screen.getByRole("img", { name: "QR code for B2" }).innerHTML).toContain("<svg"));
  });
});

describe("Products page", () => {
  beforeEach(() => {
    for (const f of Object.values(api)) f.mockReset();
    api.loadInventory.mockResolvedValue(DATA);
    api.markItem.mockResolvedValue(undefined);
    api.deleteProductItem.mockResolvedValue(undefined);
    api.saveClientProduct.mockResolvedValue({ id: "cp9", client_slug: "royo", name: "Socks", active: true });
    api.saveProductItem.mockResolvedValue(item("i9", "cp9"));
  });

  it("filtering by Bearaby shows every Bearaby product at the studio with its bin", async () => {
    renderAt("/production/products");
    await screen.findByTestId("product-row-i1");
    expect(screen.getByTestId("products-count")).toHaveTextContent("3 lines · 4 units");
    fireEvent.change(screen.getByLabelText("Client filter"), { target: { value: "bearaby" } });
    expect(screen.queryByTestId("product-row-i3")).toBeNull();
    expect(screen.queryByTestId("product-row-i4")).toBeNull();
    expect(within(screen.getByTestId("product-row-i1")).getByText("B2").closest("a")?.getAttribute("href")).toBe("/production/bins?bin=B2");
    expect(within(screen.getByTestId("product-row-i2")).getByText("B10")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Show gone"));
    expect(screen.getByTestId("product-row-i4")).toBeTruthy();
  });

  it("adds a stock line, creating the product on the client's list", async () => {
    renderAt("/production/products");
    await screen.findByTestId("product-row-i1");
    fireEvent.click(screen.getByText("Add product"));
    const form = screen.getByRole("form", { name: "Add a product" });
    fireEvent.change(within(form).getByLabelText("Client"), { target: { value: "royo" } });
    fireEvent.change(within(form).getByLabelText("Product"), { target: { value: "Socks" } });
    fireEvent.change(within(form).getByLabelText("Quantity"), { target: { value: "5" } });
    fireEvent.change(within(form).getByLabelText("Bin"), { target: { value: "s1" } });
    fireEvent.click(within(form).getByText("Save"));
    await waitFor(() => expect(api.saveClientProduct).toHaveBeenCalledWith(null, "royo", "Socks"));
    await waitFor(() => expect(api.saveProductItem).toHaveBeenCalledWith(null, expect.objectContaining({ client_product_id: "cp9", quantity: 5, bin_id: "s1" })));
  });

  it("marks a line gone, and deletes only after a confirm", async () => {
    renderAt("/production/products");
    const row = await screen.findByTestId("product-row-i3");
    fireEvent.change(within(row).getByLabelText("Briefs pack gone"), { target: { value: "Used up" } });
    await waitFor(() => expect(api.markItem).toHaveBeenCalledWith("product", "i3", "Used up"));
    fireEvent.click(within(screen.getByTestId("product-row-i3")).getByText("Delete"));
    await answerConfirm("Cancel");
    expect(api.deleteProductItem).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("product-row-i3")).getByText("Delete"));
    await answerConfirm("Delete");
    await waitFor(() => expect(api.deleteProductItem).toHaveBeenCalledWith("i3"));
  });

  it("keeps each client's product list: add, rename, retire", async () => {
    api.saveClientProduct.mockResolvedValue({ id: "cp2", client_slug: "bearaby", name: "Cotton napper", active: false });
    renderAt("/production/products");
    await screen.findByTestId("product-row-i1");
    const lists = screen.getByRole("region", { name: "Client product lists" });
    fireEvent.change(within(lists).getByLabelText("Client"), { target: { value: "bearaby" } });
    expect(within(lists).getByText("Velvet blanket")).toBeTruthy();
    fireEvent.click(within(lists).getAllByText("Retire")[0]);
    await waitFor(() => expect(api.saveClientProduct).toHaveBeenCalledWith("cp2", "bearaby", "Cotton napper", false));
  });
});
