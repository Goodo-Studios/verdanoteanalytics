// Old dashboard pages in Verdanote (consolidation step 5a): Overview, Client
// Detail, Creator pipeline and Follow-ups. Rows come from the dashboard tables
// copied by migration 20261101000001 (clients, deliverables, creator_assignments,
// dashboard_creators, app_users; staff-only row rules) and from the client model
// of PR 143 (client_ad_accounts, engagements, pipeline_tasks). The rules here
// are ports of the old dashboard's src/lib helpers; the database stays the
// authority for every write.
import { fmtDate } from "@/lib/formatters";
import { isoDay } from "@/lib/homeData";

export interface DashboardClient {
  slug: string;
  name: string;
  status: string;
  active: boolean;
  does_creators: boolean;
  does_production: boolean;
  origin: string;
  service_type: string | null;
  strategist: string | null;
  pct_complete: number | null;
  contract_start: string | null;
  contract_end: string | null;
  last_synced: string | null;
  scope: string | null;
  notes: string | null;
}

/** One Content Pipeline card (pipeline_tasks, fed from ClickUp by sync-clickup-tasks). */
export interface BoardCard {
  client_slug: string;
  stage: string | null;
  due_date: string | null;
}

export interface ActiveEngagement {
  client_slug: string;
  cycle_number: number;
  start_date: string | null;
  day30_date: string | null;
  day45_date: string | null;
}

// --------------------------------------------------------------- client origin
//
// clients.origin is 'manual' (added by hand) or 'coda'. The stored value 'coda'
// is an old name kept for existing rows: it marks a client whose details the HQ
// sync keeps in step with its knowledge file. Anything that is not 'manual'
// counts as synced, so an unknown value errs towards a warning, not silence.

export function isSyncedClient(origin: string | null | undefined): boolean {
  return origin !== "manual";
}

export const SYNCED_DETAILS_NOTE =
  "Kept in step with this client's knowledge file by the HQ sync. Service type, strategist, contract dates and status are changed in the knowledge file.";
export const MANUAL_PROGRESS_NOTE = "Added by hand. The HQ feed also updates this client when it sends data, so a value entered here can be replaced by the next update.";

// --------------------------------------------------------------- time

const DAY_MS = 24 * 60 * 60 * 1000;

export function daysSince(iso: string | null | undefined, now: Date): number {
  if (!iso) return Infinity;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return Infinity;
  return (now.getTime() - ms) / DAY_MS;
}

/** A client is stale after this many days with no update from HQ. */
export const STALE_AFTER_DAYS = 21;

/** No update from the sync in 21 days. */
export function isStale(lastSynced: string | null | undefined, now: Date): boolean {
  return daysSince(lastSynced, now) > STALE_AFTER_DAYS;
}

/** Plain words for the help text next to the Stale badge. Says what the rule is; it does not decide anything. */
export const STALE_HELP = `Stale: HQ has not sent an update for this client in more than ${STALE_AFTER_DAYS} days. It looks at the date of the last update from HQ, not at ad data.`;

/** Under half done and no update in 14 days. */
export function isAtRisk(pct: number | null | undefined, lastSynced: string | null | undefined, now: Date): boolean {
  const value = typeof pct === "number" ? pct : 0;
  return value < 50 && daysSince(lastSynced, now) > 14;
}

