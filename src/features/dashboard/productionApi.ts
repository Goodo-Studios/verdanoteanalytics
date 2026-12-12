// Reads and writes for the Production calendar (step 5c). Every write goes
// through a checked function from migration 20261101000002; signed-in users
// hold only a read grant on shoots and schedule blocks. Confirming talent sets
// the casting's shoot (and its date and location) through
// confirm_actor_for_shoot, which refuses a casting of another client.
import { DashboardError, db, unwrap, unwrapOne } from "./api";
import { likePattern, pickedToArgs, type AssetOption, type BlockArgs, type Casting, type Option, type PickedAsset, type Shoot, type ShootArgs } from "./productionModel";

const SHOOT_COLUMNS =
  "id, client_slug, shoot_date, location, location_id, notes, shoot_schedule_blocks(id, label, start_time, end_time, location, notes, shoot_schedule_block_talent(actor_assignment_id), shoot_schedule_block_crew(crew_member_id)), call_sheets(id, revoked), shoot_assets(clickup_task_id, client_slug, asset_name, position)";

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
  return row.id;
}

/** update_shoot cannot move a shoot to another client. */
export async function updateShoot(id: string, a: ShootArgs): Promise<void> {
  await unwrap(db.rpc("update_shoot", { p_id: id, p_shoot_date: a.p_shoot_date, p_location: a.p_location, p_notes: a.p_notes, p_location_id: a.p_location_id }));
}

export async function deleteShoot(id: string): Promise<void> {
  await unwrap(db.rpc("delete_shoot", { p_id: id }));
}

export async function confirmTalent(assignmentId: string, shootId: string): Promise<void> {
  await unwrap(db.rpc("confirm_actor_for_shoot", { p_assignment_id: assignmentId, p_shoot_id: shootId }));
}

export async function unconfirmTalent(assignmentId: string): Promise<void> {
  await unwrap(db.rpc("unconfirm_actor_from_shoot", { p_assignment_id: assignmentId }));
}

export async function createBlock(shootId: string, a: BlockArgs): Promise<void> {
  await unwrap(db.rpc("create_shoot_schedule_block", { p_shoot_id: shootId, ...a }));
}

export async function updateBlock(id: string, a: BlockArgs): Promise<void> {
  await unwrap(db.rpc("update_shoot_schedule_block", { p_id: id, ...a }));
}

export async function deleteBlock(id: string): Promise<void> {
  await unwrap(db.rpc("delete_shoot_schedule_block", { p_id: id }));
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
