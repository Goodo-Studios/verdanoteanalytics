// Creator and actor rosters (consolidation step 5b, port of the old dashboard's
// Creators and Actors pages). Rows come from dashboard_creators and actors
// (migration 20261101000001, staff-only row rules). Pure helpers only: the
// filters, sort and paging of the list pages and the form parsing of the
// detail pages, ported from the old dashboard's src/lib/creatorFilters.ts,
// creatorForm.ts and actorForm.ts.

/** The 16 canonical creator categories, in display order (old creatorCategories.ts). */
export const CREATOR_CATEGORIES = [
  "Food/Beverage", "Apparel/Jewelry", "Health & Wellness", "Tech", "SaaS/Apps", "Home", "Kids/Babies",
  "Beauty", "Haircare", "Skincare", "Pet", "Dog", "Cat", "Couples", "Outdoor", "Travel",
] as const;

export const PAGE_SIZE = 50;

export interface RosterCreator {
  id: string;
  name: string;
  email: string | null;
  gender: string | null;
  scale: number | null;
  categories: string[];
  age_range: string[];
  location: string | null;
  trialed: boolean;
  do_not_use_again: boolean;
  categories_needs_review: boolean;
  source: string;
  headshot_path: string | null;
  created_at: string;
}

export const ROSTER_CREATOR_COLUMNS =
  "id, name, email, gender, scale, categories, age_range, location, trialed, do_not_use_again, categories_needs_review, source, headshot_path, created_at";

export interface CreatorRecord extends RosterCreator {
  website: string | null;
  portfolio_url: string | null;
  shipping_address: string | null;
  contact_notes: string | null;
  /** The name on the creator's contract (US-049). */
  legal_name: string | null;
  /** The LLC the creator contracts through, when there is one (US-049). */
  llc_name: string | null;
  alcohol_ok: boolean;
  cbd_ok: boolean;
  thc_ok: boolean;
  family_inclusive_ok: boolean;
  import_notes: string | null;
  updated_at: string;
}

export const CREATOR_RECORD_COLUMNS = `${ROSTER_CREATOR_COLUMNS}, website, portfolio_url, shipping_address, contact_notes, legal_name, llc_name, alcohol_ok, cbd_ok, thc_ok, family_inclusive_ok, import_notes, updated_at`;

// --------------------------------------------------------------- list filters

export type CreatorSort = "name" | "scale" | "gender" | "age" | "location" | "newest";
const CREATOR_SORTS: CreatorSort[] = ["name", "scale", "gender", "age", "location", "newest"];

export interface CreatorFilters {
  search: string;
  category: string;
  minScale: number | null;
  gender: string;
  showDoNotUse: boolean;
  trialedOnly: boolean;
  needsReviewOnly: boolean;
  /** Plays any of these age bands. Empty is any age. */
  ageBands: string[];
  /** Missing-profile worklist: every ticked gap must be missing. */
  gaps: RosterGap[];
  sort: CreatorSort;
  dir: SortDir;
  page: number;
}

