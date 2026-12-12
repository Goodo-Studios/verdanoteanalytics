// Reads and writes for the Creators and Actors pages (step 5b). Every call runs
// as the signed-in user, so the staff-only row rules on the dashboard tables
// (migration 20261101000003) and the staff-only storage policies on the media
// buckets (migration 20261101000004) decide what comes back. Media is shown
// through signed links that expire after an hour.
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, PAGE_SIZE } from "@/lib/pagedSelect";
import { DashboardError, db, unwrap, unwrapOne } from "./api";
import {
  ACTOR_RECORD_COLUMNS,
  CREATOR_RECORD_COLUMNS,
  ROSTER_ACTOR_COLUMNS,
  ROSTER_CREATOR_COLUMNS,
  type ActorPatch,
  type ActorRecord,
  type CreatorPatch,
  type CreatorRecord,
  type RosterActor,
  type RosterCreator,
  splitForBrand,
} from "./rosterModel";

const SIGNED_SECONDS = 3600;

/** PostgREST caps a response at 1000 rows; the roster is bigger, so read it in pages. */
export async function loadAll<T>(table: string, columns: string, orderBy: string): Promise<T[]> {
  return fetchAllPages<T>((from, to) => unwrap(db.from(table).select<T[]>(columns).order(orderBy).order("id").range(from, to)), PAGE_SIZE);
}

/** path -> signed link for the objects that exist and the caller may read. */
export async function signedUrls(bucket: string, paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(paths.filter((p): p is string => !!p))];
  const out = new Map<string, string>();
  if (!wanted.length) return out;
  const { data, error } = await supabase.storage.from(bucket).createSignedUrls(wanted, SIGNED_SECONDS);
  if (error) return out;
  for (const item of data ?? []) {
    if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl);
  }
  return out;
}

export interface RosterAssignment {
  id: string;
  creator_id: string;
  client_slug: string;
  stage: string;
}

export async function loadCreatorRoster(): Promise<{ creators: RosterCreator[]; assignments: RosterAssignment[]; withVideo: Set<string> }> {
  const [creators, assignments, videos] = await Promise.all([
    loadAll<RosterCreator>("dashboard_creators", ROSTER_CREATOR_COLUMNS, "name"),
    loadAll<RosterAssignment>("creator_assignments", "id, creator_id, client_slug, stage", "client_slug"),
    loadAll<{ creator_id: string }>("creator_videos", "creator_id", "creator_id"),
  ]);
  return { creators, assignments, withVideo: new Set(videos.map((v) => v.creator_id)) };
}

export interface CreatorBrandRow {
  id: string;
  client_slug: string;
  stage: string;
  next_follow_up_at: string | null;
  clients: { name: string } | null;
}
export interface CreatorVideo {
  id: string;
  storage_path: string;
  thumbnail_path: string | null;
  title: string | null;
  format: string | null;
  sort_order: number;
}
export interface CreatorPhoto {
  id: string;
  storage_path: string;
  category?: string;
  caption?: string | null;
  label?: string | null;
  sort_order?: number;
}
export interface CreatorDetail {
  creator: CreatorRecord | null;
  brands: CreatorBrandRow[];
  videos: CreatorVideo[];
  photos: CreatorPhoto[];
  locations: CreatorPhoto[];
  links: Map<string, string>;
}

/** One creator with their brands and media. links maps a storage path to its signed link. */
export async function loadCreatorDetail(id: string): Promise<CreatorDetail> {
  const [creator, brands, videos, photos, locations] = await Promise.all([
    unwrapOne(db.from("dashboard_creators").select<CreatorRecord[]>(CREATOR_RECORD_COLUMNS).eq("id", id).maybeSingle()),
    unwrap(db.from("creator_assignments").select<CreatorBrandRow[]>("id, client_slug, stage, next_follow_up_at, clients(name)").eq("creator_id", id).order("client_slug")),
    unwrap(db.from("creator_videos").select<CreatorVideo[]>("id, storage_path, thumbnail_path, title, format, sort_order").eq("creator_id", id).order("sort_order")),
    unwrap(db.from("creator_photos").select<CreatorPhoto[]>("id, storage_path, category, caption, sort_order").eq("creator_id", id).order("sort_order").order("created_at")),
    unwrap(db.from("creator_filming_locations").select<CreatorPhoto[]>("id, storage_path, label, sort_order").eq("creator_id", id).order("sort_order").order("created_at")),
  ]);
  const [heads, vids, pics, locs] = await Promise.all([
    signedUrls("creator-headshots", [creator?.headshot_path, ...videos.map((v) => v.thumbnail_path)]),
    signedUrls("creator-videos", videos.map((v) => v.storage_path)),
    signedUrls("creator-family-pet-photos", photos.map((p) => p.storage_path)),
    signedUrls("creator-filming-locations", locations.map((p) => p.storage_path)),
  ]);
  return { creator, brands, videos, photos, locations, links: new Map([...heads, ...vids, ...pics, ...locs]) };
}

/** dashboard_creators has no updated_at trigger, so the write sets it. A write that matched no row is an error. */
export async function saveCreator(id: string, patch: CreatorPatch): Promise<void> {
  const row = await unwrapOne(
    db.from("dashboard_creators").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("id").maybeSingle(),
  );
  if (!row) throw new DashboardError({ message: "That creator no longer exists or cannot be changed." });
}

/** A creator added by hand. Returns the new id. */
export async function createCreator(name: string, email: string | null): Promise<string> {
  const row = await unwrapOne(
    db.from("dashboard_creators").insert<{ id: string }[]>({ name, email, source: "manual" }).select("id").maybeSingle(),
  );
  if (!row) throw new DashboardError({ message: "The creator was not added." });
  return row.id;
}

