// Reads and writes for the Call sheets page (step 5c). Signed-in users hold
// only a read grant on call_sheets, call_sheet_crew and
// call_sheet_talent_entries, and staff rows come through the staff policies.
// The sheet itself is written through create_call_sheet, update_call_sheet and
// revoke_call_sheet (migration 20261101000002); the per-talent lines through
// save_call_sheet_talent_entry and remove_call_sheet_talent_entry (migration
// 20261110220001), which refuse talent not confirmed onto the sheet's shoot.
import { DashboardError, db, unwrap, unwrapOne } from "./api";
import { generateBoardToken } from "./approvalBoardsModel";
import { loadLinkStats } from "./approvalBoardsApi";
import type { LinkStat } from "@/features/public-links/linkStats";
import { ensureBriefLink } from "@/features/public-links/briefLinkApi";
import type { CrewOption, LocationArgs, SheetArgs, SheetShoot, ShootCasting, TalentArgs } from "./callSheetsModel";

const SHOOT_COLUMNS =
  "id, client_slug, shoot_date, location, location_id, notes, " +
  "shoot_assets(id, clickup_task_id, asset_name, client_slug, position, created_at), shoot_schedule_blocks(start_time), " +
  "call_sheets(id, shoot_id, token, call_time, wrap_time_estimate, general_notes, location_name, location_address, entry_instructions, parking_instructions, wifi, location_contact, nearest_hospital, revoked, created_at, updated_at, " +
  "call_sheet_crew(crew_member_id), call_sheet_talent_entries(actor_assignment_id, call_time, wardrobe, talent_notes, rate_note, internal_note, person_number, updated_at), " +
  "call_sheet_shots(id, shoot_asset_id, position, description, est_minutes, got_it, got_it_at, got_it_by), " +
  "call_sheet_scripts(shoot_asset_id, body, updated_at), call_sheet_notes(id, body, kind, author, created_at), " +
  "call_sheet_role_notes(role, notes, updated_at), call_sheet_talent_assets(actor_assignment_id, shoot_asset_id))";

export interface CallSheetsData {
  shoots: SheetShoot[];
  castings: ShootCasting[];
  crew: CrewOption[];
  locations: Map<string, string>;
  stats?: Record<string, LinkStat>;
  /** Staff names by login id, for "got it by" (US-009). */
  staffNames?: Map<string, string>;
  briefTokens?: Map<string, string>;
}

/** Shoots from `from` onward with their call sheets, the castings confirmed onto them, crew and location names. */
export async function loadCallSheets(from: string): Promise<CallSheetsData> {
  const [shoots, crew, locations, staff] = await Promise.all([
    unwrap(db.from("shoots").select<SheetShoot[]>(SHOOT_COLUMNS).gte("shoot_date", from).order("shoot_date")),
    unwrap(db.from("crew_members").select<CrewOption[]>("id, name, role, active").order("name")),
    unwrap(db.from("locations").select<{ id: string; name: string }[]>("id, name")),
    unwrap(db.from("app_users").select<{ auth_user_id: string | null; name: string }[]>("auth_user_id, name")).catch(() => [] as { auth_user_id: string | null; name: string }[]),
  ]);
  const shootIds = shoots.map((s) => s.id);
  // Castings confirmed onto these shoots, plus any casting a saved talent line
  // still points at (a line goes stale when its talent is removed from the shoot).
  const lineIds = [...new Set(shoots.flatMap((s) => s.call_sheets.flatMap((c) => c.call_sheet_talent_entries.map((e) => e.actor_assignment_id))))];
  const cols = "id, actor_id, shoot_id, stage, actors(name)";
  const [confirmed, linked] = await Promise.all([
    shootIds.length ? unwrap(db.from("actor_assignments").select<ShootCasting[]>(cols).in("shoot_id", shootIds)) : Promise.resolve([] as ShootCasting[]),
    lineIds.length ? unwrap(db.from("actor_assignments").select<ShootCasting[]>(cols).in("id", lineIds)) : Promise.resolve([] as ShootCasting[]),
  ]);
  const castings = new Map<string, ShootCasting>();
  for (const c of [...confirmed, ...linked]) castings.set(c.id, c);
  const assignedAssetIds = new Set(shoots.flatMap((s) => s.call_sheets.flatMap((c) =>
    (c.call_sheet_talent_assets ?? []).map((a) => a.shoot_asset_id))));
  const assignedTaskIds = [...new Set(shoots.flatMap((s) => (s.shoot_assets ?? [])
    .filter((a) => assignedAssetIds.has(a.id)).map((a) => a.clickup_task_id)))];
  const briefTokens = new Map<string, string>();
  const briefRequests = [];
  for (let i = 0; i < assignedTaskIds.length; i += 100) {
    briefRequests.push(unwrap(db.from("asset_brief_links")
      .select<{ clickup_task_id: string; token: string }[]>("clickup_task_id, token")
      .in("clickup_task_id", assignedTaskIds.slice(i, i + 100)).eq("revoked", false)
      .is("creator_production_id", null)).catch(() => []));
  }
  const [stats, briefs] = await Promise.all([
    loadLinkStats(shoots.flatMap((s) => s.call_sheets.map((c) => c.id)), "call_sheet").catch(() => ({})),
    Promise.all(briefRequests),
  ]);
  for (const row of briefs.flat()) briefTokens.set(row.clickup_task_id, row.token);
  const staffNames = new Map(staff.filter((u) => u.auth_user_id).map((u) => [u.auth_user_id as string, u.name]));
  return { shoots, castings: [...castings.values()], crew, locations: new Map(locations.map((l) => [l.id, l.name])), stats, staffNames, briefTokens };
}

