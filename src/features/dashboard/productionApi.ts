// Reads and writes for the Production calendar (step 5c). Every write goes
// through a checked function from migration 20261101000002; signed-in users
// hold only a read grant on shoots and schedule blocks. Confirming talent sets
// the casting's shoot (and its date and location) through
// confirm_actor_for_shoot, which refuses a casting of another client.
// US-040: adding, changing or deleting a shoot (or adding to its schedule) then asks for its Google
// Calendar event to be brought in step (shootCalendarSync.ts, best effort).
import { DashboardError, db, unwrap, unwrapOne } from "./api";
import { syncShootCalendar } from "./shootCalendarSync";
import { likePattern, pickedToArgs, type AssetOption, type BlockArgs, type Booking, type Casting, type Option, type PickedAsset, type Shoot, type ShootArgs } from "./productionModel";

const SHOOT_COLUMNS =
  "id, client_slug, shoot_date, updated_at, location, location_id, notes, shoot_schedule_blocks(id, label, start_time, end_time, location, notes, shoot_schedule_block_talent(actor_assignment_id), shoot_schedule_block_crew(crew_member_id)), call_sheets(id, revoked), shoot_assets(clickup_task_id, client_slug, asset_name, position), shoot_calendar_state(error, synced_at), shoot_calendar_log(kind, detail, created_at)";

export interface CalendarData {
  shoots: Shoot[];
  /** Every casting of the clients shooting this month, confirmed or not. */
  castings: Casting[];
  locations: Option[];
  crew: Option[];
}

export async function loadCalendar(from: string, to: string): Promise<CalendarData> {
  const [shoots, locations, crew] = await Promise.all([
    unwrap(db.from("shoots").select<Shoot[]>(SHOOT_COLUMNS).gte("shoot_date", from).lte("shoot_date", to).order("shoot_date")),
    unwrap(db.from("locations").select<Option[]>("id, name").order("name")),
    unwrap(db.from("crew_members").select<Option[]>("id, name, role").eq("active", true).order("name")),
  ]);
  const clients = [...new Set(shoots.map((s) => s.client_slug))];
  const castings = clients.length
    ? await unwrap(db.from("actor_assignments").select<Casting[]>("id, actor_id, client_slug, stage, shoot_id, actors(name)").in("client_slug", clients))
    : [];
  return { shoots, castings, locations, crew };
}

export async function createShoot(a: ShootArgs): Promise<string> {
  const row = await unwrapOne(db.rpc<{ id: string }>("create_shoot", { ...a }));
  if (!row?.id) throw new DashboardError({ message: "The shoot was not added." });
  syncShootCalendar(row.id);
  return row.id;
}

interface FootageResult {
  advanced: number;
  already_recorded: number;
  unavailable: number;
  unchanged: number;
}

export async function markFootageUploaded(shoot: Pick<Shoot, "id" | "client_slug" | "updated_at">): Promise<FootageResult> {
  const [result] = await unwrap(db.rpc<FootageResult[]>("mark_shoot_footage_uploaded", {
    p_shoot_id: shoot.id,
    p_expected_client_slug: shoot.client_slug,
    p_expected_updated_at: shoot.updated_at,
  }));
  if (!result) throw new DashboardError({ message: "No result came back. You can retry Footage uploaded." });
  return result;
}

/** update_shoot cannot move a shoot to another client. */
export async function updateShoot(id: string, a: ShootArgs): Promise<void> {
  await unwrap(db.rpc("update_shoot", { p_id: id, p_shoot_date: a.p_shoot_date, p_location: a.p_location, p_notes: a.p_notes, p_location_id: a.p_location_id }));
  syncShootCalendar(id);
}

export async function deleteShoot(id: string): Promise<void> {
  await unwrap(db.rpc("delete_shoot", { p_id: id }));
  syncShootCalendar(id);
}

export async function confirmTalent(assignmentId: string, shootId: string): Promise<void> {
  await unwrap(db.rpc("confirm_actor_for_shoot", { p_assignment_id: assignmentId, p_shoot_id: shootId }));
}