export const DEFAULT_CREATOR_FILTERS: CreatorFilters = {
  search: "", category: "", minScale: null, gender: "", showDoNotUse: false, trialedOnly: false, needsReviewOnly: false, ageBands: [], gaps: [],
  sort: "name", dir: "asc", page: 1,
};

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Filters live in the address so a filtered list can be shared and survives a reload. */
export function creatorFiltersFromParams(p: URLSearchParams): CreatorFilters {
  const scale = Number(p.get("scale"));
  const page = Number(p.get("page"));
  return {
    search: p.get("q") ?? "",
    category: p.get("category") ?? "",
    minScale: Number.isInteger(scale) && scale >= 1 && scale <= 5 ? scale : null,
    gender: p.get("gender") ?? "",
    showDoNotUse: p.get("dnu") === "1",
    trialedOnly: p.get("trialed") === "1",
    needsReviewOnly: p.get("review") === "1",
    ageBands: ageBandsFromParam(p.get("age")),
    gaps: gapsFromParam(p.get("gap")),
    ...sortFromParams(p, CREATOR_SORTS, CREATOR_SORT_DIRS),
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

export function creatorFiltersToParams(f: CreatorFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.search.trim()) p.set("q", f.search);
  if (f.category) p.set("category", f.category);
  if (f.minScale !== null) p.set("scale", String(f.minScale));
  if (f.gender) p.set("gender", f.gender);
  if (f.showDoNotUse) p.set("dnu", "1");
  if (f.trialedOnly) p.set("trialed", "1");
  if (f.needsReviewOnly) p.set("review", "1");
  writeShared(p, f, CREATOR_SORT_DIRS);
  if (f.page > 1) p.set("page", String(f.page));
  return p;
}

/** Every filter must pass. Search matches name, email, location and categories. */
export function filterCreators<T extends RosterCreator>(rows: T[], f: CreatorFilters, ctx: GapContext = {}): T[] {
  const q = norm(f.search);
  const category = norm(f.category);
  const gender = norm(f.gender);
  return rows.filter((c) => {
    if (!f.showDoNotUse && c.do_not_use_again) return false;
    if (f.minScale !== null && (c.scale === null || c.scale < f.minScale)) return false;
    if (f.trialedOnly && !c.trialed) return false;
    if (f.needsReviewOnly && !c.categories_needs_review) return false;
    if (gender && norm(c.gender) !== gender) return false;
    if (category && !c.categories.some((x) => norm(x) === category)) return false;
    if (!matchesAgeBands(c.age_range, f.ageBands ?? [])) return false;
    if (!passesGaps(c, f.gaps ?? [], ctx)) return false;
    if (q) {
      const hay = [c.name, c.email, c.location, ...c.categories].map(norm).join(" ");
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function sortCreators<T extends RosterCreator>(rows: T[], sort: CreatorSort, dir: SortDir = CREATOR_SORT_DIRS[sort]): T[] {
  const value = (c: T): string | number | null => {
    switch (sort) {
      case "scale": return c.scale;
      case "gender": return blankNull(c.gender);
      case "age": return blankNull(c.age_range[0]);
      case "location": return blankNull(c.location);
      case "newest": return c.created_at;
      default: return c.name;
    }
  };
  return sortBy(rows, value, dir);
}

export interface Paged<T> {
  rows: T[];
  page: number;
  pages: number;
  total: number;
}

/** A page past the end shows the last page instead of an empty table. */
export function paginate<T>(rows: T[], page: number, size = PAGE_SIZE): Paged<T> {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { rows: rows.slice((p - 1) * size, p * size), page: p, pages, total: rows.length };
}

/** Distinct genders present on the roster, for the filter menu. */
export function genderOptions(rows: { gender: string | null }[]): string[] {
  const seen = new Map<string, string>();
  for (const r of rows) {
    const g = (r.gender ?? "").trim();
    if (g && !seen.has(g.toLowerCase())) seen.set(g.toLowerCase(), g);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// --------------------------------------------------------------- forms

export function parseList(s: string): string[] {
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

export function blankToNull(s: string): string | null {
  const t = s.trim();
  return t ? t : null;
}

/** Categories outside the canonical 16 (imported free text) are kept, and shown apart. */
export function splitCategories(values: string[]): { canonical: string[]; legacy: string[] } {
  const canon = new Set<string>(CREATOR_CATEGORIES);
  return { canonical: values.filter((v) => canon.has(v)), legacy: values.filter((v) => !canon.has(v)) };
}

export interface CreatorForm {
  name: string;
  email: string;
  website: string;
  portfolio_url: string;
  gender: string;
  scale: string;
  categories: string[];
  age_range: string;
  location: string;
  shipping_address: string;
  contact_notes: string;
  legal_name: string;
  llc_name: string;
  trialed: boolean;
  do_not_use_again: boolean;
  alcohol_ok: boolean;
  cbd_ok: boolean;
  thc_ok: boolean;
  family_inclusive_ok: boolean;
}

export function creatorToForm(c: CreatorRecord): CreatorForm {
  return {
    name: c.name, email: c.email ?? "", website: c.website ?? "", portfolio_url: c.portfolio_url ?? "", gender: c.gender ?? "",
    scale: c.scale === null ? "" : String(c.scale), categories: [...c.categories], age_range: c.age_range.join(", "),
    location: c.location ?? "", shipping_address: c.shipping_address ?? "", contact_notes: c.contact_notes ?? "",
    legal_name: c.legal_name ?? "", llc_name: c.llc_name ?? "",
    trialed: c.trialed, do_not_use_again: c.do_not_use_again, alcohol_ok: c.alcohol_ok, cbd_ok: c.cbd_ok, thc_ok: c.thc_ok,
    family_inclusive_ok: c.family_inclusive_ok,
  };
}

export type CreatorPatch = Omit<CreatorForm, "email" | "website" | "portfolio_url" | "gender" | "scale" | "age_range" | "location" | "shipping_address" | "contact_notes" | "legal_name" | "llc_name"> & {
  email: string | null;
  website: string | null;
  portfolio_url: string | null;
  gender: string | null;
  scale: number | null;
  age_range: string[];
  location: string | null;
  shipping_address: string | null;
  contact_notes: string | null;
  legal_name: string | null;
  llc_name: string | null;
};

/** Form values to a row patch, or an error message. A name is required; scale is 1 to 5 or blank. */
export function creatorFormToPatch(f: CreatorForm): { patch: CreatorPatch } | { error: string } {
  const name = f.name.trim();
  if (!name) return { error: "A name is required." };
  let scale: number | null = null;
  if (f.scale.trim()) {
    const n = Number(f.scale);
    if (!Number.isInteger(n) || n < 1 || n > 5) return { error: "Scale is a whole number from 1 to 5." };
    scale = n;
  }
  return {
    patch: {
      name, email: blankToNull(f.email), website: blankToNull(f.website), portfolio_url: blankToNull(f.portfolio_url),
      gender: blankToNull(f.gender), scale, categories: [...f.categories], age_range: parseList(f.age_range),
      location: blankToNull(f.location), shipping_address: blankToNull(f.shipping_address), contact_notes: blankToNull(f.contact_notes),
      legal_name: blankToNull(f.legal_name), llc_name: blankToNull(f.llc_name),
      trialed: f.trialed, do_not_use_again: f.do_not_use_again, alcohol_ok: f.alcohol_ok, cbd_ok: f.cbd_ok, thc_ok: f.thc_ok,
      family_inclusive_ok: f.family_inclusive_ok,
    },
  };
}

/** Only http(s) links are opened; a bare domain gets https. Anything else is not linked. */
export function safeHref(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith("//")) return null;
  return `https://${v}`;
}

// --------------------------------------------------------------- actors
//
// Actors are the production talent roster (actors table). Their bookings on a
// client (actor_assignments, the casting board) move with step 5c; the actor
// page only lists them.

export interface RosterActor {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  gender: string | null;
  age_range: string[];
  skills: string[];
  dog_owner: boolean | null;
  kids_in_videos: string | null;
  do_not_use_again: boolean;
  headshot_path: string | null;
  source: string;
  created_at: string;
}

export const ROSTER_ACTOR_COLUMNS =
  "id, name, email, phone, gender, age_range, skills, dog_owner, kids_in_videos, do_not_use_again, headshot_path, source, created_at";

export interface ActorRecord extends RosterActor {
  notes: string | null;
  social_url: string | null;
  additional_social_url: string | null;
  import_notes: string | null;
  updated_at: string;
}

export const ACTOR_RECORD_COLUMNS = `${ROSTER_ACTOR_COLUMNS}, notes, social_url, additional_social_url, import_notes, updated_at`;

/** actor_assignments.stage in casting order (old dashboard src/lib/casting.ts). */
export const ACTOR_STAGES = [
  { value: "sourced", label: "Sourced" },
  { value: "outreach_sent", label: "Outreach Sent" },
  { value: "interested", label: "Interested" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "client_approved", label: "Client Approved" },
  { value: "booked", label: "Booked" },
  { value: "shooting", label: "Shooting" },
  { value: "wrapped", label: "Wrapped" },
  { value: "declined", label: "Declined" },
  { value: "passed", label: "Passed" },
] as const;

export function actorStageLabel(stage: string): string {
  return ACTOR_STAGES.find((s) => s.value === stage)?.label ?? stage;
}

export type ActorSort = "name" | "gender" | "age" | "newest";
const ACTOR_SORTS: ActorSort[] = ["name", "gender", "age", "newest"];
export type DogFilter = "" | "yes" | "no";

export interface ActorFilters {
  search: string;
  gender: string;
  skill: string;
  dog: DogFilter;
  showDoNotUse: boolean;
  /** Plays any of these age bands. Empty is any age. */
  ageBands: string[];
  /** Missing-profile worklist: every ticked gap must be missing. */
  gaps: RosterGap[];
  sort: ActorSort;
  dir: SortDir;
  page: number;
}

export const DEFAULT_ACTOR_FILTERS: ActorFilters = {
  search: "", gender: "", skill: "", dog: "", showDoNotUse: false, ageBands: [], gaps: [], sort: "name", dir: "asc", page: 1,
};

export function actorFiltersFromParams(p: URLSearchParams): ActorFilters {
  const page = Number(p.get("page"));
  const dog = p.get("dog");
  return {
    search: p.get("q") ?? "",
    gender: p.get("gender") ?? "",
    skill: p.get("skill") ?? "",
    dog: dog === "yes" || dog === "no" ? dog : "",
    showDoNotUse: p.get("dnu") === "1",
    ageBands: ageBandsFromParam(p.get("age")),
    gaps: gapsFromParam(p.get("gap")),
    ...sortFromParams(p, ACTOR_SORTS, ACTOR_SORT_DIRS),
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

export function actorFiltersToParams(f: ActorFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.search.trim()) p.set("q", f.search);
  if (f.gender) p.set("gender", f.gender);
  if (f.skill) p.set("skill", f.skill);
  if (f.dog) p.set("dog", f.dog);
  if (f.showDoNotUse) p.set("dnu", "1");
  writeShared(p, f, ACTOR_SORT_DIRS);
  if (f.page > 1) p.set("page", String(f.page));
  return p;
}

/** Search matches name, email, phone and skills. An unknown dog answer fails both yes and no. */
export function filterActors<T extends RosterActor>(rows: T[], f: ActorFilters, ctx: GapContext = {}): T[] {
  const q = norm(f.search);
  const gender = norm(f.gender);
  const skill = norm(f.skill);
  return rows.filter((a) => {
    if (!f.showDoNotUse && a.do_not_use_again) return false;
    if (gender && norm(a.gender) !== gender) return false;
    if (skill && !a.skills.some((s) => norm(s) === skill)) return false;
    if (f.dog === "yes" && a.dog_owner !== true) return false;
    if (f.dog === "no" && a.dog_owner !== false) return false;
    if (!matchesAgeBands(a.age_range, f.ageBands ?? [])) return false;
    if (!passesGaps(a, f.gaps ?? [], ctx)) return false;
    if (q) {
      const hay = [a.name, a.email, a.phone, ...a.skills].map(norm).join(" ");
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function sortActors<T extends RosterActor>(rows: T[], sort: ActorSort, dir: SortDir = ACTOR_SORT_DIRS[sort]): T[] {
  const value = (a: T): string | null => {
    switch (sort) {
      case "gender": return blankNull(a.gender);
      case "age": return blankNull(a.age_range[0]);
      case "newest": return a.created_at;
      default: return a.name;
    }
  };
  return sortBy(rows, value, dir);
}

/** Distinct skills across the roster, for the filter menu. */
export function skillOptions(rows: { skills: string[] }[]): string[] {
  const seen = new Map<string, string>();
  for (const r of rows) for (const s of r.skills) {
    const t = s.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export interface ActorForm {
  name: string;
  email: string;
  phone: string;
  gender: string;
  age_range: string;
  skills: string;
  dog_owner: "" | "yes" | "no";
  kids_in_videos: string;
  social_url: string;
  additional_social_url: string;
  notes: string;
  do_not_use_again: boolean;
}

export function actorToForm(a: ActorRecord): ActorForm {
  return {
    name: a.name, email: a.email ?? "", phone: a.phone ?? "", gender: a.gender ?? "", age_range: a.age_range.join(", "),
    skills: a.skills.join(", "), dog_owner: a.dog_owner === null ? "" : a.dog_owner ? "yes" : "no",
    kids_in_videos: a.kids_in_videos ?? "", social_url: a.social_url ?? "", additional_social_url: a.additional_social_url ?? "",
    notes: a.notes ?? "", do_not_use_again: a.do_not_use_again,
  };
}

export interface ActorPatch {
  name: string;
  email: string | null;
  phone: string | null;
  gender: string | null;
  age_range: string[];
  skills: string[];
  dog_owner: boolean | null;
  kids_in_videos: string | null;
  social_url: string | null;
  additional_social_url: string | null;
  notes: string | null;
  do_not_use_again: boolean;
}

export function actorFormToPatch(f: ActorForm): { patch: ActorPatch } | { error: string } {
  const name = f.name.trim();
  if (!name) return { error: "A name is required." };
  return {
    patch: {
      name, email: blankToNull(f.email), phone: blankToNull(f.phone), gender: blankToNull(f.gender), age_range: parseList(f.age_range),
      skills: parseList(f.skills), dog_owner: f.dog_owner === "" ? null : f.dog_owner === "yes", kids_in_videos: blankToNull(f.kids_in_videos),
      social_url: blankToNull(f.social_url), additional_social_url: blankToNull(f.additional_social_url), notes: blankToNull(f.notes),
      do_not_use_again: f.do_not_use_again,
    },
  };
}

// --------------------------------------------------------------- shared list helpers (US-034)
//
// Age bands, profile gaps, column sort and bulk-action summaries for both
// rosters, ported from the old dashboard's ageBandFilter.ts, actorFilters.ts
// and creatorsBulkActions.ts.

export type SortDir = "asc" | "desc";

/** The direction a column starts in when first chosen. Scale and newest start highest or newest first. */
export const CREATOR_SORT_DIRS: Record<CreatorSort, SortDir> = { name: "asc", scale: "desc", gender: "asc", age: "asc", location: "asc", newest: "desc" };
export const ACTOR_SORT_DIRS: Record<ActorSort, SortDir> = { name: "asc", gender: "asc", age: "asc", newest: "desc" };

function sortFromParams<S extends string>(p: URLSearchParams, keys: S[], dirs: Record<S, SortDir>): { sort: S; dir: SortDir } {
  const raw = p.get("sort") ?? "";
  const sort = (keys as string[]).includes(raw) ? (raw as S) : keys[0];
  const d = p.get("dir");
  return { sort, dir: d === "asc" || d === "desc" ? d : dirs[sort] };
}

function writeShared<S extends string>(
  p: URLSearchParams,
  f: { ageBands: string[]; gaps: RosterGap[]; sort: S; dir: SortDir },
  dirs: Record<S, SortDir>,
) {
  const age = normalizeAgeBands(f.ageBands ?? []);
  if (age.length) p.set("age", age.join(","));
  if (f.gaps?.length) p.set("gap", ROSTER_GAPS.filter((g) => f.gaps.includes(g)).join(","));
  if (f.sort !== "name") p.set("sort", f.sort);
  if (f.dir !== dirs[f.sort]) p.set("dir", f.dir);
}

/** A header click: the active column flips direction, another column starts at its own default. */
export function nextSort<S extends string>(current: { sort: S; dir: SortDir }, clicked: S, dirs: Record<S, SortDir>): { sort: S; dir: SortDir } {
  if (current.sort === clicked) return { sort: clicked, dir: current.dir === "asc" ? "desc" : "asc" };
  return { sort: clicked, dir: dirs[clicked] };
}

function blankNull(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t ? t : null;
}

/** Sorts by one value. A missing value sorts last in both directions; ties fall back to name. */
function sortBy<T extends { name: string }>(rows: T[], value: (r: T) => string | number | null, dir: SortDir): T[] {
  const cmp = (a: string | number, b: string | number) =>
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "base" });
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  return [...rows].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    let c = 0;
    if (va === null && vb === null) c = 0;
    else if (va === null) c = 1;
    else if (vb === null) c = -1;
    else c = dir === "asc" ? cmp(va, vb) : -cmp(va, vb);
    return c || byName(a, b);
  });
}

// ---- age bands. age_range is free text[]; one person can read as several bands.

/**
 * One spelling per band: spaces collapsed and trimmed, and any hyphen or en/em
 * dash between two parts written as a plain "-" with no spaces, so the typed
 * "45 - 55" and "45-55" (or the same with an en dash) are one band.
 */
export function cleanAgeBand(v: string): string {
  return v.replace(/\s*[-\u2013\u2014]\s*/g, "-").replace(/\s+/g, " ").trim();
}
const bandKey = (v: string) => cleanAgeBand(v).toLowerCase();

/** Trimmed, deduped case-insensitively (first spelling wins), in natural order. */
export function normalizeAgeBands(bands: string[]): string[] {
  const byKey = new Map<string, string>();
  for (const raw of bands) {
    const label = cleanAgeBand(raw);
    if (label && !byKey.has(bandKey(label))) byKey.set(bandKey(label), label);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }));
}

function ageBandsFromParam(raw: string | null): string[] {
  return raw ? normalizeAgeBands(raw.split(",")) : [];
}

/** True when the person plays ANY selected band. No selection matches everyone. */
export function matchesAgeBands(ageRange: string[], selected: string[]): boolean {
  if (!selected.length) return true;
  const wanted = new Set(selected.map(bandKey));
  return ageRange.some((b) => wanted.has(bandKey(b)));
}

/** Distinct bands on the roster, for the filter menu. */
export function ageBandOptions(rows: { age_range: string[] }[]): string[] {
  return normalizeAgeBands(rows.flatMap((r) => r.age_range));
}

export function toggleAgeBand(selected: string[], band: string, on: boolean): string[] {
  const rest = selected.filter((b) => bandKey(b) !== bandKey(band));
  return normalizeAgeBands(on ? [...rest, band] : rest);
}

export function ageBandSummary(selected: string[]): string {
  if (!selected.length) return "Any age";
  if (selected.length <= 2) return `Ages: ${selected.join(", ")}`;
  return `Ages (${selected.length})`;
}

// ---- profile gaps

export const ROSTER_GAPS = ["headshot", "video", "email"] as const;
export type RosterGap = (typeof ROSTER_GAPS)[number];
export const ROSTER_GAP_LABELS: Record<RosterGap, string> = { headshot: "No headshot", video: "No video", email: "No email" };

function gapsFromParam(raw: string | null): RosterGap[] {
  const parts = (raw ?? "").split(",").map((x) => x.trim());
  return ROSTER_GAPS.filter((g) => parts.includes(g));
}

/**
 * withVideo: ids that have at least one video. Until it has loaded (undefined
 * or null), the video gap narrows nothing rather than calling everyone videoless.
 */
export interface GapContext {
  withVideo?: ReadonlySet<string> | null;
}

function passesGaps(r: { id: string; email: string | null; headshot_path: string | null }, gaps: RosterGap[], ctx: GapContext): boolean {
  for (const g of gaps) {
    if (g === "headshot" && r.headshot_path) return false;
    if (g === "email" && (r.email ?? "").trim()) return false;
    if (g === "video" && ctx.withVideo && ctx.withVideo.has(r.id)) return false;
  }
  return true;
}

// ---- bulk actions

/** Splits a selection into people to add and people already on the client. */
export function splitForBrand(ids: string[], alreadyOn: Iterable<string>): { add: string[]; skip: string[] } {
  const on = new Set(alreadyOn);
  const unique = [...new Set(ids)];
  return { add: unique.filter((id) => !on.has(id)), skip: unique.filter((id) => on.has(id)) };
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export function addToBrandSummary(added: number, skipped: number, noun: "actor" | "creator", brandName: string): string {
  const head = `Added ${plural(added, noun)} to ${brandName}.`;
  return skipped ? `${head} Skipped ${skipped} already there.` : head;
}

/** Names every person the write did not change, so staff know who to retry. */
export function doNotUseSummary(targets: { id: string; name: string }[], updatedIds: string[], noun: "actor" | "creator"): string {
  const done = new Set(updatedIds);
  const failed = targets.filter((t) => !done.has(t.id));
  const ok = targets.length - failed.length;
  if (!failed.length) return `Marked ${plural(ok, noun)} do not use.`;
  const names = failed.map((f) => f.name).join(", ");
  if (!ok) return `Could not mark ${failed.length === 1 ? `the selected ${noun}` : `any of the ${failed.length} selected ${noun}s`}: ${names}.`;
  return `Marked ${ok} of ${targets.length} ${noun}s do not use. Not changed: ${names}.`;
}
