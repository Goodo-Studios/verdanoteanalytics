// Production > Prop purchases (US-051): the register of what was bought for props. Each purchase
// is logged once (cost, vendor, date, receipt) and this page is the register that reads from it,
// so nothing is typed a second time. "Matched to Mercury" is a flag staff set by hand for now.
// Pure helpers only; reads and writes are in propPurchasesApi.ts.

export interface PropPurchase {
  id: string;
  item: string;
  cost: number;
  vendor: string | null;
  purchased_on: string;
  client_slug: string | null;
  prop_id: string | null;
  receipt_path: string | null;
  mercury_matched: boolean;
  mercury_matched_at: string | null;
  notes: string | null;
  created_at: string;
}

export const PURCHASE_COLUMNS = "id, item, cost, vendor, purchased_on, client_slug, prop_id, receipt_path, mercury_matched, mercury_matched_at, notes, created_at";

export interface PurchaseForm {
  item: string;
  cost: string;
  vendor: string;
  purchased_on: string;
  client_slug: string;
  notes: string;
}

export const EMPTY_PURCHASE_FORM = (today: string): PurchaseForm => ({ item: "", cost: "", vendor: "", purchased_on: today, client_slug: "", notes: "" });

/** The cost as a number of dollars, to the cent. Blank, negative or not a number is an error. */
export function parseCost(raw: string): number {
  const t = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!t) throw new Error("Enter the cost.");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error("The cost is a dollar amount such as 12.50.");
  return Math.round(Number(t) * 100) / 100;
}

export interface PurchaseValues {
  item: string;
  cost: number;
  vendor: string | null;
  purchased_on: string;
  client_slug: string | null;
  notes: string | null;
}

/** Form values to the row to save, or an error message to show. */
export function purchaseFormToValues(f: PurchaseForm): { values: PurchaseValues } | { error: string } {
  const item = f.item.trim();
  if (!item) return { error: "Say what was bought." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.purchased_on)) return { error: "Pick the purchase date." };
  let cost: number;
  try {
    cost = parseCost(f.cost);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Check the cost." };
  }
  const blank = (v: string) => (v.trim() ? v.trim() : null);
  return { values: { item, cost, vendor: blank(f.vendor), purchased_on: f.purchased_on, client_slug: blank(f.client_slug), notes: blank(f.notes) } };
}

export function purchaseToForm(p: PropPurchase): PurchaseForm {
  return { item: p.item, cost: p.cost.toFixed(2), vendor: p.vendor ?? "", purchased_on: p.purchased_on, client_slug: p.client_slug ?? "", notes: p.notes ?? "" };
}

export type MatchFilter = "all" | "unmatched" | "matched";

export interface PurchaseFilters {
  /** YYYY-MM, or "" for every month. */
  month: string;
  match: MatchFilter;
}

export const DEFAULT_PURCHASE_FILTERS: PurchaseFilters = { month: "", match: "all" };

export function filterPurchases(rows: PropPurchase[], f: PurchaseFilters): PropPurchase[] {
  return rows
    .filter((r) => (!f.month || r.purchased_on.startsWith(f.month)) && (f.match === "all" || (f.match === "matched") === r.mercury_matched))
    .sort((a, b) => b.purchased_on.localeCompare(a.purchased_on) || b.created_at.localeCompare(a.created_at));
}

export function purchaseMonths(rows: PropPurchase[]): string[] {
  return [...new Set(rows.map((r) => r.purchased_on.slice(0, 7)))].sort().reverse();
}

export interface PurchaseTotals {
  count: number;
  total: number;
  unmatched: number;
  unmatchedTotal: number;
}

export function purchaseTotals(rows: PropPurchase[]): PurchaseTotals {
  const cents = (n: number) => Math.round(n * 100);
  let total = 0;
  let unmatchedTotal = 0;
  let unmatched = 0;
  for (const r of rows) {
    total += cents(r.cost);
    if (!r.mercury_matched) {
      unmatched += 1;
      unmatchedTotal += cents(r.cost);
    }
  }
  return { count: rows.length, total: total / 100, unmatched, unmatchedTotal: unmatchedTotal / 100 };
}

export const formatMoney = (n: number): string => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const RECEIPT_BUCKET = "prop-receipts";
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
const RECEIPT_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

/** A receipt must be a photo or a PDF under 10 MB. Returns an error message, or null when fine. */
export function receiptProblem(file: { type: string; size: number }): string | null {
  if (!RECEIPT_TYPES[file.type]) return "The receipt must be a photo (JPG, PNG, WebP) or a PDF.";
  if (file.size > RECEIPT_MAX_BYTES) return "The receipt is over 10 MB.";
  return null;
}

export function receiptPath(today: string, id: string, type: string): string {
  return `${today.slice(0, 4)}/${id}.${RECEIPT_TYPES[type] ?? "bin"}`;
}
