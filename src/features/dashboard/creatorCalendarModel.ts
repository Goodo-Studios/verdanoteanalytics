// Creators > Calendar (US-030): the creator calendar the old dashboard had for Ellie, now reading
// the tracking table (creator_productions, US-001). A month grid with each tracking row's contract
// start, product ETA and footage due, plus what the old calendar showed from creator assignments:
// the day product was delivered and the footage due date the database derives from it. Each kind
// has its own color and its own word on the chip, so nothing depends on color alone.
// Pure helpers only; reads are in creatorCalendarApi.ts.
import { footageLate } from "./creatorTrackingModel";
import { monthGrid } from "./productionModel";

export const CALENDAR_KINDS = ["contract_start", "product_eta", "delivered", "footage_due"] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

export const KIND_LABELS: Record<CalendarKind, string> = {
  contract_start: "Contract start",
  product_eta: "Product ETA",
  delivered: "Delivered",
  footage_due: "Footage due",
};

export const KIND_HINTS: Record<CalendarKind, string> = {
  contract_start: "Contract Start on a tracking row.",
  product_eta: "Product ETA on a tracking row.",
  delivered: "The day product reached the creator (recorded on Shipments).",
  footage_due: "Footage Due on a tracking row, or 5 days after a recorded delivery. Red once late.",
};

export const KIND_TONES: Record<CalendarKind, string> = {
  contract_start: "bg-sky-100 text-sky-900",
  product_eta: "bg-violet-100 text-violet-900",
  delivered: "bg-green-100 text-green-900",
  footage_due: "bg-amber-100 text-amber-900",
};
export const LATE_TONE = "bg-red-100 text-red-900";

/** The creator_productions fields the calendar reads. */
export interface CalendarTrackingRow {
  id: string;
  month: string;
  client_slug: string;
  asset_name: string | null;
  creator_id: string | null;
  creator_name: string | null;
  contract_start: string | null;
  product_eta: string | null;
  footage_due: string | null;
  footage_received: string | null;
}

/** The creator_assignments fields the old calendar read (delivery data, see Shipments). */
export interface CalendarAssignmentRow {
  id: string;
  creator_id: string;
  client_slug: string;
  stage: string | null;
  product_delivered_at: string | null;
  next_follow_up_at: string | null;
  next_follow_up_source: string | null;
  creator_name: string | null;
}

export interface CalendarEntry {
  /** Stable key: one source row gives at most one chip of each kind. */
  id: string;
  date: string;
  kind: CalendarKind;
  /** Footage due that has passed with nothing received. */
  late: boolean;
  /** Footage already in for this due date. */
  received: boolean;
  source: "tracking" | "assignment";
  /** creator_productions id or creator_assignments id. */
  sourceId: string;
  /** Tracking month of the row (YYYY-MM), for the link back to Creators > Tracking. */
  month: string | null;
  clientSlug: string;
  creatorId: string | null;
  creatorName: string;
  assetName: string | null;
}

/** Stages where footage is no longer owed (the old calendar's rule). */
const FOOTAGE_DONE_STAGES = ["footage_delivered", "declined", "passed"];

/** "creatorId|clientSlug", the key of a creator's work for one client. */
export const pairKey = (creatorId: string | null, clientSlug: string) => `${creatorId ?? ""}|${clientSlug}`;

/**
 * Every chip, sorted by date, then kind (the order the work happens in), then creator.
 * A delivery-derived footage due date is left out when the creator already has a tracking row
 * for that client (`trackedPairs`, see pairKey): the tracking row owns footage due then.
 */