export async function createCallSheet(shootId: string, a: SheetArgs): Promise<string> {
  const row = await unwrapOne(db.rpc<{ id: string }>("create_call_sheet", { p_shoot_id: shootId, p_token: generateBoardToken(), ...a }));
  if (!row?.id) throw new DashboardError({ message: "The call sheet was not made." });
  return row.id;
}

/** Replaces the call time, wrap estimate, notes and the crew list. */
export async function updateCallSheet(id: string, a: SheetArgs): Promise<void> {
  await unwrap(db.rpc("update_call_sheet", { p_id: id, ...a }));
}

/** Writes the location boxes typed on the sheet (migration 20261218060001). A null clears its box. */
export async function setCallSheetLocation(id: string, a: LocationArgs): Promise<void> {
  await unwrap(db.rpc("set_call_sheet_location", { p_id: id, ...a }));
}

export async function setCallSheetRevoked(id: string, revoked: boolean): Promise<void> {
  await unwrap(db.rpc("revoke_call_sheet", { p_id: id, p_revoked: revoked }));
}

export async function saveTalentLine(sheetId: string, assignmentId: string, a: TalentArgs): Promise<void> {
  await unwrap(db.rpc("save_call_sheet_talent_entry", { p_call_sheet_id: sheetId, p_actor_assignment_id: assignmentId, ...a }));
}

export async function removeTalentLine(sheetId: string, assignmentId: string): Promise<void> {
  await unwrap(db.rpc("remove_call_sheet_talent_entry", { p_call_sheet_id: sheetId, p_actor_assignment_id: assignmentId }));
}

// ------------------------------------------------------------------ live call sheet (US-009 to US-014)
// The shot list, scripts, notes log and role notes are written straight to their tables under the
// staff row rules (migration 20261221073001). One location box and a talent person's number and
// assets go through set_call_sheet_location_field and set_call_sheet_talent_section.

export async function addShot(sheetId: string, position: number, s: { shoot_asset_id: string | null; description: string; est_minutes: number | null }): Promise<void> {
  const row = await unwrapOne(db.from("call_sheet_shots").insert<{ id: string }[]>({ call_sheet_id: sheetId, position, ...s }).select("id").maybeSingle());
  if (!row) throw new DashboardError({ message: "The shot was not added." });
}