export function formatAgo(iso: string | null | undefined, now: Date): string {
  if (!iso) return "never";
  const then = new Date(iso);
  const diff = now.getTime() - then.getTime();
  if (Number.isNaN(diff)) return "never";
  if (diff < 60_000) return "just now";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return then.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

/** A date-only value ("2026-11-10") shown without a time-zone shift. One implementation: `fmtDate`. */
export const formatDay = (value: string | null | undefined): string => fmtDate(value);

/**
 * Today as YYYY-MM-DD in the browser's time zone, like Home (lib/homeData todayIso). The UTC date
 * is already tomorrow on a US evening, which saved tomorrow as "Delivered today" and showed
 * today's follow-ups as overdue.
 */
export function todayValue(now: Date): string {
  return isoDay(now);
}

/** Day number within a 45-day cycle, 1 on the start date. Null before it starts. */
export function cycleDay(startDate: string | null, now: Date): number | null {
  if (!startDate) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(startDate);
  if (!m) return null;
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Today's local calendar day, placed on the same UTC scale as the start date.
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const day = Math.floor((today - start) / DAY_MS) + 1;
  return day >= 1 ? day : null;
}

// --------------------------------------------------------------- Overview

/**
 * The Overview scores the creators line: every number on it comes from the UGC
 * cycle (deliverables, progress, sync age). A production-only client has none
 * of that and would show as a permanent 0 percent, stale card.
 */
export function creatorClients(clients: DashboardClient[]): DashboardClient[] {
  return clients.filter((c) => c.active && c.does_creators);
}

export interface OverviewCounts {
  total: number;
  atRisk: number;
  stale: number;
}

/**
 * A hand-made client is left out of both warning tiles: nothing updates its
 * last_synced, so it would sit in Stale forever. A synced client that has never
 * received an update is left out too ("no_data"): it is waiting for the first
 * push from HQ, which is not the same as having gone quiet. Stale wins over At risk.
 */
export function overviewCounts(clients: DashboardClient[], now: Date): OverviewCounts {
  let atRisk = 0;
  let stale = 0;
  for (const c of clients) {
    const health = clientHealth(c, now);
    if (health === "stale") stale += 1;
    else if (health === "at_risk") atRisk += 1;
  }
  return { total: clients.length, atRisk, stale };
}

export type ClientHealth = "stale" | "at_risk" | "ok" | "manual" | "no_data";

export function clientHealth(c: DashboardClient, now: Date): ClientHealth {
  if (!isSyncedClient(c.origin)) return "manual";
  if (!c.last_synced) return "no_data";
  if (isStale(c.last_synced, now)) return "stale";
  if (isAtRisk(c.pct_complete, c.last_synced, now)) return "at_risk";
  return "ok";
}

/** The plain "Last updated" line shown on a client card and on the client page. */
export function lastUpdatedLine(c: Pick<DashboardClient, "origin" | "last_synced">, now: Date): string {
  if (!isSyncedClient(c.origin)) return c.last_synced ? `Added by hand. Last updated ${formatAgo(c.last_synced, now)}` : "Added by hand";
  if (!c.last_synced) return "Waiting for the first update from HQ";
  return `Last updated ${formatAgo(c.last_synced, now)}`;
}

/** Progress text under the bar: a friendly line, never a bare 0. */
export function progressText(pct: number | null | undefined, c: Pick<DashboardClient, "origin" | "last_synced">): string {
  if (typeof pct === "number") return `${Math.max(0, Math.min(100, pct))}% complete`;
  return isSyncedClient(c.origin) ? "No progress yet. It appears after HQ sends its first update." : "No progress recorded";
}

/** Lowest completion first; no number sorts first, then by name. */
export function sortByProgress(clients: DashboardClient[]): DashboardClient[] {
  return [...clients].sort((a, b) => {
    const pa = typeof a.pct_complete === "number" ? a.pct_complete : -1;
    const pb = typeof b.pct_complete === "number" ? b.pct_complete : -1;
    return pa !== pb ? pa - pb : a.name.localeCompare(b.name);
  });
}

// --------------------------------------------------------------- Content Pipeline board

export const BOARD_COLUMNS = ["Preparing Content", "Production", "Editing", "Client Review", "Ready to Launch"] as const;

export interface BoardSummary {
  total: number;
  byColumn: Record<string, number>;
  waitingOnClient: number;
}

export function boardSummary(cards: BoardCard[]): BoardSummary {
  const byColumn: Record<string, number> = Object.fromEntries(BOARD_COLUMNS.map((c) => [c, 0]));
  let total = 0;
  for (const card of cards) {
    if (!card.stage || !(card.stage in byColumn)) continue;
    byColumn[card.stage] += 1;
    total += 1;
  }
  return { total, byColumn, waitingOnClient: byColumn["Client Review"] };
}

export function groupBySlug<T extends { client_slug: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const list = out.get(r.client_slug);
    if (list) list.push(r);
    else out.set(r.client_slug, [r]);
  }
  return out;
}

