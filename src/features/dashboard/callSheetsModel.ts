// Call sheets: staff page model (consolidation step 5c). One call sheet,
// merged from two: the old dashboard's per-shoot call sheet (call time, wrap
// estimate, general notes, crew, a secret link for crew and the client) and
// Goodo OS's per-talent lines (call time, wardrobe, notes for the talent, and
// staff-only rate and internal notes). The per-talent lines live in
// call_sheet_talent_entries (migration 20261110220001), one line per talent
// confirmed onto the sheet's shoot. Pure helpers only.
import { CAMERA_MOTION_OPTIONS, SHOT_LENS_MAX_LENGTH, SHOT_SUPPORT_OPTIONS, type ShotTechnicalFields } from "@/lib/shotTechnicalFields";
import { publicLinkUrl } from "@/features/public-links/publicLinkApi";
import { fmtDate } from "@/lib/formatters";
import { invoiceFormLink } from "./invoicesModel";
import { formatTime } from "./productionModel";

export interface TalentEntry {
  actor_assignment_id: string;
  call_time: string | null;
  wardrobe: string | null;
  talent_notes: string | null;
  rate_note: string | null;
  internal_note: string | null;
  /** US-013: "You're person 1" on the public sheet. */
  person_number?: number | null;
  updated_at: string;
}

export interface CallSheet {
  id: string;
  shoot_id: string;
  token: string;
  call_time: string | null;
  wrap_time_estimate: string | null;
  general_notes: string | null;
  /** Location details typed on the sheet (migration 20261218060001). */
  location_name: string | null;
  location_address: string | null;
  entry_instructions: string | null;
  parking_instructions: string | null;
  wifi: string | null;
  location_contact: string | null;
  nearest_hospital: string | null;
  revoked: boolean;
  created_at: string;
  updated_at: string;
  call_sheet_crew: { crew_member_id: string }[];
  call_sheet_talent_entries: TalentEntry[];
  /** US-009 to US-014. Optional so older fixtures still load. */
  call_sheet_shots?: SheetShot[];
  call_sheet_scripts?: SheetScript[];
  call_sheet_notes?: SheetNote[];
  call_sheet_role_notes?: SheetRoleNote[];
  call_sheet_talent_assets?: TalentAsset[];
  /** US-015 prop checklist. */
  call_sheet_props?: SheetProp[];
  /** US-059 draft run of show. One row per sheet (an array when the embed comes back as a list). */
  call_sheet_run_of_show?: RunOfShowRow | RunOfShowRow[] | null;
  /** US-016 gear checklist and its review mark. */
  call_sheet_gear?: SheetGear[];
  call_sheet_gear_reviews?: GearReview | GearReview[] | null;
}

export interface RunOfShowRow {
  items: unknown;
  edited: boolean;
  published: boolean;
  generated_at: string | null;
}

export interface SheetShoot {
  id: string;
  client_slug: string;
  shoot_date: string;
  location: string | null;
  location_id: string | null;
  notes: string | null;
  call_sheets: CallSheet[];
  /** Assets linked to the shoot (US-008). */
  shoot_assets?: ShootAsset[];
  /** Block starts, so the shot running order starts with the day (US-009). */
  shoot_schedule_blocks?: { start_time: string; label?: string | null; location?: string | null }[];
}

export interface ShootCasting {
  id: string;
  actor_id: string;
  shoot_id: string | null;
  stage: string;
  actors: { name: string } | null;
}

export interface CrewOption {
  id: string;
  name: string;
  role: string;
  active: boolean;
}

/** The public call sheet page. It opens on this site. */
export function callSheetUrl(token: string): string {
  return publicLinkUrl("call-sheet", token);
}

/** US-055: one talent person's own page of a call sheet. It opens on this site. */
export function talentPageUrl(token: string): string {
  return publicLinkUrl("talent", token);
}

/** The sheet shown for a shoot: the live one, else the newest revoked one. */
export function currentSheet(s: SheetShoot): CallSheet | null {
  const sorted = [...s.call_sheets].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return sorted.find((c) => !c.revoked) ?? sorted[0] ?? null;
}