export async function updateShot(id: string, patch: Partial<{ shoot_asset_id: string | null; description: string; est_minutes: number | null; got_it: boolean; position: number }>): Promise<void> {
  const row = await unwrapOne(db.from("call_sheet_shots").update(patch).eq("id", id).select("id").maybeSingle());
  if (!row) throw new DashboardError({ message: "That shot no longer exists." });
}

/** Saves a new running order: only the shots whose place changed. */
export async function reorderShots(moves: { id: string; position: number }[]): Promise<void> {
  for (const m of moves) await updateShot(m.id, { position: m.position });
}

export async function removeShot(id: string): Promise<void> {
  await unwrap(db.from("call_sheet_shots").delete().eq("id", id).select("id"));
}

/** Writes the script for one asset on the sheet (made when there is none). */
export async function saveScript(sheetId: string, shootAssetId: string, body: string): Promise<void> {
  const values = { body, updated_at: new Date().toISOString() };
  const rows = await unwrap(db.from("call_sheet_scripts").update<{ call_sheet_id: string }[]>(values).eq("call_sheet_id", sheetId).eq("shoot_asset_id", shootAssetId).select("call_sheet_id"));
  if (rows.length) return;
  await unwrap(db.from("call_sheet_scripts").insert({ call_sheet_id: sheetId, shoot_asset_id: shootAssetId, ...values }).select("call_sheet_id"));
}

/** The asset's brief text from ClickUp (the US-007 page's source), to prefill an empty script. */
export async function loadAssetBrief(clickupTaskId: string): Promise<string> {
  const rows = await unwrap(db.from("os_tasks").select<{ description_markdown: string | null; brief: string | null; description: string | null }[]>("description_markdown, brief, description").eq("clickup_task_id", clickupTaskId).range(0, 0));
  const r = rows[0];
  return (r?.description_markdown?.trim() || r?.brief?.trim() || r?.description?.trim() || "");
}

export async function addNote(sheetId: string, body: string, kind: "note" | "change"): Promise<void> {
  const text = body.trim();
  if (!text) throw new DashboardError({ message: "Write the note first." });
  if (text.length > 2000) throw new DashboardError({ message: "A note must be 2000 characters or fewer." });
  await unwrap(db.from("call_sheet_notes").insert({ call_sheet_id: sheetId, body: text, kind }).select("id"));
}

export async function removeNote(id: string): Promise<void> {
  await unwrap(db.from("call_sheet_notes").delete().eq("id", id).select("id"));
}

/** Director, Production/props or Camera/gear notes (US-014). */
export async function saveRoleNotes(sheetId: string, role: "director" | "production" | "camera", notes: string): Promise<void> {
  if (notes.length > 5000) throw new DashboardError({ message: "Section notes must be 5000 characters or fewer." });
  const values = { notes, updated_at: new Date().toISOString() };
  const rows = await unwrap(db.from("call_sheet_role_notes").update<{ call_sheet_id: string }[]>(values).eq("call_sheet_id", sheetId).eq("role", role).select("call_sheet_id"));
  if (rows.length) return;
  await unwrap(db.from("call_sheet_role_notes").insert({ call_sheet_id: sheetId, role, ...values }).select("call_sheet_id"));
}

/** Saves one location box and leaves the rest as they are (US-012). A blank value clears it. */
export async function setLocationField(sheetId: string, field: string, value: string): Promise<void> {
  await unwrap(db.rpc("set_call_sheet_location_field", { p_id: sheetId, p_field: field, p_value: value.trim() || null }));
}

/**
 * A talent person's number and the assets (videos) they cover (US-013). Each assigned asset gets a
 * live brief link (US-007), so their section on the public sheet links to it.
 */
export async function saveTalentSection(sheetId: string, assignmentId: string, personNumber: number | null, assets: { id: string; clickup_task_id: string; client_slug: string }[]): Promise<void> {
  await unwrap(db.rpc("set_call_sheet_talent_section", { p_call_sheet_id: sheetId, p_actor_assignment_id: assignmentId, p_person_number: personNumber, p_shoot_asset_ids: assets.map((a) => a.id) }));
  for (const a of assets) await ensureBriefLink(a.clickup_task_id, a.client_slug);
}

