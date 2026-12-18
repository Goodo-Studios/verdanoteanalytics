// Production calendar: staff page model (consolidation step 5c, port of the
// old dashboard's /production/calendar and its shoot and schedule block
// dialogs). A shoot is one client's day of filming (shoots), split into
// schedule blocks with the talent and crew called for each. Talent is the
// client's castings (actor_assignments) confirmed onto the shoot. Rows come
// from the tables of migration 20261101000001 (staff-only row rules) and are
// written through the checked shoot, block and confirm functions.
// Pure helpers only.

export interface ShootBlock {
  id: string;
  label: string;
  start_time: string;
  end_time: string;
  location: string | null;
  notes: string | null;
  shoot_schedule_block_talent: { actor_assignment_id: string }[];
  shoot_schedule_block_crew: { crew_member_id: string }[];
}

export interface Shoot {
  id: string;
  client_slug: string;
  shoot_date: string;
  updated_at: string;
  location: string | null;
  location_id: string | null;
  notes: string | null;
  shoot_schedule_blocks: ShootBlock[];
  call_sheets: { id: string; revoked: boolean }[];
  /** ClickUp assets being shot (US-008), several per shoot and possibly several clients. */
  shoot_assets?: ShootAsset[];
  /** US-053: what the Google Calendar sync last said, and edits made directly in Google Calendar that it replaced. */
  shoot_calendar_state?: { error: string | null; synced_at: string | null } | { error: string | null; synced_at: string | null }[] | null;
  shoot_calendar_log?: { kind: string; detail: string; created_at: string }[] | null;
}

/** One ClickUp asset linked to a shoot (shoot_assets). */
export interface ShootAsset {
  clickup_task_id: string;
  client_slug: string;
  asset_name: string | null;
  position: number;
}

/** An asset as picked in the shoot dialog, before it is saved. */
export interface PickedAsset {
  clickup_task_id: string;
  client_slug: string;
  asset_name: string;
}

/** An asset search hit: one ClickUp task of a client (pipeline_tasks, the Work tab source). */
export interface AssetOption {
  clickup_task_id: string;
  task_name: string | null;
  client_slug: string;
  stage: string | null;
}

/** A shoot's assets in their saved order. */
export function sortAssets(assets: ShootAsset[] | undefined): ShootAsset[] {
  return [...(assets ?? [])].sort((a, b) => a.position - b.position || a.clickup_task_id.localeCompare(b.clickup_task_id));
}

export function assetLabel(a: { asset_name?: string | null; task_name?: string | null }): string {
  return (a.asset_name ?? a.task_name ?? "").trim() || "Untitled asset";
}

/** Adds an asset to the picked list once; picking the same ClickUp task again changes nothing. */
export function addPicked(list: PickedAsset[], a: AssetOption): PickedAsset[] {
  if (list.some((p) => p.clickup_task_id === a.clickup_task_id)) return list;
  return [...list, { clickup_task_id: a.clickup_task_id, client_slug: a.client_slug, asset_name: assetLabel(a) }];
}

/** The picked list as set_shoot_assets takes it; its order is the saved position. */
export function pickedToArgs(list: PickedAsset[]): PickedAsset[] {
  return list.map((p) => ({ clickup_task_id: p.clickup_task_id, client_slug: p.client_slug, asset_name: p.asset_name }));
}

/** Escapes the LIKE wildcards in a search so a typed % or _ matches itself. */
export function likePattern(q: string): string {
  return `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export interface Casting {
  id: string;
  actor_id: string;
  client_slug: string;
  stage: string;
  shoot_id: string | null;
  actors: { name: string } | null;
}

export interface Option {
  id: string;
  name: string;
  role?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM" of a date, in UTC. */
export function monthOf(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/**
 * The month from the URL, or this month by default. The default reads the browser's calendar,
 * not UTC: on the last evening of a month in the US the UTC month has already turned over.
 * monthOf stays UTC because every other caller passes a date built with Date.UTC.
 */
export function parseMonth(value: string | null, now: Date): string {
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return monthOf(new Date(Date.UTC(y, m - 1 + by, 1)));
}

/** First and last day of a month, as YYYY-MM-DD. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${pad(last)}` };
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Shoots grouped by date, dates ascending. */
export function groupByDate(shoots: Shoot[]): [string, Shoot[]][] {
  const m = new Map<string, Shoot[]>();
  for (const s of [...shoots].sort((a, b) => a.shoot_date.localeCompare(b.shoot_date) || a.client_slug.localeCompare(b.client_slug))) {
    m.set(s.shoot_date, [...(m.get(s.shoot_date) ?? []), s]);
  }
  return [...m.entries()];
}