export function calendarEntries(
  tracking: readonly CalendarTrackingRow[],
  assignments: readonly CalendarAssignmentRow[],
  today: string,
  trackedPairs: ReadonlySet<string> = new Set(),
): CalendarEntry[] {
  const out = new Map<string, CalendarEntry>();
  const add = (e: Omit<CalendarEntry, "id" | "late" | "received"> & { late?: boolean; received?: boolean }) => {
    const id = `${e.source}:${e.sourceId}:${e.kind}`;
    if (!out.has(id)) out.set(id, { late: false, received: false, ...e, id });
  };
  for (const r of tracking) {
    const base = {
      source: "tracking" as const, sourceId: r.id, month: r.month, clientSlug: r.client_slug, creatorId: r.creator_id,
      creatorName: (r.creator_name ?? "").trim() || "No creator yet", assetName: (r.asset_name ?? "").trim() || null,
    };
    if (r.contract_start) add({ ...base, kind: "contract_start", date: r.contract_start });
    if (r.product_eta) add({ ...base, kind: "product_eta", date: r.product_eta });
    if (r.footage_due) add({ ...base, kind: "footage_due", date: r.footage_due, late: footageLate(r, today), received: !!r.footage_received });
  }
  for (const a of assignments) {
    const base = {
      source: "assignment" as const, sourceId: a.id, month: null, clientSlug: a.client_slug, creatorId: a.creator_id,
      creatorName: (a.creator_name ?? "").trim() || "Unknown creator", assetName: null,
    };
    if (a.product_delivered_at) add({ ...base, kind: "delivered", date: a.product_delivered_at });
    const due = a.next_follow_up_at;
    const owed = a.next_follow_up_source === "delivery" && !!due && !FOOTAGE_DONE_STAGES.includes(a.stage ?? "");
    if (owed && due && !trackedPairs.has(pairKey(a.creator_id, a.client_slug))) {
      add({ ...base, kind: "footage_due", date: due, late: due < today });
    }
  }
  return [...out.values()].sort((x, y) =>
    x.date.localeCompare(y.date)
    || CALENDAR_KINDS.indexOf(x.kind) - CALENDAR_KINDS.indexOf(y.kind)
    || x.creatorName.localeCompare(y.creatorName)
    || x.id.localeCompare(y.id));
}

export function entriesByDay(entries: readonly CalendarEntry[]): Map<string, CalendarEntry[]> {
  const m = new Map<string, CalendarEntry[]>();
  for (const e of entries) m.set(e.date, [...(m.get(e.date) ?? []), e]);
  return m;
}

/** How many chips of each kind fall in the month (YYYY-MM), for the legend. */
export function monthCounts(entries: readonly CalendarEntry[], month: string): Record<CalendarKind, number> {
  const c: Record<CalendarKind, number> = { contract_start: 0, product_eta: 0, delivered: 0, footage_due: 0 };
  for (const e of entries) if (e.date.startsWith(month)) c[e.kind] += 1;
  return c;
}

/** First and last day shown on the month grid (it starts on a Sunday and ends on a Saturday). */
export function gridRange(month: string): { from: string; to: string } {
  const days = monthGrid(month).flat();
  return { from: days[0].date, to: days[days.length - 1].date };
}

/** The chip's word: the kind, and for footage due whether it is late or already in. */
export function entryLabel(e: CalendarEntry): string {
  if (e.kind === "footage_due" && e.late) return "Footage due (late)";
  if (e.kind === "footage_due" && e.received) return "Footage due (received)";
  return KIND_LABELS[e.kind];
}

/** What the chip says out loud: kind, creator, asset, client. */
export function describeEntry(e: CalendarEntry, clientName: (slug: string) => string): string {
  return [entryLabel(e), e.creatorName, e.assetName, clientName(e.clientSlug)].filter(Boolean).join(", ");
}

export function entryTone(e: CalendarEntry): string {
  return e.kind === "footage_due" && e.late ? LATE_TONE : KIND_TONES[e.kind];
}

/**
 * Where a chip leads. A tracking chip opens its row on Creators > Tracking (that month, that
 * client, the row picked out); a delivery chip opens the creator's page, as the old calendar did.
 */
export function entryPath(e: CalendarEntry, prefix: string): string {
  if (e.source === "tracking") {
    const q = new URLSearchParams({ month: e.month ?? e.date.slice(0, 7), client: e.clientSlug, row: e.sourceId });
    return `${prefix}/talent/tracking?${q.toString()}`;
  }
  return e.creatorId ? `${prefix}/creators/${e.creatorId}` : `${prefix}/production/shipments`;
}
