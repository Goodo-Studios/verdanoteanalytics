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
import { supabase } from "@/integrations/supabase/client";
import { edgeFunctionError } from "@/lib/edgeFunctionError";
import type { RosItem } from "./runOfShowModel";
import { stockUpdates, type InventoryItem, type ReturnProp, type StockProp, type StockStatus } from "./propStockModel";
import type { CrewOption, LocationArgs, SheetArgs, SheetProp, SheetShoot, ShootCasting, ShotFields, TalentArgs, TaskShootNote } from "./callSheetsModel";

const SHOOT_COLUMNS =
  "id, client_slug, shoot_date, location, location_id, notes, " +
  "shoot_assets(id, clickup_task_id, asset_name, client_slug, position, created_at), shoot_schedule_blocks(label, start_time, location), " +
  "call_sheets(id, shoot_id, token, call_time, wrap_time_estimate, general_notes, location_name, location_address, entry_instructions, parking_instructions, wifi, location_contact, nearest_hospital, revoked, created_at, updated_at, " +
  "call_sheet_crew(crew_member_id), call_sheet_talent_entries(actor_assignment_id, call_time, wardrobe, talent_notes, rate_note, internal_note, person_number, updated_at), " +
  "call_sheet_shots(id, shoot_asset_id, position, description, est_minutes, got_it, got_it_at, got_it_by, lens, support, camera_motion), " +
  "call_sheet_scripts(shoot_asset_id, body, updated_at), call_sheet_notes(id, body, kind, author, created_at, call_sheet_note_assets(shoot_asset_id)), " +
  "call_sheet_role_notes(role, notes, updated_at), call_sheet_talent_assets(actor_assignment_id, shoot_asset_id), " +
  "call_sheet_props(id, shoot_asset_id, item, quantity, sourcing, have_it, prop_id, origin, edited, position, stock_status, stock_overridden, buy_link, purchased_on, return_by, return_needed), " +
  "call_sheet_gear(id, item, quantity, category, packed, origin, edited, position), call_sheet_gear_reviews(reviewed_by, reviewed_at), " +
  "call_sheet_run_of_show(items, edited, published, generated_at))";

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

/** US-055: the token of one talent person's own page on a call sheet; made the first time it is asked for. */
export async function ensureTalentLink(sheetId: string, assignmentId: string): Promise<string> {
  const token = await unwrapOne(db.rpc<string>("ensure_call_sheet_talent_link", { p_call_sheet_id: sheetId, p_actor_assignment_id: assignmentId }));
  if (!token) throw new DashboardError({ message: "The talent link was not made." });
  return token;
}

// ------------------------------------------------------------------ live call sheet (US-009 to US-014)
// The shot list, scripts, notes log and role notes are written straight to their tables under the
// staff row rules (migration 20261221073001). One location box and a talent person's number and
// assets go through set_call_sheet_location_field and set_call_sheet_talent_section.

export async function addShot(sheetId: string, position: number, s: ShotFields): Promise<void> {
  const row = await unwrapOne(db.from("call_sheet_shots").insert<{ id: string }[]>({ call_sheet_id: sheetId, position, ...s }).select("id").maybeSingle());
  if (!row) throw new DashboardError({ message: "The shot was not added." });
}

