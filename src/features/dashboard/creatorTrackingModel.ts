// Creators > Tracking (US-001): Ellie's "Creator Production Tracking - 2026" sheet as a Verdanote
// table. One row per creator per asset (creator_productions), her columns in her order, grouped by
// month like her monthly tabs, every cell edited inline, and status cells colored so anything not
// green stands out. Pure helpers only; reads and writes are in creatorTrackingApi.ts.

export const CONTRACT_STAGES = ["Onboarding", "Contract sent", "Contracted", "Pending"] as const;
export const GUSTO_STATUSES = ["Need to send to Gusto", "Sent to tottax", "Sent to Gusto", "In Gusto"] as const;
export const PRODUCT_STAGES = ["Product Requested", "In transit", "Delivered", "DELAY"] as const;
/** The Status dropdown of Ellie's September tab. */
export const STATUSES = ["Shooting", "footage due", "needs review", "sent to queue", "Stuck/reshoot", "footage approved"] as const;
export const PAYMENTS = ["Form Sent", "Invoice received", "Approved", "Paid"] as const;

export interface TrackingRow {
  id: string;
  month: string;
  client_slug: string;
  clickup_task_id: string | null;
  asset_name: string | null;
  creator_id: string | null;
  creator_name: string | null;
  creator_email: string | null;
  shipping_address: string | null;
  contract_link: string | null;
  contract_start: string | null;
  contract_stage: string | null;
  gusto_status: string | null;
  theme: string | null;
  product: string | null;
  product_tracking: string | null;
  product_eta: string | null;
  product_stage: string | null;
  prop: string | null;
  prop_tracking: string | null;
  brief_sent: boolean;
  /** The creator's Rolka upload link (US-017), shown on this row's brief link. */
  upload_link: string | null;
  upload_link_sent: boolean;
  /** When a brief link with an upload link was first copied from this row (US-017). */
  upload_link_sent_at: string | null;
  /** When the creator first opened this row's brief link (US-017). */
  brief_opened_at: string | null;
  footage_due: string | null;
  footage_received: string | null;
  reminder_3d: boolean | null;
  reminder_1d: boolean | null;
  reminder_today: boolean | null;
  status: string | null;
  payment: string | null;
  completed: boolean;
  position: number;
  created_at: string;
  /** Shipments linked to this row (US-021); a linked product or prop fills its tracking cells. */
  shipment_tracking?: { item: string }[] | null;
  /** The linked creator's names, for the payee (US-049). */
  dashboard_creators?: { legal_name: string | null; llc_name: string | null } | null;
  /** Who the contract and payment are with: the LLC, else the legal name, else the creator name (US-049). Worked out on load. */
  payee_name?: string | null;
}

export const TRACKING_COLUMNS =
  "id, month, client_slug, clickup_task_id, asset_name, creator_id, creator_name, creator_email, shipping_address, contract_link, contract_start, contract_stage, gusto_status, theme, product, product_tracking, product_eta, product_stage, prop, prop_tracking, brief_sent, upload_link, upload_link_sent, upload_link_sent_at, brief_opened_at, footage_due, footage_received, reminder_3d, reminder_1d, reminder_today, status, payment, completed, position, created_at, shipment_tracking(item), dashboard_creators(legal_name, llc_name)";

export type Field = Exclude<keyof TrackingRow, "id" | "month" | "position" | "created_at" | "creator_id" | "clickup_task_id" | "brief_opened_at">;
export type Kind = "readonly" | "text" | "link" | "date" | "select" | "check" | "reminder" | "client" | "asset";

export interface ColumnDef {
  field: Field;
  label: string;
  kind: Kind;
  options?: readonly string[];
  /** Frozen on the left while scrolling sideways (Client, Asset, Creator, as in the sheet). */
  frozen?: boolean;
  /** Days before footage due for a reminder box. */
  days?: number;
  /** A cell colored green, amber or red. */
  status?: boolean;
  width: number;
}