export function errorText(code: string | undefined, fallback: string): string {
  if (code === "42501") return "You do not have permission to do that.";
  if (code === "P0002") return "That client no longer exists.";
  return fallback;
}

// --------------------------------------------------------------- creator stages
//
// creator_assignments.stage. The pipeline has four stages (US-018): Applied (stored as
// 'sourced'), Shortlisted, Strategist approved and Client approved. Once a creator is client
// approved, their progress is tracked in Creators > Tracking (creator_productions), the way
// Ellie runs her sheet, not in pipeline stages. Declined and Passed close a creator out.
//
// The old stages stay valid in the database so history is not rewritten: outreach_sent and
// interested count as Applied, and every stage after client approval (contract_sent, shooting,
// completed and so on) counts as Client approved.

export const PIPELINE_STAGES = [
  { value: "sourced", label: "Applied" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "strategist_approved", label: "Strategist approved" },
  { value: "client_approved", label: "Client approved" },
] as const;

export const CLOSED_STAGES = [
  { value: "declined", label: "Declined" },
  { value: "passed", label: "Passed" },
] as const;

/** What the stage picker offers: the four pipeline stages, then Declined and Passed. */
export const STAGES = [...PIPELINE_STAGES, ...CLOSED_STAGES];

export type Stage = (typeof STAGES)[number]["value"];

/** Old stages before shortlisting. They show under Applied. */
export const RETIRED_STAGES: readonly string[] = ["outreach_sent", "interested"];
/** Old stages after client approval. They show under Client approved; their progress is in Tracking. */
export const PAST_APPROVAL_STAGES: readonly string[] = [
  "details_collected", "contract_sent", "contract_signed", "product_shipped", "brief_sent", "product_delivered",
  "shooting", "footage_delivered", "invoice_received", "payment_logged", "completed",
];
export const TERMINAL_STAGES: readonly string[] = ["declined", "passed"];

/** The old labels, shown next to a creator still stored in an old stage. */
const OLD_STAGE_LABELS: Record<string, string> = {
  outreach_sent: "Outreach Sent",
  interested: "Interested",
  details_collected: "Details Collected",
  contract_sent: "Contract Sent",
  contract_signed: "Contract Signed",
  product_shipped: "Product Shipped",
  brief_sent: "Brief Sent",
  product_delivered: "Product Delivered",
  shooting: "Shooting",
  footage_delivered: "Footage Delivered",
  invoice_received: "Invoice Received",
  payment_logged: "Payment Logged",
  completed: "Completed",
};

/** The pipeline stage a stored stage counts as. */
export const boardStage = (stage: string): string => {
  if (RETIRED_STAGES.includes(stage)) return "sourced";
  if (PAST_APPROVAL_STAGES.includes(stage)) return "client_approved";
  return stage;
};

/** Client approved, or an old stage after it: the creator belongs on Tracking. */
export const isClientApproved = (stage: string): boolean => boardStage(stage) === "client_approved";

/** The old stage name, or null when the stage is one of the current ones. */
export function oldStageLabel(stage: string): string | null {
  return OLD_STAGE_LABELS[stage] ?? null;
}

export function stageLabel(stage: string): string {
  return STAGES.find((s) => s.value === boardStage(stage))?.label ?? stage;
}

export function stageIndex(stage: string): number {
  const i = STAGES.findIndex((s) => s.value === boardStage(stage));
  return i === -1 ? STAGES.length : i;
}

// --------------------------------------------------------------- Client Detail

export interface Deliverable {
  id: string;
  month: string;
  type: string;
  status: string;
}

export const DELIVERABLE_TYPES = ["cycle_brief", "production", "delivery", "report", "performance"] as const;
export const DELIVERABLE_LABEL: Record<string, string> = {
  cycle_brief: "Cycle brief",
  production: "Production",
  delivery: "Delivery",
  report: "Report",
  performance: "Performance",
};
export const DELIVERABLE_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  in_progress: "In progress",
  complete: "Complete",
};

