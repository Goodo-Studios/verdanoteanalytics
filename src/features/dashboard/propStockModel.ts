// Pure helpers for the prop checklist's studio-inventory match, buy list and returns (US-057).
// The match is a plain name comparison against the Props inventory. It never uses the AI, and a
// person's choice always wins. How a prop gets to the studio (sourcing) is never set here.

export type StockStatus = "have_it" | "need_to_buy";

export interface InventoryItem {
  id: string;
  name: string;
  at_studio: boolean;
}

export interface StockMatch {
  status: StockStatus;
  /** The inventory item that matched, when there is one. */
  inventoryId: string | null;
}

const FILLER = new Set(["a", "an", "the", "of", "set", "pack", "pair", "few", "some", "extra", "and"]);

function singular(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

/** Words of a prop name that carry meaning: lowercase, no punctuation or filler, singular. */
export function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !/^\d+$/.test(w) && !FILLER.has(w))
    .map(singular);
}

/**
 * Whether the studio already has a prop: an inventory item at the studio whose words are all in the
 * prop's name, or the other way round ("white mug" matches "mug"; "mug" matches "ceramic white mug").
 * Items that are not at the studio never count as "have it".
 */
export function matchInventory(item: string, inventory: InventoryItem[]): StockMatch {
  const want = new Set(nameTokens(item));
  if (want.size > 0) {
    for (const inv of inventory) {
      if (!inv.at_studio) continue;
      const have = nameTokens(inv.name);
      if (have.length === 0) continue;
      const haveSet = new Set(have);
      const inWant = have.every((t) => want.has(t));
      const wantInHave = [...want].every((t) => haveSet.has(t));
      if (inWant || wantInHave) return { status: "have_it", inventoryId: inv.id };
    }
  }
  return { status: "need_to_buy", inventoryId: null };
}

export interface StockProp {
  id: string;
  item: string;
  stock_status: StockStatus | null;
  stock_overridden: boolean;
}

/** The rows the matcher would change: not chosen by a person, and whose answer differs from what is saved. */
export function stockUpdates(props: StockProp[], inventory: InventoryItem[]): { id: string; stock_status: StockStatus }[] {
  const out: { id: string; stock_status: StockStatus }[] = [];
  for (const p of props) {
    if (p.stock_overridden) continue;
    const m = matchInventory(p.item, inventory);
    if (m.status !== p.stock_status) out.push({ id: p.id, stock_status: m.status });
  }
  return out;
}

// ------------------------------------------------------------------ buy list

export interface BuyProp {
  item: string;
  quantity: number;
  stock_status: StockStatus | null;
  have_it: boolean;
  buy_link: string | null;
}

/** A search link to start from until a person pastes the real product. */
export function suggestedLink(item: string): string {
  return `https://www.amazon.com/s?k=${encodeURIComponent(item.trim())}`;
}

export interface BuyRow {
  item: string;
  quantity: number;
  link: string;
}

/** Props to buy: not marked have it, not checked off, and not found in the studio. */
export function buyList(props: BuyProp[]): BuyRow[] {
  return props
    .filter((p) => p.stock_status !== "have_it" && !p.have_it)
    .map((p) => ({ item: p.item, quantity: p.quantity, link: p.buy_link?.trim() || suggestedLink(p.item) }));
}

/** A spreadsheet cell that can never run as a formula. */
function cell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buyListCsv(rows: BuyRow[]): string {
  return ["Item,Quantity,Suggested link", ...rows.map((r) => [r.item, r.quantity, r.link].map(cell).join(","))].join("\r\n");
}

// ------------------------------------------------------------------ returns

export const DEFAULT_RETURN_DAYS = 30;

/** A starting return-by date: the purchase date plus the usual window. A person changes it. */
export function suggestedReturnBy(purchasedOn: string, days = DEFAULT_RETURN_DAYS): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchasedOn)) return null;
  const d = new Date(`${purchasedOn}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface ReturnProp {
  id: string;
  item: string;
  quantity: number;
  return_by: string | null;
  return_needed: boolean;
  client_name: string;
  shoot_date: string | null;
}

/** Props still to return, soonest first. A prop with no return-by date is not listed (nothing to show on a calendar). */
export function returnsDue(props: ReturnProp[]): ReturnProp[] {
  return props
    .filter((p) => p.return_needed && !!p.return_by)
    .sort((a, b) => String(a.return_by).localeCompare(String(b.return_by)) || a.item.localeCompare(b.item));
}

/** Returns grouped by their return-by day, for the calendar. */
export function returnsByDay(props: ReturnProp[]): Map<string, ReturnProp[]> {
  const out = new Map<string, ReturnProp[]>();
  for (const p of returnsDue(props)) out.set(p.return_by as string, [...(out.get(p.return_by as string) ?? []), p]);
  return out;
}

/** "overdue", "due today", "due in 3 days" against an ISO day. */
export function returnLabel(returnBy: string, today: string): string {
  const diff = Math.round((Date.parse(`${returnBy}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff < 0) return `overdue by ${-diff} day${diff === -1 ? "" : "s"}`;
  if (diff === 0) return "due today";
  return `due in ${diff} day${diff === 1 ? "" : "s"}`;
}