/** Shoots on or after today ascending, and earlier shoots newest first. */
export function splitShoots(shoots: SheetShoot[], today: string): { upcoming: SheetShoot[]; past: SheetShoot[] } {
  const asc = [...shoots].sort((a, b) => a.shoot_date.localeCompare(b.shoot_date) || a.client_slug.localeCompare(b.client_slug));
  return { upcoming: asc.filter((s) => s.shoot_date >= today), past: asc.filter((s) => s.shoot_date < today).reverse() };
}

export interface TalentLine {
  assignmentId: string;
  name: string;
  entry: TalentEntry | null;
  /** The line's talent is no longer confirmed onto this shoot. */
  stale: boolean;
}

/**
 * One line per talent confirmed onto the shoot (with its saved entry, if any),
 * then any saved entry whose talent was since removed from the shoot, flagged
 * stale so staff can remove it.
 */
export function talentLines(sheet: CallSheet | null, shootId: string, castings: ShootCasting[]): TalentLine[] {
  const entries = new Map((sheet?.call_sheet_talent_entries ?? []).map((e) => [e.actor_assignment_id, e]));
  const confirmed = castings.filter((c) => c.shoot_id === shootId);
  const names = new Map(castings.map((c) => [c.id, c.actors?.name ?? "Unnamed actor"]));
  const lines: TalentLine[] = confirmed
    .map((c) => ({ assignmentId: c.id, name: names.get(c.id) ?? "Unnamed actor", entry: entries.get(c.id) ?? null, stale: false }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const confirmedIds = new Set(confirmed.map((c) => c.id));
  for (const e of entries.values()) {
    if (!confirmedIds.has(e.actor_assignment_id)) {
      lines.push({ assignmentId: e.actor_assignment_id, name: names.get(e.actor_assignment_id) ?? "Talent no longer on this shoot", entry: e, stale: true });
    }
  }
  return lines;
}

/**
 * The location boxes on a call sheet, typed by staff (Chloe, 2026-12-09: "no
 * point in pulling info in from the locations since we aren't able to connect
 * it to Airbnb. Just have the sections where I can put entry, address, etc.").
 * Keys match the call_sheets columns; labels match the public page.
 */
export const LOCATION_FIELDS = [
  { key: "location_name", label: "Location name", multiline: false },
  { key: "location_address", label: "Address", multiline: true },
  { key: "entry_instructions", label: "Entry / access", multiline: true },
  { key: "parking_instructions", label: "Parking", multiline: true },
  { key: "wifi", label: "Wi-Fi", multiline: false },
  { key: "location_contact", label: "On-site contact", multiline: false },
  { key: "nearest_hospital", label: "Nearest hospital", multiline: true },
] as const;

export type LocationKey = (typeof LOCATION_FIELDS)[number]["key"];

export interface SheetForm extends Record<LocationKey, string> {
  call_time: string;
  wrap_time_estimate: string;
  general_notes: string;
  crew: string[];
}

const EMPTY_LOCATION = Object.fromEntries(LOCATION_FIELDS.map((f) => [f.key, ""])) as Record<LocationKey, string>;

export const EMPTY_SHEET_FORM: SheetForm = { call_time: "", wrap_time_estimate: "", general_notes: "", crew: [], ...EMPTY_LOCATION };

export function sheetToForm(c: CallSheet): SheetForm {
  return {
    call_time: c.call_time ? c.call_time.slice(0, 5) : "",
    wrap_time_estimate: c.wrap_time_estimate ?? "",
    general_notes: c.general_notes ?? "",
    crew: c.call_sheet_crew.map((x) => x.crew_member_id),
    ...(Object.fromEntries(LOCATION_FIELDS.map((f) => [f.key, c[f.key] ?? ""])) as Record<LocationKey, string>),
  };
}

export type LocationArgs = Record<`p_${LocationKey}`, string | null>;

/** The set_call_sheet_location arguments: trimmed, blank becomes null (which clears the column). */
export function formToLocationArgs(f: SheetForm): LocationArgs {
  return Object.fromEntries(LOCATION_FIELDS.map((x) => [`p_${x.key}`, f[x.key].trim() || null])) as LocationArgs;
}

export interface SheetArgs {
  p_call_time: string | null;
  p_wrap_time_estimate: string | null;
  p_general_notes: string | null;
  p_crew_member_ids: string[];
}

export function formToSheetArgs(f: SheetForm): SheetArgs {
  if (f.call_time && !/^\d{2}:\d{2}$/.test(f.call_time)) throw new Error("Enter the call time as hours and minutes.");
  const wrap = f.wrap_time_estimate.trim();
  const notes = f.general_notes.trim();
  return { p_call_time: f.call_time || null, p_wrap_time_estimate: wrap || null, p_general_notes: notes || null, p_crew_member_ids: [...new Set(f.crew)] };
}

export interface TalentForm {
  call_time: string;
  wardrobe: string;
  talent_notes: string;
  rate_note: string;
  internal_note: string;
}

export const EMPTY_TALENT_FORM: TalentForm = { call_time: "", wardrobe: "", talent_notes: "", rate_note: "", internal_note: "" };

export function entryToForm(e: TalentEntry | null): TalentForm {
  if (!e) return EMPTY_TALENT_FORM;
  return {
    call_time: e.call_time ? e.call_time.slice(0, 5) : "",
    wardrobe: e.wardrobe ?? "",
    talent_notes: e.talent_notes ?? "",
    rate_note: e.rate_note ?? "",
    internal_note: e.internal_note ?? "",
  };
}

export interface TalentArgs {
  p_call_time: string | null;
  p_wardrobe: string | null;
  p_talent_notes: string | null;
  p_rate_note: string | null;
  p_internal_note: string | null;
}

/** Checks a talent line the way save_call_sheet_talent_entry will. */
export function formToTalentArgs(f: TalentForm): TalentArgs {
  if (f.call_time && !/^\d{2}:\d{2}$/.test(f.call_time)) throw new Error("Enter the talent call time as hours and minutes.");
  const wardrobe = f.wardrobe.trim();
  const talentNotes = f.talent_notes.trim();
  const rate = f.rate_note.trim();
  const internal = f.internal_note.trim();
  if (wardrobe.length > 500 || rate.length > 500) throw new Error("Wardrobe and rate note must be 500 characters or fewer.");
  if (talentNotes.length > 1000 || internal.length > 1000) throw new Error("Notes must be 1000 characters or fewer.");
  return { p_call_time: f.call_time || null, p_wardrobe: wardrobe || null, p_talent_notes: talentNotes || null, p_rate_note: rate || null, p_internal_note: internal || null };
}

// ------------------------------------------------------------------ live call sheet (US-009 to US-014)

/** An asset linked to the shoot (US-008). Its brief link and script hang off it. */
export interface ShootAsset {
  id: string;
  clickup_task_id: string;
  asset_name: string | null;
  client_slug: string;
  position: number;
  created_at: string;
}

export interface SheetShot extends ShotTechnicalFields {
  id: string;
  shoot_asset_id: string | null;
  position: number;
  description: string;
  est_minutes: number | null;
  got_it: boolean;
  got_it_at: string | null;
  /** The staff user who ticked it; null with got_it_at set means it was ticked on the public link. */
  got_it_by: string | null;
}

export interface SheetScript {
  shoot_asset_id: string;
  body: string;
  updated_at: string;
}

export type NoteKind = "note" | "change";

export interface SheetNote {
  id: string;
  body: string;
  kind: NoteKind;
  author: string | null;
  created_at: string;
  call_sheet_note_assets?: { shoot_asset_id: string }[];
}

export interface TaskShootNote {
  id: string;
  body: string;
  kind: NoteKind;
  author_name: string | null;
  created_at: string;
}

export type RoleKey = "director" | "production" | "camera";

/** The role sections on the public sheet (US-014), in the order they print. */
export const ROLE_SECTIONS: { key: RoleKey; label: string; checklist: string | null }[] = [
  { key: "director", label: "Director", checklist: null },
  { key: "production", label: "Production/props", checklist: null },
  { key: "camera", label: "Camera/gear", checklist: null },
];

export interface SheetRoleNote {
  role: RoleKey;
  notes: string;
  updated_at: string;
}

export interface TalentAsset {
  actor_assignment_id: string;
  shoot_asset_id: string;
}

export function assetLabel(a: Pick<ShootAsset, "asset_name"> | null | undefined): string {
  return a?.asset_name?.trim() || "Untitled asset";
}

export function talentEmail(
  shoot: SheetShoot,
  sheet: CallSheet,
  line: TalentLine,
  client: string,
  assets: ShootAsset[],
  briefTokens?: ReadonlyMap<string, string>,
  /** The person's own page (US-055). The whole call sheet link is never sent to talent: it names crew and other talent. */
  talentToken?: string | null,
): string {
  const gap = "not set yet";
  const date = fmtDate(shoot.shoot_date, gap);
  const entry = line.entry;
  const callTime = entry?.call_time || sheet.call_time;
  const briefs = (sheet.call_sheet_talent_assets ?? [])
    .filter((assignment) => assignment.actor_assignment_id === line.assignmentId)
    .map((assignment) => {
      const asset = assets.find((item) => item.id === assignment.shoot_asset_id);
      const token = asset && briefTokens?.get(asset.clickup_task_id);
      return `${assetLabel(asset)}: ${token ? publicLinkUrl("brief", token) : gap}`;
    });
  return [
    `Subject: ${client.trim() || gap} shoot details for ${date}`,
    "",
    `Hi ${line.name},`,
    "",
    "Here are your details for the shoot.",
    `Date: ${date}`,
    `Call time: ${callTime ? formatTime(callTime) : gap}`,
    `Address: ${sheet.location_address?.trim() || gap}`,
    `Client: ${client.trim() || gap}`,
    `Wardrobe: ${entry?.wardrobe?.trim() || gap}`,
    `Person number: ${entry?.person_number ?? gap}`,
    ...(briefs.length ? ["Brief links:", ...briefs] : [`Brief links: ${gap}`]),
    `Your page (stays up to date): ${sheet.revoked ? "link revoked" : talentToken ? talentPageUrl(talentToken) : gap}`,
    "",
    `Invoice (fill this out after the shoot): ${invoiceFormLink()}`,
    "",
    "Thanks!",
    "Chloe",
  ].join("\n");
}

/** Shots in running order. */
export function sortShots(shots: SheetShot[]): SheetShot[] {
  return [...shots].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

/**
 * The shot list after moving one shot `by` places (negative is up). Returns the new
 * positions (0, 1, 2 ...) for every shot whose position changed, or [] when nothing moves.
 */
export function moveShot(shots: SheetShot[], id: string, by: number): { id: string; position: number }[] {
  const list = sortShots(shots);
  const from = list.findIndex((s) => s.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= list.length || by === 0) return [];
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return list.map((s, i) => ({ id: s.id, position: i })).filter((p, i) => list[i].position !== p.position);
}

/** The same, for a drag that drops shot `id` where shot `onto` was. */
export function dropShot(shots: SheetShot[], id: string, onto: string): { id: string; position: number }[] {
  const list = sortShots(shots);
  const from = list.findIndex((s) => s.id === id);
  const to = list.findIndex((s) => s.id === onto);
  return from < 0 || to < 0 ? [] : moveShot(shots, id, to - from);
}

export interface ShotForm {
  shoot_asset_id: string;
  description: string;
  est_minutes: string;
  lens: string;
  support: string;
  camera_motion: string;
}

export const EMPTY_SHOT_FORM: ShotForm = { shoot_asset_id: "", description: "", est_minutes: "", lens: "", support: "", camera_motion: "" };

export interface ShotFields extends ShotTechnicalFields {
  shoot_asset_id: string | null;
  description: string;
  est_minutes: number | null;
}

/** Checks a shot the way the table will. */
export function formToShot(f: ShotForm): ShotFields {
  const description = f.description.trim();
  if (!description) throw new Error("Describe the shot.");
  if (description.length > 1000) throw new Error("A shot description must be 1000 characters or fewer.");
  const raw = f.est_minutes.trim();
  let est: number | null = null;
  if (raw) {
    est = Number(raw);
    if (!Number.isInteger(est) || est < 0 || est > 1440) throw new Error("Enter the time estimate as whole minutes.");
  }
  const lens = f.lens.trim();
  if (lens.length > SHOT_LENS_MAX_LENGTH) throw new Error(`Enter a lens of ${SHOT_LENS_MAX_LENGTH} characters or fewer.`);
  if (f.support && !SHOT_SUPPORT_OPTIONS.some((o) => o.value === f.support)) throw new Error("Select a camera support.");
  if (f.camera_motion && !CAMERA_MOTION_OPTIONS.some((o) => o.value === f.camera_motion)) throw new Error("Select a camera motion.");
  return {
    shoot_asset_id: f.shoot_asset_id || null,
    description,
    est_minutes: est,
    lens: lens || null,
    support: f.support || null,
    camera_motion: f.camera_motion || null,
  };
}

/** Planned start of each shot ("HH:MM"), from the first block's start or the call time, adding each estimate. */
export function shotStarts(shots: SheetShot[], blockStarts: string[], callTime: string | null): Map<string, string> {
  const toMin = (t: string | null | undefined) => {
    const m = t ? /^(\d{2}):(\d{2})/.exec(t) : null;
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const first = blockStarts.map(toMin).filter((n): n is number => n !== null).sort((a, b) => a - b)[0];
  let at = first ?? toMin(callTime);
  const out = new Map<string, string>();
  if (at === null) return out;
  for (const s of sortShots(shots)) {
    out.set(s.id, `${String(Math.floor(at / 60) % 24).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`);
    at += Math.max(0, s.est_minutes ?? 0);
  }
  return out;
}

/** "Got it by Chloe at 10:42 AM" for staff ticks, "Got it on the link at ..." for crew ticks. */
export function gotItBy(s: Pick<SheetShot, "got_it" | "got_it_at" | "got_it_by">, names: Map<string, string>, fmt: (iso: string) => string): string {
  if (!s.got_it || !s.got_it_at) return "";
  const who = s.got_it_by ? names.get(s.got_it_by) ?? "a staff member" : null;
  return who ? `Got it by ${who}, ${fmt(s.got_it_at)}` : `Got it on the shared link, ${fmt(s.got_it_at)}`;
}

/** Person number from the talent box: blank is none, else a whole number 1 to 99. */
export function parsePersonNumber(v: string): number | null {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1 || n > 99) throw new Error("The person number must be a whole number from 1 to 99.");
  return n;
}

// ------------------------------------------------------------------ prop checklist (US-015)

export type PropSourcing = "shipped_to_studio" | "buy_in_person";

export const SOURCING_OPTIONS: { value: PropSourcing; label: string }[] = [
  { value: "shipped_to_studio", label: "Shipped to studio" },
  { value: "buy_in_person", label: "Buy in person" },
];

export interface SheetProp {
  id: string;
  shoot_asset_id: string | null;
  item: string;
  quantity: number;
  sourcing: PropSourcing | null;
  have_it: boolean;
  prop_id: string | null;
  origin: "ai" | "staff";
  edited: boolean;
  position: number;
  /** US-057: from the studio inventory match, or a person. Optional so older fixtures still load. */
  stock_status?: "have_it" | "need_to_buy" | null;
  stock_overridden?: boolean;
  buy_link?: string | null;
  purchased_on?: string | null;
  return_by?: string | null;
  return_needed?: boolean;
}

export function sortProps(props: SheetProp[]): SheetProp[] {
  return [...props].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

/** "Do we have everything?": green only when every prop is checked; otherwise what is missing. */
export function propsStatus(props: SheetProp[]): { ready: boolean; missing: string[] } {
  const missing = sortProps(props).filter((p) => !p.have_it).map((p) => (p.quantity > 1 ? `${p.quantity} x ${p.item}` : p.item));
  return { ready: props.length > 0 && missing.length === 0, missing };
}

/** Checks a prop line the way the table will. */
export function formToProp(item: string, quantity: string): { item: string; quantity: number } {
  const name = item.replace(/\s+/g, " ").trim();
  if (!name) throw new Error("Name the prop.");
  if (name.length > 300) throw new Error("A prop name must be 300 characters or fewer.");
  const q = quantity.trim() ? Number(quantity) : 1;
  if (!Number.isInteger(q) || q < 1 || q > 999) throw new Error("The quantity must be a whole number from 1 to 999.");
  return { item: name, quantity: q };
}

// ------------------------------------------------------------------ gear checklist (US-016)

export interface SheetGear {
  id: string;
  item: string;
  quantity: number;
  category: string | null;
  packed: boolean;
  origin: "ai" | "staff";
  edited: boolean;
  position: number;
}

export interface GearReview {
  reviewed_by: string | null;
  reviewed_at: string;
}

export function sortGear(gear: SheetGear[]): SheetGear[] {
  return [...gear].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

/** PostgREST returns a one-to-one embed as an object, an array or null; this always gives the row or null. */
export function gearReviewOf(sheet: { call_sheet_gear_reviews?: GearReview | GearReview[] | null }): GearReview | null {
  const r = sheet.call_sheet_gear_reviews;
  return Array.isArray(r) ? r[0] ?? null : r ?? null;
}