/** Ellie's columns in her order (September tab, A to Y). Theme is her November and December "Product / Theme". */
export const COLUMNS: ColumnDef[] = [
  { field: "client_slug", label: "Client", kind: "client", frozen: true, width: 130 },
  { field: "asset_name", label: "Asset Name", kind: "asset", frozen: true, width: 180 },
  { field: "creator_name", label: "Creator", kind: "text", frozen: true, width: 150 },
  { field: "creator_email", label: "Creator email", kind: "text", width: 200 },
  // US-049: read only. Set the legal name and LLC on the creator page.
  { field: "payee_name", label: "Payee (contract and payment)", kind: "readonly", width: 200 },
  { field: "shipping_address", label: "Shipping address", kind: "text", width: 220 },
  { field: "contract_link", label: "Contract Link", kind: "text", width: 180 },
  { field: "contract_start", label: "Contract Start", kind: "date", width: 140 },
  { field: "contract_stage", label: "Contract Stage", kind: "select", options: CONTRACT_STAGES, status: true, width: 140 },
  { field: "gusto_status", label: "Gusto Status", kind: "select", options: GUSTO_STATUSES, status: true, width: 170 },
  { field: "theme", label: "Theme", kind: "text", width: 140 },
  { field: "product", label: "Product", kind: "text", width: 180 },
  { field: "product_tracking", label: "Product tracking", kind: "text", width: 180 },
  { field: "product_eta", label: "ETA", kind: "date", width: 140 },
  { field: "product_stage", label: "Product stage", kind: "select", options: PRODUCT_STAGES, status: true, width: 150 },
  { field: "prop", label: "Prop", kind: "text", width: 160 },
  { field: "prop_tracking", label: "Prop Tracking", kind: "text", width: 160 },
  { field: "brief_sent", label: "Brief Sent", kind: "check", status: true, width: 90 },
  // US-017: pasted from Rolka's "create link"; the row's brief link shows it.
  { field: "upload_link", label: "Rolka upload link", kind: "link", width: 180 },
  { field: "upload_link_sent", label: "Upload Link", kind: "check", status: true, width: 110 },
  { field: "footage_due", label: "Footage Due", kind: "date", status: true, width: 140 },
  { field: "footage_received", label: "Footage received", kind: "date", width: 140 },
  { field: "reminder_3d", label: "3 day", kind: "reminder", days: 3, width: 70 },
  { field: "reminder_1d", label: "1 day", kind: "reminder", days: 1, width: 70 },
  { field: "reminder_today", label: "Today", kind: "reminder", days: 0, width: 70 },
  { field: "status", label: "Status", kind: "select", options: STATUSES, status: true, width: 160 },
  { field: "payment", label: "payment", kind: "select", options: PAYMENTS, status: true, width: 140 },
  { field: "completed", label: "Completed", kind: "check", width: 100 },
];

export type Tone = "done" | "progress" | "late";

const DAY = 86400000;
const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD of a date in its local calendar. */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function currentMonth(now: Date): string {
  return isoDay(now).slice(0, 7);
}