/** The current month, YYYY-MM, in the browser's time zone (the UTC month turns over early on a US evening). */
export function monthKey(now: Date): string {
  return isoDay(now).slice(0, 7);
}

/** Months that have deliverables plus the current one, newest first. */
export function monthOptions(deliverables: Deliverable[], current: string): string[] {
  return [...new Set([current, ...deliverables.map((d) => d.month)])].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
}

export function formatMonth(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return key;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Deliverables of one month in the fixed type order. */
export function deliverablesFor(deliverables: Deliverable[], month: string): Deliverable[] {
  const order = (t: string) => {
    const i = (DELIVERABLE_TYPES as readonly string[]).indexOf(t);
    return i === -1 ? DELIVERABLE_TYPES.length : i;
  };
  return deliverables.filter((d) => d.month === month).sort((a, b) => order(a.type) - order(b.type));
}

export const CLIENT_STATUSES = ["active", "draft", "ending / transitioning", "inactive / completed"] as const;

/** Count of creator assignments per pipeline stage (old stages counted where they show), in board order, empty stages left out. */
export function stageCounts(assignments: { stage: string }[]): { stage: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const a of assignments) counts.set(boardStage(a.stage), (counts.get(boardStage(a.stage)) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => stageIndex(a[0]) - stageIndex(b[0]))
    .map(([stage, count]) => ({ stage, label: stageLabel(stage), count }));
}

export function serviceLines(c: Pick<DashboardClient, "does_creators" | "does_production">): string[] {
  return [c.does_creators ? "Creators" : null, c.does_production ? "Production" : null].filter((x): x is string => x !== null);
}

// --------------------------------------------------------------- Creator pipeline
//
// The old dashboard's Pipeline page: creators assigned to a brand
// (creator_assignments), moved through the stages. Not the Content Pipeline
// (/pipeline), which shows ClickUp asset tasks.

export interface AppUser {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
}

export interface Assignment {
  id: string;
  creator_id: string;
  client_slug: string;
  stage: string;
  owner_id: string | null;
  next_follow_up_at: string | null;
  next_follow_up_source: string | null;
  tracking_number: string | null;
  product_delivered_at: string | null;
  delivery_notes: string | null;
  brief_name: string | null;
  notes: string | null;
  dashboard_creators: { name: string; scale: number | null; do_not_use_again: boolean } | null;
}

export interface CreatorOption {
  id: string;
  name: string;
  scale: number | null;
  do_not_use_again: boolean;
}

export const ALL_BRANDS = "all";

/** The board's columns: the four pipeline stages, for one client or all of them. */
export function boardColumns(): readonly string[] {
  return PIPELINE_STAGES.map((s) => s.value as string);
}

/** A creator's tracking rows on this client: the row started at client approval and any added by asset. */
export function trackingFor<T extends { creator_assignment_id: string | null; creator_id: string | null; client_slug: string }>(rows: T[], a: Pick<Assignment, "id" | "creator_id" | "client_slug">): T[] {
  return rows.filter((r) => r.creator_assignment_id === a.id || (r.creator_id === a.creator_id && r.client_slug === a.client_slug));
}

/** "See tracking": Creators > Tracking on this client, showing only this creator, on the month of their latest row. */
export function trackingHref(prefix: string, a: Pick<Assignment, "creator_id" | "client_slug">, rows: { month: string }[]): string {
  const months = rows.map((r) => r.month).sort();
  const params = new URLSearchParams({ client: a.client_slug, creator: a.creator_id });
  if (months.length) params.set("month", months[months.length - 1]);
  return `${prefix}/talent/tracking?${params.toString()}`;
}

// --------------------------------------------------------------- list column picker (US-037)
//
// Which columns the pipeline list shows. Creator is always shown (it names the row). The choice is
// remembered per user in this browser (localStorage), so Ellie's narrowed list is there tomorrow.

export const PIPELINE_LIST_COLUMNS = [
  { key: "client", label: "Client" },
  { key: "stage", label: "Stage" },
  { key: "owner", label: "Owner" },
  { key: "followup", label: "Follow-up" },
  { key: "brief", label: "Brief" },
  { key: "tracking", label: "Tracking" },
] as const;
export type PipelineListColumnKey = (typeof PIPELINE_LIST_COLUMNS)[number]["key"];

export function hiddenColumnsKey(userId: string | null | undefined): string {
  return `verdanote:creator-pipeline:hidden-columns:${userId || "signed-out"}`;
}

/** The hidden column keys saved for this user; unknown keys and bad data are ignored. */
export function readHiddenColumns(storage: Pick<Storage, "getItem"> | null, userId: string | null | undefined): Set<string> {
  try {
    const raw = storage?.getItem(hiddenColumnsKey(userId));
    const list: unknown = raw ? JSON.parse(raw) : [];
    const known = new Set<string>(PIPELINE_LIST_COLUMNS.map((c) => c.key));
    return new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === "string" && known.has(k)) : []);
  } catch {
    return new Set();
  }
}