export async function updateShot(id: string, patch: Partial<ShotFields & { got_it: boolean; position: number }>): Promise<void> {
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

export async function addNote(sheetId: string, body: string, kind: "note" | "change", assetIds: string[]): Promise<void> {
  const text = body.trim();
  if (!text) throw new DashboardError({ message: "Write the note first." });
  if (text.length > 2000) throw new DashboardError({ message: "A note must be 2000 characters or fewer." });
  await unwrap(db.rpc("add_call_sheet_note", { p_sheet_id: sheetId, p_body: text, p_kind: kind, p_asset_ids: assetIds }));
}

export function loadTaskShootNotes(taskId: string): Promise<TaskShootNote[]> {
  return unwrap(db.rpc<TaskShootNote[]>("list_task_shoot_notes", { p_task_id: taskId }));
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

// ------------------------------------------------------------------ prop checklist (US-015)
// Drafted by the generate-prop-list edge function from the linked assets' briefs and scripts;
// people edit, add, delete, set sourcing, check and link rows straight in call_sheet_props under the
// staff row rules. The model never sets sourcing or "have it".

export type PropDraftResult = { items: number } | { hasEdits: number };

/** Drafts the sheet's prop list. Answers { hasEdits } instead when people changed props and replaceEdited is false. */
export async function generateProps(sheetId: string, replaceEdited: boolean): Promise<PropDraftResult> {
  const { data, error } = await supabase.functions.invoke("generate-prop-list", { body: { call_sheet_id: sheetId, replace_edited: replaceEdited } });
  if (error) {
    const ctx = (error as { context?: unknown }).context;
    if (ctx instanceof Response) {
      const body = await ctx.clone().json().catch(() => null) as { error?: string; message?: string; count?: number } | null;
      if (ctx.status === 409 && body?.error === "has_edits") return { hasEdits: Number(body.count) || 1 };
      if (body?.message) throw new DashboardError({ message: body.message });
    }
    throw new DashboardError({ message: await edgeFunctionError(error, "The prop list could not be drafted.") });
  }
  // US-057: a fresh draft arrives pre-marked "have it" or "need to buy" from the studio inventory.
  // The match is a plain name comparison, not the model, and a failure here never fails the draft.
  await matchSheetProps(sheetId).catch(() => undefined);
  return { items: Number((data as { items?: unknown } | null)?.items) || 0 };
}

/**
 * Marks each prop on the sheet "have it" or "need to buy" against the Props inventory (US-057).
 * Props a person already chose are left alone. Returns how many rows changed.
 */
export async function matchSheetProps(sheetId: string): Promise<number> {
  const [rows, inventory] = await Promise.all([
    unwrap(db.from("call_sheet_props").select<StockProp[]>("id, item, stock_status, stock_overridden").eq("call_sheet_id", sheetId)),
    unwrap(db.from("props").select<InventoryItem[]>("id, name, at_studio")),
  ]);
  const changes = stockUpdates(rows, inventory);
  for (const c of changes) await unwrap(db.from("call_sheet_props").update({ stock_status: c.stock_status }).eq("id", c.id).select("id"));
  return changes.length;
}

export interface ReturnDueRow {
  id: string;
  item: string;
  quantity: number;
  return_by: string | null;
  return_needed: boolean;
  call_sheets: { shoots: { shoot_date: string; client_slug: string; clients: { name: string | null } | null } | null } | null;
}

/** Purchased props that still need to go back, with a return-by date from `from` to `to` (ISO days). */
export async function loadReturnsDue(from: string, to: string): Promise<ReturnProp[]> {
  const rows = await unwrap(
    db.from("call_sheet_props")
      .select<ReturnDueRow[]>("id, item, quantity, return_by, return_needed, call_sheets(shoots(shoot_date, client_slug, clients(name)))")
      .eq("return_needed", true)
      .gte("return_by", from)
      .lte("return_by", to)
      .order("return_by"),
  );
  return rows.map((r) => ({
    id: r.id,
    item: r.item,
    quantity: r.quantity,
    return_by: r.return_by,
    return_needed: r.return_needed,
    client_name: r.call_sheets?.shoots?.clients?.name ?? r.call_sheets?.shoots?.client_slug ?? "",
    shoot_date: r.call_sheets?.shoots?.shoot_date ?? null,
  }));
}

export async function addProp(sheetId: string, position: number, p: { item: string; quantity: number; shoot_asset_id: string | null }): Promise<void> {
  await unwrap(db.from("call_sheet_props").insert({ call_sheet_id: sheetId, position, origin: "staff", ...p }).select("id"));
}

export async function updateProp(id: string, patch: Partial<{
  item: string; quantity: number; shoot_asset_id: string | null; sourcing: SheetProp["sourcing"]; have_it: boolean; prop_id: string | null;
  stock_status: StockStatus | null; stock_overridden: boolean; buy_link: string | null; purchased_on: string | null; return_by: string | null; return_needed: boolean;
}>): Promise<void> {
  const row = await unwrapOne(db.from("call_sheet_props").update(patch).eq("id", id).select("id").maybeSingle());
  if (!row) throw new DashboardError({ message: "That prop no longer exists." });
}

/** US-059: saves the sheet's run of show (the whole list). Staff write it straight under the row rules. */
export async function saveRunOfShow(sheetId: string, row: { items: RosItem[]; edited: boolean; published: boolean; generated: boolean }): Promise<void> {
  const values = { items: row.items, edited: row.edited, published: row.published, ...(row.generated ? { generated_at: new Date().toISOString() } : {}) };
  const existing = await unwrapOne(db.from("call_sheet_run_of_show").select<{ call_sheet_id: string }[]>("call_sheet_id").eq("call_sheet_id", sheetId).maybeSingle());
  if (existing) {
    const done = await unwrapOne(db.from("call_sheet_run_of_show").update(values).eq("call_sheet_id", sheetId).select("call_sheet_id").maybeSingle());
    if (!done) throw new DashboardError({ message: "The run of show was not saved." });
  } else {
    await unwrap(db.from("call_sheet_run_of_show").insert({ call_sheet_id: sheetId, ...values }).select("call_sheet_id"));
  }
}

export async function removeProp(id: string): Promise<void> {
  await unwrap(db.from("call_sheet_props").delete().eq("id", id).select("id"));
}

/** Rows of the Props page, to link a checklist line to a prop the studio already has. */
export async function loadPropOptions(): Promise<{ id: string; name: string }[]> {
  return unwrap(db.from("props").select<{ id: string; name: string }[]>("id, name").order("name"));
}

// ------------------------------------------------------------------ gear checklist (US-016)
// Drafted by generate-gear-list from the shot list (and by its daily run two days before a shoot);
// Ricky and the rest of staff edit, add, remove and pack rows in call_sheet_gear, and mark the list
// reviewed in call_sheet_gear_reviews, under the staff row rules.

export type GearDraftResult = { items: number } | { hasEdits: number; reviewed: boolean };

export async function generateGear(sheetId: string, replace: boolean): Promise<GearDraftResult> {
  const { data, error } = await supabase.functions.invoke("generate-gear-list", { body: { call_sheet_id: sheetId, replace } });
  if (error) {
    const ctx = (error as { context?: unknown }).context;
    if (ctx instanceof Response) {
      const body = await ctx.clone().json().catch(() => null) as { error?: string; message?: string; count?: number; reviewed?: boolean } | null;
      if (ctx.status === 409 && body?.error === "has_edits") return { hasEdits: Number(body.count) || 0, reviewed: body.reviewed === true };
      if (body?.message) throw new DashboardError({ message: body.message });
    }
    throw new DashboardError({ message: await edgeFunctionError(error, "The gear list could not be drafted.") });
  }
  return { items: Number((data as { items?: unknown } | null)?.items) || 0 };
}

export async function addGear(sheetId: string, position: number, g: { item: string; quantity: number }): Promise<void> {
  await unwrap(db.from("call_sheet_gear").insert({ call_sheet_id: sheetId, position, origin: "staff", ...g }).select("id"));
}

export async function updateGear(id: string, patch: Partial<{ item: string; quantity: number; packed: boolean }>): Promise<void> {
  const row = await unwrapOne(db.from("call_sheet_gear").update(patch).eq("id", id).select("id").maybeSingle());
  if (!row) throw new DashboardError({ message: "That gear item no longer exists." });
}

export async function removeGear(id: string): Promise<void> {
  await unwrap(db.from("call_sheet_gear").delete().eq("id", id).select("id"));
}

/** Marks the gear list reviewed by the signed-in staff member (the database records who and when). */
export async function markGearReviewed(sheetId: string): Promise<void> {
  const rows = await unwrap(db.from("call_sheet_gear_reviews").update<{ call_sheet_id: string }[]>({ reviewed_at: new Date().toISOString() }).eq("call_sheet_id", sheetId).select("call_sheet_id"));
  if (rows.length) return;
  await unwrap(db.from("call_sheet_gear_reviews").insert({ call_sheet_id: sheetId }).select("call_sheet_id"));
}
