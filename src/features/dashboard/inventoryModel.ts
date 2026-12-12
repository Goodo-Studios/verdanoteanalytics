// Studio inventory (US-026): bins and shelves, the per-client product list, client products held
// at the studio, and the stock-take marks shared with props. Rows come from storage_bins,
// client_products and product_inventory (migration 20261212144702, staff-only row rules) and are
// written through the checked functions save_storage_bin, save_client_product,
// save_product_inventory, delete_product_inventory, set_prop_inventory, move_inventory_item and
// mark_inventory_item. Pure helpers only.
import type { Prop } from "./propsModel";

export const CONDITIONS = ["New", "Good", "Worn", "Damaged"] as const;
export type Condition = (typeof CONDITIONS)[number];

export const PRODUCT_OUTCOMES = ["Returned", "Used up", "Thrown away", "Kept"] as const;
export type ProductOutcome = (typeof PRODUCT_OUTCOMES)[number];
export const PROP_OUTCOMES = ["Returned", "Thrown away", "Kept"] as const;

export const BIN_KINDS = ["bin", "shelf", "other"] as const;
export type BinKind = (typeof BIN_KINDS)[number];
export const BIN_KIND_LABEL: Record<BinKind, string> = { bin: "Bin", shelf: "Shelf", other: "Other spot" };

export interface StorageBin {
  id: string;
  code: string;
  kind: BinKind;
  area: string | null;
  notes: string | null;
  active: boolean;
}

export interface ClientProduct {
  id: string;
  client_slug: string;
  name: string;
  active: boolean;
}

export interface ProductItem {
  id: string;
  client_product_id: string;
  bin_id: string | null;
  quantity: number;
  condition: Condition | null;
  received_on: string | null;
  notes: string | null;
  photo_path: string | null;
  outcome: ProductOutcome | null;
  checked_at: string | null;
  updated_at: string;
}

export interface ClientOption {
  slug: string;
  name: string;
  active: boolean;
}

/** One row on a bin page or in search: a prop or a client product, flattened. */
export interface InventoryEntry {
  kind: "prop" | "product";
  id: string;
  name: string;
  /** Client name (products) or the prop's free-text client. */
  client: string | null;
  bin_id: string | null;
  quantity: number;
  condition: Condition | null;
  client_supplied: boolean;
  photo_path: string | null;
  /** Gone: Returned, Thrown away, Kept or (products) Used up. null while it is still here. */
  outcome: string | null;
  checked_at: string | null;
}

/** What goes on a label and in the address: trimmed, upper case. */
export function normalizeBinCode(code: string): string {
  return code.trim().toUpperCase();
}

/** The page a bin's QR code opens. */
export function binUrl(origin: string, code: string): string {
  return `${origin.replace(/\/$/, "")}/production/bins?bin=${encodeURIComponent(normalizeBinCode(code))}`;
}

/** Bins in label order: B2 before B10. */
export function sortBins(bins: StorageBin[]): StorageBin[] {
  return [...bins].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: "base" }));
}

export function findBin(bins: StorageBin[], code: string): StorageBin | undefined {
  const c = normalizeBinCode(code);
  return bins.find((b) => b.code.toUpperCase() === c);
}

export function propEntry(p: Prop): InventoryEntry {
  return {
    kind: "prop", id: p.id, name: p.name, client: p.client, bin_id: p.bin_id, quantity: p.quantity ?? 1, condition: p.condition ?? null,
    client_supplied: p.client_supplied, photo_path: p.photo_path ?? null, outcome: p.return_status, checked_at: p.checked_at ?? null,
  };
}

export function productEntry(item: ProductItem, products: Map<string, ClientProduct>, clientNames: Map<string, string>): InventoryEntry {
  const product = products.get(item.client_product_id);
  return {
    kind: "product", id: item.id, name: product?.name ?? "Unknown product", client: product ? clientNames.get(product.client_slug) ?? product.client_slug : null,
    bin_id: item.bin_id, quantity: item.quantity, condition: item.condition, client_supplied: true, photo_path: item.photo_path,
    outcome: item.outcome, checked_at: item.checked_at,
  };
}

export function allEntries(props: Prop[], items: ProductItem[], products: ClientProduct[], clients: ClientOption[]): InventoryEntry[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const clientNames = new Map(clients.map((c) => [c.slug, c.name]));
  return [...props.map(propEntry), ...items.map((i) => productEntry(i, productMap, clientNames))];
}

const byName = (a: InventoryEntry, b: InventoryEntry) => a.name.localeCompare(b.name);

/** A bin's contents: what is still here (A to Z) and what has gone. binId null: items with no bin. */
export function entriesInBin(entries: InventoryEntry[], binId: string | null): { here: InventoryEntry[]; gone: InventoryEntry[] } {
  const inBin = entries.filter((e) => e.bin_id === binId);
  return { here: inBin.filter((e) => !e.outcome).sort(byName), gone: inBin.filter((e) => !!e.outcome).sort(byName) };
}