export function parseMonth(value: string | null, now: Date): string {
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : currentMonth(now);
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

/** Footage is late once the due date has passed and nothing was received. */
export function footageLate(r: Pick<TrackingRow, "footage_due" | "footage_received">, today: string): boolean {
  return !!r.footage_due && !r.footage_received && r.footage_due < today;
}

/**
 * A reminder box: Ellie's own tick or untick wins; otherwise it ticks itself once the day comes
 * (3 days, 1 day or 0 days before footage due) and stays unticked once footage is in.
 */
export function reminderChecked(r: TrackingRow, field: "reminder_3d" | "reminder_1d" | "reminder_today", days: number, today: string): boolean {
  const manual = r[field];
  if (manual !== null && manual !== undefined) return manual;
  if (!r.footage_due || r.footage_received) return false;
  return daysBetween(today, r.footage_due) <= days;
}

/** The color of one status cell. Empty counts as in progress, so it is never green. */
export function cellTone(r: TrackingRow, field: Field, today: string): Tone {
  switch (field) {
    case "contract_stage":
      return r.contract_stage === "Contracted" ? "done" : "progress";
    case "gusto_status":
      return r.gusto_status === "In Gusto" ? "done" : "progress";
    case "product_stage":
      return r.product_stage === "Delivered" ? "done" : r.product_stage === "DELAY" ? "late" : "progress";
    case "brief_sent":
      return r.brief_sent ? "done" : "progress";
    case "upload_link_sent":
      return r.upload_link_sent ? "done" : "progress";
    case "footage_due":
      return r.footage_received ? "done" : footageLate(r, today) ? "late" : "progress";
    case "status":
      return r.status === "footage approved" ? "done" : r.status === "Stuck/reshoot" ? "late" : "progress";
    case "payment":
      return r.payment === "Paid" ? "done" : "progress";
    default:
      return "done";
  }
}

/** The name a creator is paid and contracted under: their LLC when they have one, else their legal name, else the name on the row. */
export function payeeName(creator: { legal_name: string | null; llc_name: string | null } | null | undefined, creatorName: string | null): string | null {
  const pick = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
  return pick(creator?.llc_name) ?? pick(creator?.legal_name) ?? pick(creatorName);
}

/** A loaded row with its payee filled in. */
export function withPayee(r: TrackingRow): TrackingRow {
  return { ...r, payee_name: payeeName(r.dashboard_creators, r.creator_name) };
}

export const STATUS_FIELDS = COLUMNS.filter((c) => c.status).map((c) => c.field);

/** At least one status cell is not green. */
export function isNotGreen(r: TrackingRow, today: string): boolean {
  return STATUS_FIELDS.some((f) => cellTone(r, f, today) !== "done");
}

export const TONE_CLASS: Record<Tone, string> = {
  done: "bg-green-50 text-green-900",
  progress: "bg-amber-50 text-amber-900",
  late: "bg-red-100 text-red-900",
};

export interface TrackingFilters {
  status: string;
  notGreen: boolean;
  /** One creator's rows (dashboard_creators id), from the pipeline's "See tracking" link. */
  creator?: string;
}

export function filterRows(rows: TrackingRow[], f: TrackingFilters, today: string): TrackingRow[] {
  return rows.filter((r) => (!f.status || (f.status === "__none" ? !r.status : r.status === f.status)) && (!f.notGreen || isNotGreen(r, today)) && (!f.creator || r.creator_id === f.creator));
}

/** Rows in the sheet's order: client, then asset, then creator, then when they were added. */
export function sortRows(rows: TrackingRow[], clientName: (slug: string) => string): TrackingRow[] {
  const key = (s: string | null) => (s ?? "").trim().toLowerCase();
  return [...rows].sort((a, b) =>
    clientName(a.client_slug).localeCompare(clientName(b.client_slug))
    || a.position - b.position
    || key(a.asset_name).localeCompare(key(b.asset_name), undefined, { numeric: true })
    || key(a.creator_name).localeCompare(key(b.creator_name))
    || a.created_at.localeCompare(b.created_at));
}

/** A typed cell value as it is saved: blank text and blank dates become null. */
export function cellValue(kind: Kind, raw: string | boolean | null): string | boolean | null {
  if (kind === "check" || kind === "reminder") return !!raw;
  if (typeof raw !== "string") return raw;
  const t = raw.trim();
  if (!t) return null;
  if (kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error("Pick a date.");
  if (kind === "link" && (!/^https?:\/\/\S+$/i.test(t) || t.length > 2000)) throw new Error("Paste the whole Rolka link, starting with https://");
  return t;
}

/** Cells filled from a linked shipment (US-021): read here, changed on the Shipments page. */
export function shipmentField(r: Pick<TrackingRow, "shipment_tracking">, field: Field): boolean {
  const items = (r.shipment_tracking ?? []).map((s) => s.item);
  if (field === "product_tracking" || field === "product_eta" || field === "product_stage") return items.includes("product");
  if (field === "prop_tracking") return items.includes("prop");
  return false;
}

export function isLink(value: string | null): boolean {
  return !!value && /^https?:\/\//i.test(value.trim());
}