export function writeHiddenColumns(storage: Pick<Storage, "setItem"> | null, userId: string | null | undefined, hidden: Set<string>): void {
  try {
    storage?.setItem(hiddenColumnsKey(userId), JSON.stringify([...hidden].sort()));
  } catch {
    /* private mode or full storage: the choice just is not remembered */
  }
}

export function creatorName(a: Pick<Assignment, "dashboard_creators">): string {
  return a.dashboard_creators?.name ?? "Unknown creator";
}

export function groupByStage(rows: Assignment[], columns: readonly string[]): Map<string, Assignment[]> {
  const out = new Map<string, Assignment[]>(columns.map((c) => [c, []]));
  for (const r of rows) out.get(boardStage(r.stage))?.push(r);
  for (const list of out.values()) list.sort((a, b) => creatorName(a).localeCompare(creatorName(b)));
  return out;
}

export function searchAssignments(rows: Assignment[], query: string, brandNames: Map<string, string>): Assignment[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) =>
    [creatorName(r), brandNames.get(r.client_slug) ?? r.client_slug, stageLabel(r.stage), r.brief_name ?? ""].some((v) => v.toLowerCase().includes(q)),
  );
}

/** Creators that can be added to a brand: not on it already and not marked do-not-use. */
export function addableCreators(creators: CreatorOption[], onBrand: Assignment[], query: string): CreatorOption[] {
  const taken = new Set(onBrand.map((a) => a.creator_id));
  const q = query.trim().toLowerCase();
  return creators.filter((c) => !taken.has(c.id) && !c.do_not_use_again && (!q || c.name.toLowerCase().includes(q)));
}

export function ownerName(users: AppUser[], id: string | null): string {
  if (!id) return "No owner";
  return users.find((u) => u.id === id)?.name ?? "Unknown owner";
}

/** Owners a card can be given: active people, plus the current owner even if deactivated. */
export function ownerOptions(users: AppUser[], currentId: string | null): AppUser[] {
  return users.filter((u) => u.active || u.id === currentId).sort((a, b) => a.name.localeCompare(b.name));
}

/** The staff member's own app_users row, matched by the Verdanote login email. */
export function currentAppUser(users: AppUser[], email: string | null | undefined): AppUser | null {
  if (!email) return null;
  const e = email.toLowerCase();
  return users.find((u) => u.email.toLowerCase() === e) ?? null;
}

// --------------------------------------------------------------- Follow-ups
//
// The old dashboard's chase queue: creator assignments whose next follow-up is
// today or earlier, in a stage that still needs chasing. Same terminal list as
// the old src/lib/followUps.ts.

// After client approval the chasing happens on Tracking (US-018), so a client-approved creator
// (or one in an old stage after it) leaves the queue, like Declined and Passed.
export const FOLLOW_UP_TERMINAL_STAGES: readonly string[] = ["client_approved", ...PAST_APPROVAL_STAGES, "declined", "passed"];

export function isFollowUpTerminal(stage: string): boolean {
  return FOLLOW_UP_TERMINAL_STAGES.includes(stage);
}

const utcDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

export function daysOverdue(date: string, today: string): number {
  return Math.round((utcDay(today) - utcDay(date)) / 86_400_000);
}

export function formatOverdue(n: number): string {
  if (n <= 0) return "Due today";
  return `${n} day${n === 1 ? "" : "s"} overdue`;
}

/** today plus 1 or 3 days. Pure date arithmetic on YYYY-MM-DD, so it is done and read back in UTC. */
export function snoozeDate(today: string, days: 1 | 3): string {
  const d = new Date(utcDay(today) + days * 86_400_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

type FollowUpRow = Pick<Assignment, "stage" | "next_follow_up_at" | "owner_id" | "dashboard_creators">;

export function groupFollowUps<T extends FollowUpRow>(rows: T[], today: string): { overdue: T[]; dueToday: T[]; upcoming: T[] } {
  const live = rows.filter((r) => r.next_follow_up_at && !isFollowUpTerminal(r.stage));
  const byDate = (a: T, b: T) => (a.next_follow_up_at as string).localeCompare(b.next_follow_up_at as string) || creatorName(a).localeCompare(creatorName(b));
  return {
    overdue: live.filter((r) => (r.next_follow_up_at as string) < today).sort(byDate),
    dueToday: live.filter((r) => r.next_follow_up_at === today).sort(byDate),
    upcoming: live.filter((r) => (r.next_follow_up_at as string) > today).sort(byDate),
  };
}

export function filterByOwner<T extends { owner_id: string | null }>(rows: T[], owner: string): T[] {
  return owner === "all" ? rows : rows.filter((r) => r.owner_id === owner);
}

/**
 * Whose follow-ups a person sees. A builder starts on their own and may switch
 * to anyone or all; an employee sees only their own. A login with no matching
 * app_users row cannot be scoped, so it sees all with the picker shown (the
 * old dashboard did the same).
 */
export function ownerScope(me: AppUser | null, isBuilder: boolean, override: string | null): { owner: string; canPick: boolean } {
  if (!me) return { owner: override ?? "all", canPick: true };
  if (!isBuilder) return { owner: me.id, canPick: false };
  return { owner: override ?? me.id, canPick: true };
}


// --------------------------------------------------------------- delivery derived from ClickUp
//
// Verdanote already knows what was delivered: sync-clickup-tasks stores each finished task with its
// delivery day (pipeline_tasks, and pipeline_delivered once a task is older than 30 days). For a
// month that has tasks, "delivered N of M" and the last delivery day come from there, so HQ does
// not have to report them. A month with no tasks falls back to what HQ sent (the deliverables row).

export interface DerivedTask {
  stage?: string | null;
  cycle_month?: string | null;
  due_date?: string | null;
  delivered_at?: string | null;
}
export interface DerivedDelivery {
  total: number;
  delivered: number;
  lastDelivery: string | null;
}

const monthOf = (iso: string | null | undefined): string | null => {
  const m = /^(\d{4}-\d{2})/.exec(iso ?? "");
  return m ? m[1] : null;
};

/** Delivered tasks of a month (YYYY-MM) against all its tasks, or null when ClickUp has no task for it. */
export function deriveMonthDelivery(open: DerivedTask[], delivered: DerivedTask[], month: string): DerivedDelivery | null {
  const inMonth = (t: DerivedTask) => (monthOf(t.cycle_month) ?? monthOf(t.due_date) ?? monthOf(t.delivered_at)) === month;
  const openIn = open.filter(inMonth);
  const doneOpen = openIn.filter((t) => t.stage === "Ready to Launch");
  const doneOld = delivered.filter(inMonth);
  const total = openIn.length + doneOld.length;
  if (total === 0) return null;
  const days = [...doneOpen, ...doneOld].map((t) => t.delivered_at).filter((d): d is string => !!d).sort();
  return { total, delivered: doneOpen.length + doneOld.length, lastDelivery: days.length ? days[days.length - 1] : null };
}

export function deliveryText(d: DerivedDelivery): string {
  return `${d.delivered} of ${d.total} delivered`;
}