/** "09:00:00" -> "9:00 AM". */
export function formatTime(t: string): string {
  const m = /^(\d{2}):(\d{2})/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

export function sortBlocks(blocks: ShootBlock[]): ShootBlock[] {
  return [...blocks].sort((a, b) => a.start_time.localeCompare(b.start_time) || a.label.localeCompare(b.label));
}

export interface GridDay {
  date: string;
  inMonth: boolean;
}

/** Whole weeks (Sunday first) covering a month. Days outside the month are marked so the grid can dim them. */
export function monthGrid(month: string): GridDay[][] {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const start = Date.UTC(y, m - 1, 1 - first.getUTCDay());
  const lastDay = new Date(Date.UTC(y, m, 0));
  const weeks = Math.ceil((first.getUTCDay() + lastDay.getUTCDate()) / 7);
  const out: GridDay[][] = [];
  for (let w = 0; w < weeks; w++) {
    const row: GridDay[] = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start + (w * 7 + d) * 86400000);
      const date = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
      row.push({ date, inMonth: monthOf(dt) === month });
    }
    out.push(row);
  }
  return out;
}

/** Shoots keyed by their date, for placing them on the month grid. */
export function shootsByDay(shoots: Shoot[]): Map<string, Shoot[]> {
  return new Map(groupByDate(shoots));
}

/** Active clients, plus the one already chosen so an older shoot on an inactive client keeps its client. */
export function activeClientOptions<T extends { slug: string; active: boolean }>(brands: T[], selected: string): T[] {
  return brands.filter((b) => b.active || b.slug === selected);
}

export function callSheetState(s: Shoot): "none" | "live" | "revoked" {
  if (!s.call_sheets.length) return "none";
  return s.call_sheets.some((c) => !c.revoked) ? "live" : "revoked";
}

export interface ShootForm {
  client_slug: string;
  shoot_date: string;
  location_id: string;
  location: string;
  notes: string;
  /** Assets being shot, in order. Saved with set_shoot_assets after the shoot itself. */
  assets: PickedAsset[];
}

export const EMPTY_SHOOT_FORM: ShootForm = { client_slug: "", shoot_date: "", location_id: "", location: "", notes: "", assets: [] };

export function shootToForm(s: Shoot): ShootForm {
  return {
    client_slug: s.client_slug, shoot_date: s.shoot_date, location_id: s.location_id ?? "", location: s.location_id ? "" : s.location ?? "", notes: s.notes ?? "",
    assets: sortAssets(s.shoot_assets).map((a) => ({ clickup_task_id: a.clickup_task_id, client_slug: a.client_slug, asset_name: assetLabel(a) })),
  };
}

export interface ShootArgs {
  p_client_slug: string;
  p_shoot_date: string;
  p_location: string | null;
  p_notes: string | null;
  p_location_id: string | null;
}