export async function unconfirmTalent(assignmentId: string): Promise<void> {
  await unwrap(db.rpc("unconfirm_actor_from_shoot", { p_assignment_id: assignmentId }));
}

export async function createBlock(shootId: string, a: BlockArgs): Promise<void> {
  await unwrap(db.rpc("create_shoot_schedule_block", { p_shoot_id: shootId, ...a }));
  syncShootCalendar(shootId);
}

// US-053: a block is the one place the schedule is typed, so moving or deleting one brings the
// shoot's Google Calendar event in step (the 10 minute sweep catches it if this call fails).
export async function updateBlock(id: string, a: BlockArgs, shootId: string): Promise<void> {
  await unwrap(db.rpc("update_shoot_schedule_block", { p_id: id, ...a }));
  syncShootCalendar(shootId);
}

export async function deleteBlock(id: string, shootId: string): Promise<void> {
  await unwrap(db.rpc("delete_shoot_schedule_block", { p_id: id }));
  syncShootCalendar(shootId);
}

/**
 * One client's ClickUp assets whose name matches the search (pipeline_tasks, the Work tab source),
 * at most 25. An empty search lists the client's assets by name.
 */
export async function searchClientAssets(clientSlug: string, query: string): Promise<AssetOption[]> {
  let q = db.from("pipeline_tasks").select<AssetOption[]>("clickup_task_id, task_name, client_slug, stage").eq("client_slug", clientSlug).not("clickup_task_id", "is", null);
  if (query.trim()) q = q.ilike("task_name", likePattern(query));
  return unwrap(q.order("task_name").range(0, 24));
}

/** Replaces the shoot's linked assets with this list (US-008). ClickUp itself is never changed. */
export async function setShootAssets(shootId: string, assets: PickedAsset[]): Promise<void> {
  await unwrap(db.rpc("set_shoot_assets", { p_shoot_id: shootId, p_assets: pickedToArgs(assets) }));
}

export interface ActorOption {
  id: string;
  name: string;
  do_not_use_again: boolean;
}

interface BookingRow {
  id: string;
  actor_id: string;
  shoot_id: string;
  actors: { name: string } | null;
  shoots: { client_slug: string; shoot_date: string } | null;
}

/** Every actor confirmed onto a shoot on `date`, across every client (US-031). */
export async function loadBookingsOn(date: string): Promise<Booking[]> {
  const rows = await unwrap(db.from("actor_assignments").select<BookingRow[]>("id, actor_id, shoot_id, actors(name), shoots!inner(client_slug, shoot_date)").eq("shoots.shoot_date", date));
  return rows.flatMap((r) => r.shoots ? [{ assignment_id: r.id, actor_id: r.actor_id, actor_name: r.actors?.name ?? "Actor", client_slug: r.shoots.client_slug, shoot_id: r.shoot_id, shoot_date: r.shoots.shoot_date }] : []);
}

/** Roster actors whose name matches, for casting straight onto a shoot. At most 20. */
export async function searchActors(q: string): Promise<ActorOption[]> {
  const term = q.replace(/[%_\\,()]/g, " ").trim();
  if (!term) return [];
  return unwrap(db.from("actors").select<ActorOption[]>("id, name, do_not_use_again").ilike("name", `%${term}%`).order("name").range(0, 19));
}

/**
 * Adds the actor to the shoot's client (at booked, unless already cast there)
 * and confirms them onto the shoot in one call. Refuses an actor already
 * confirmed on that shoot (23505).
 */
export async function castActorOntoShoot(actorId: string, shootId: string): Promise<void> {
  await unwrap(db.rpc("cast_actor_onto_shoot", { p_actor_id: actorId, p_shoot_id: shootId }));
}

export interface UpcomingShoot {
  id: string;
  client_slug: string;
  shoot_date: string;
  location: string | null;
  clients: { name: string } | null;
}

/** Shoots on or after `from`, soonest first, for the actor page's cast picker. */
export async function loadUpcomingShoots(from: string): Promise<UpcomingShoot[]> {
  return unwrap(db.from("shoots").select<UpcomingShoot[]>("id, client_slug, shoot_date, location, clients(name)").gte("shoot_date", from).order("shoot_date").range(0, 199));
}