/** Checked today (local time), so a stock-take shows what is left to look at. */
export function checkedToday(e: Pick<InventoryEntry, "checked_at">, now: Date = new Date()): boolean {
  if (!e.checked_at) return false;
  const d = new Date(e.checked_at);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/** Search across every item still at the studio: name, client or bin label. */
export function searchEntries(entries: InventoryEntry[], bins: StorageBin[], query: string): InventoryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const codes = new Map(bins.map((b) => [b.id, b.code]));
  return entries
    .filter((e) => !e.outcome)
    .filter((e) => [e.name, e.client, e.bin_id ? codes.get(e.bin_id) : "no bin"].filter(Boolean).join(" ").toLowerCase().includes(q))
    .sort(byName);
}

export interface BinSummary {
  bin: StorageBin;
  here: number;
  checked: number;
}

export function binSummaries(bins: StorageBin[], entries: InventoryEntry[], now: Date = new Date()): BinSummary[] {
  return sortBins(bins).map((bin) => {
    const here = entries.filter((e) => e.bin_id === bin.id && !e.outcome);
    return { bin, here: here.length, checked: here.filter((e) => checkedToday(e, now)).length };
  });
}

export function filterBins(list: BinSummary[], query: string, showInactive: boolean): BinSummary[] {
  const q = query.trim().toLowerCase();
  return list
    .filter((s) => showInactive || s.bin.active)
    .filter((s) => !q || [s.bin.code, s.bin.area, s.bin.notes].filter(Boolean).join(" ").toLowerCase().includes(q));
}

// ---------------------------------------------------------------- Products tab

export interface ProductRow extends ProductItem {
  product_name: string;
  client_slug: string;
  client_name: string;
  bin_code: string | null;
}

export function productRows(items: ProductItem[], products: ClientProduct[], clients: ClientOption[], bins: StorageBin[]): ProductRow[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const clientNames = new Map(clients.map((c) => [c.slug, c.name]));
  const codes = new Map(bins.map((b) => [b.id, b.code]));
  return items.map((i) => {
    const p = productMap.get(i.client_product_id);
    const slug = p?.client_slug ?? "";
    return { ...i, product_name: p?.name ?? "Unknown product", client_slug: slug, client_name: clientNames.get(slug) ?? slug, bin_code: i.bin_id ? codes.get(i.bin_id) ?? null : null };
  });
}

export interface ProductFilters {
  search: string;
  client: string;
  /** "" any bin, "none" no bin, or a bin id. */
  bin: string;
  showGone: boolean;
}

export const DEFAULT_PRODUCT_FILTERS: ProductFilters = { search: "", client: "", bin: "", showGone: false };

export function filterProductRows(rows: ProductRow[], f: ProductFilters): ProductRow[] {
  const q = f.search.trim().toLowerCase();
  return rows
    .filter((r) => f.showGone || !r.outcome)
    .filter((r) => !f.client || r.client_slug === f.client)
    .filter((r) => !f.bin || (f.bin === "none" ? !r.bin_id : r.bin_id === f.bin))
    .filter((r) => !q || [r.product_name, r.client_name, r.bin_code, r.notes].filter(Boolean).join(" ").toLowerCase().includes(q))
    .sort((a, b) => a.client_name.localeCompare(b.client_name) || a.product_name.localeCompare(b.product_name));
}

export const totalQuantity = (rows: { quantity: number }[]) => rows.reduce((s, r) => s + (r.quantity ?? 0), 0);

/** A client's products for a picker: active ones, A to Z. */
export function productsForClient(products: ClientProduct[], slug: string, includeInactive = false): ClientProduct[] {
  return products.filter((p) => p.client_slug === slug && (includeInactive || p.active)).sort((a, b) => a.name.localeCompare(b.name));
}

/** Quantity typed on a phone: a whole number, zero or more. */
export function parseQuantity(text: string): number {
  const t = text.trim();
  if (!t) return 1;
  const n = Number(t);
  if (!Number.isInteger(n) || n < 0) throw new Error("Quantity must be a whole number, zero or more.");
  return n;
}

// ---------------------------------------------------------------- photos

export const PHOTO_BUCKET = "inventory-photos";
/** Longest side of the stored photo. Phone photos are cut down to this before upload. */
export const PHOTO_MAX_SIDE = 1600;

export function photoPath(kind: "prop" | "product", id: string, uuid: string): string {
  return `${kind}/${id}/${uuid}.jpg`;
}

/** Width and height that fit inside max on the longest side, never larger than the original. */
export function fitSize(width: number, height: number, max: number = PHOTO_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