/** A linked location wins over typed text (the database applies the same rule). */
export function formToShootArgs(f: ShootForm): ShootArgs {
  if (!f.client_slug) throw new Error("Pick the client the shoot is for.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.shoot_date)) throw new Error("Pick the shoot date.");
  return {
    p_client_slug: f.client_slug, p_shoot_date: f.shoot_date, p_location_id: f.location_id || null,
    p_location: f.location_id ? null : f.location.trim() || null, p_notes: f.notes.trim() || null,
  };
}

export interface BlockForm {
  label: string;
  start_time: string;
  end_time: string;
  location: string;
  notes: string;
  talent: string[];
  crew: string[];
}

export const EMPTY_BLOCK_FORM: BlockForm = { label: "", start_time: "", end_time: "", location: "", notes: "", talent: [], crew: [] };

export function blockToForm(b: ShootBlock): BlockForm {
  return {
    label: b.label, start_time: b.start_time.slice(0, 5), end_time: b.end_time.slice(0, 5), location: b.location ?? "", notes: b.notes ?? "",
    talent: b.shoot_schedule_block_talent.map((t) => t.actor_assignment_id), crew: b.shoot_schedule_block_crew.map((c) => c.crew_member_id),
  };
}

export interface BlockArgs {
  p_label: string;
  p_start_time: string;
  p_end_time: string;
  p_location: string | null;
  p_notes: string | null;
  p_actor_assignment_ids: string[];
  p_crew_member_ids: string[];
}

/** Checks a block the way the database will: a label, both times, and an end after the start. */
export function formToBlockArgs(f: BlockForm): BlockArgs {
  const label = f.label.trim();
  if (!label) throw new Error("A block label is required.");
  if (label.length > 120) throw new Error("A block label must be 120 characters or fewer.");
  if (!/^\d{2}:\d{2}$/.test(f.start_time) || !/^\d{2}:\d{2}$/.test(f.end_time)) throw new Error("A block needs both a start time and an end time.");
  if (f.end_time <= f.start_time) throw new Error("A block must end after it starts. A block that runs past midnight is entered as two blocks.");
  return { p_label: label, p_start_time: f.start_time, p_end_time: f.end_time, p_location: f.location.trim() || null, p_notes: f.notes.trim() || null, p_actor_assignment_ids: f.talent, p_crew_member_ids: f.crew };
}

// ---------------------------------------------------------------- who is free on a date (US-031)

/** One actor confirmed onto a shoot, with that shoot's client and date. */
export interface Booking {
  assignment_id: string;
  actor_id: string;
  actor_name: string;
  client_slug: string;
  shoot_id: string;
  shoot_date: string;
}

/**
 * Actors already confirmed on another shoot on `date`, keyed by actor id.
 * Advisory only, as in the old dashboard: two shoots on one day can be real,
 * so a producer sees the warning and decides. The shoot being edited never
 * counts against itself.
 */
export function busyOnDate(bookings: Booking[], date: string, excludeShootId?: string | null): Map<string, Booking> {
  const out = new Map<string, Booking>();
  if (!date) return out;
  for (const b of bookings) {
    if (b.shoot_date !== date || (excludeShootId && b.shoot_id === excludeShootId) || out.has(b.actor_id)) continue;
    out.set(b.actor_id, b);
  }
  return out;
}

/** Bookings from a loaded month: every casting confirmed onto one of the month's shoots. */
export function bookingsFromCalendar(shoots: Shoot[], castings: Casting[]): Booking[] {
  const byId = new Map(shoots.map((s) => [s.id, s]));
  return castings.flatMap((c) => {
    const s = c.shoot_id ? byId.get(c.shoot_id) : undefined;
    return s ? [{ assignment_id: c.id, actor_id: c.actor_id, actor_name: c.actors?.name ?? "Actor", client_slug: s.client_slug, shoot_id: s.id, shoot_date: s.shoot_date }] : [];
  });
}

/** "Indigo Reyes is already booked with Bearaby that day." */
export function bookingWarning(name: string, other: Booking, clientName: (slug: string) => string): string {
  return `${name} is already booked with ${clientName(other.client_slug)} that day.`;
}

// ---------------------------------------------------------------- day view (US-035)

/** A real YYYY-MM-DD, or null. */
export function parseDay(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? value : null;
}

export function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + by));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** "09:30:00" -> 570. */
export function minutesOf(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** Hours the day view's time grid covers: 7 AM to 7 PM, stretched to fit every block. */
export function dayHours(shoots: Shoot[]): { startHour: number; endHour: number } {
  let start = 7;
  let end = 19;
  for (const b of shoots.flatMap((s) => s.shoot_schedule_blocks)) {
    start = Math.min(start, Math.floor(minutesOf(b.start_time) / 60));
    end = Math.max(end, Math.ceil(minutesOf(b.end_time) / 60));
  }
  return { startHour: start, endHour: Math.min(end, 24) };
}