// --------------------------------------------------------------- actors

export interface ActorCasting {
  id: string;
  actor_id: string;
  client_slug: string;
  stage: string;
}

export async function loadActorRoster(): Promise<{ actors: RosterActor[]; castings: ActorCasting[]; withVideo: Set<string> }> {
  const [actors, castings, videos] = await Promise.all([
    loadAll<RosterActor>("actors", ROSTER_ACTOR_COLUMNS, "name"),
    loadAll<ActorCasting>("actor_assignments", "id, actor_id, client_slug, stage", "client_slug"),
    loadAll<{ actor_id: string }>("actor_videos", "actor_id", "actor_id"),
  ]);
  return { actors, castings, withVideo: new Set(videos.map((v) => v.actor_id)) };
}

export interface ActorCastingRow {
  id: string;
  client_slug: string;
  stage: string;
  scheduled_shoot_date: string | null;
  shoot_location: string | null;
  clients: { name: string } | null;
}
export interface ActorVideo {
  id: string;
  storage_path: string;
  thumbnail_path: string | null;
  title: string | null;
  sort_order: number;
}
export interface ActorDetail {
  actor: ActorRecord | null;
  castings: ActorCastingRow[];
  videos: ActorVideo[];
  photos: CreatorPhoto[];
  links: Map<string, string>;
}

/** One actor with their castings and media. links maps a storage path to its signed link. */
export async function loadActorDetail(id: string): Promise<ActorDetail> {
  const [actor, castings, videos, photos] = await Promise.all([
    unwrapOne(db.from("actors").select<ActorRecord[]>(ACTOR_RECORD_COLUMNS).eq("id", id).maybeSingle()),
    unwrap(db.from("actor_assignments").select<ActorCastingRow[]>("id, client_slug, stage, scheduled_shoot_date, shoot_location, clients(name)").eq("actor_id", id).order("client_slug")),
    unwrap(db.from("actor_videos").select<ActorVideo[]>("id, storage_path, thumbnail_path, title, sort_order").eq("actor_id", id).order("sort_order")),
    unwrap(db.from("actor_photos").select<CreatorPhoto[]>("id, storage_path, caption, sort_order").eq("actor_id", id).order("sort_order").order("created_at")),
  ]);
  const [heads, vids, pics] = await Promise.all([
    signedUrls("actor-headshots", [actor?.headshot_path]),
    signedUrls("actor-videos", videos.flatMap((v) => [v.storage_path, v.thumbnail_path])),
    signedUrls("actor-photos", photos.map((p) => p.storage_path)),
  ]);
  return { actor, castings, videos, photos, links: new Map([...heads, ...vids, ...pics]) };
}

/** actors has no updated_at trigger, so the write sets it. A write that matched no row is an error. */
export async function saveActor(id: string, patch: ActorPatch): Promise<void> {
  const row = await unwrapOne(
    db.from("actors").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("id").maybeSingle(),
  );
  if (!row) throw new DashboardError({ message: "That actor no longer exists or cannot be changed." });
}

/** An actor added by hand. Returns the new id. */
export async function createActor(name: string, email: string | null): Promise<string> {
  const row = await unwrapOne(
    db.from("actors").insert<{ id: string }[]>({ name, email, source: "manual" }).select("id").maybeSingle(),
  );
  if (!row) throw new DashboardError({ message: "The actor was not added." });
  return row.id;
}

// --------------------------------------------------------------- bulk actions (US-034)

/** Long id lists go in chunks so the request address stays short. */
const ID_CHUNK = 100;
function chunks<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += ID_CHUNK) out.push(xs.slice(i, i + ID_CHUNK));
  return out;
}

export type RosterKind = "actor" | "creator";
const BULK = {
  actor: { people: "actors", assignments: "actor_assignments", idColumn: "actor_id" },
  creator: { people: "dashboard_creators", assignments: "creator_assignments", idColumn: "creator_id" },
} as const;

/**
 * Adds every selected person to one client: casting (actor_assignments) for
 * actors, the Creator pipeline (creator_assignments) for creators, at the
 * first stage. People already on that client are read fresh and skipped, so
 * the unique (person, client) rule is never hit.
 */
export async function addToBrand(kind: RosterKind, slug: string, ids: string[]): Promise<{ added: number; skipped: number }> {
  const t = BULK[kind];
  const existing: string[] = [];
  for (const part of chunks([...new Set(ids)])) {
    const rows = await unwrap(db.from(t.assignments).select<Record<string, string>[]>(t.idColumn).eq("client_slug", slug).in(t.idColumn, part));
    for (const r of rows) existing.push(r[t.idColumn]);
  }
  const { add, skip } = splitForBrand(ids, existing);
  for (const part of chunks(add)) {
    await unwrap(db.from(t.assignments).insert(part.map((id) => ({ [t.idColumn]: id, client_slug: slug, stage: "sourced" }))).select("id"));
  }
  return { added: add.length, skipped: skip.length };
}

/**
 * Sets do_not_use_again on every selected person in one update per chunk and
 * returns the ids the database actually changed. A row the caller cannot
 * write comes back missing rather than as an error, so the page compares.
 */
export async function bulkMarkDoNotUse(kind: RosterKind, ids: string[]): Promise<string[]> {
  const t = BULK[kind];
  const updated: string[] = [];
  for (const part of chunks([...new Set(ids)])) {
    const rows = await unwrap(
      db.from(t.people).update<{ id: string }[]>({ do_not_use_again: true, updated_at: new Date().toISOString() }).in("id", part).select("id"),
    );
    for (const r of rows) updated.push(r.id);
  }
  return updated;
}
