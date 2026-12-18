// Reads and writes for the pre-pro intake form (US-056). shoot_intake and the call sheet tables are
// read and written straight under the staff row rules. Prefill goes through the same checked
// call sheet functions the call sheet page uses.
import { DashboardError, db, unwrap, unwrapOne } from "./api";
import { addProp, addShot, setCallSheetLocation, updateCallSheet } from "./callSheetsApi";
import { cleanAnswers, planIsEmpty, prefillPlan, type IntakeAnswers, type PrefillPlan } from "./intakeModel";

export interface IntakeShoot {
  id: string;
  client_slug: string;
  client_name: string;
  shoot_date: string;
  location: string | null;
  answers: IntakeAnswers;
}

interface ShootRow {
  id: string;
  client_slug: string;
  shoot_date: string;
  location: string | null;
  clients: { name: string | null } | null;
  shoot_intake: { answers: unknown } | { answers: unknown }[] | null;
}

/** Shoots from `from` on (an ISO day), with their intake answers. */
export async function loadIntakeShoots(from: string): Promise<IntakeShoot[]> {
  const rows = await unwrap(
    db.from("shoots")
      .select<ShootRow[]>("id, client_slug, shoot_date, location, clients(name), shoot_intake(answers)")
      .gte("shoot_date", from)
      .order("shoot_date")
      .range(0, 499),
  );
  return rows.map((r) => {
    const intake = Array.isArray(r.shoot_intake) ? r.shoot_intake[0] : r.shoot_intake;
    return {
      id: r.id,
      client_slug: r.client_slug,
      client_name: r.clients?.name ?? r.client_slug,
      shoot_date: String(r.shoot_date).slice(0, 10),
      location: r.location,
      answers: cleanAnswers(intake?.answers),
    };
  });
}

/** Saves every answer for a shoot (the whole set, so a cleared answer is cleared). */
export async function saveIntake(shootId: string, answers: IntakeAnswers): Promise<void> {
  const clean = cleanAnswers(answers);
  const existing = await unwrapOne(db.from("shoot_intake").select<{ shoot_id: string }[]>("shoot_id").eq("shoot_id", shootId).maybeSingle());
  if (existing) {
    const row = await unwrapOne(db.from("shoot_intake").update({ answers: clean }).eq("shoot_id", shootId).select("shoot_id").maybeSingle());
    if (!row) throw new DashboardError({ message: "The form was not saved." });
  } else {
    await unwrap(db.from("shoot_intake").insert({ shoot_id: shootId, answers: clean }).select("shoot_id"));
  }
}

interface SheetRow {
  id: string;
  call_time: string | null;
  wrap_time_estimate: string | null;
  general_notes: string | null;
  location_name: string | null;
  location_address: string | null;
  entry_instructions: string | null;
  parking_instructions: string | null;
  wifi: string | null;
  location_contact: string | null;
  nearest_hospital: string | null;
  call_sheet_crew: { crew_member_id: string }[];
  call_sheet_props: { item: string; position: number }[];
  call_sheet_shots: { id: string; position: number }[];
}

const SHEET_COLUMNS =
  "id, call_time, wrap_time_estimate, general_notes, location_name, location_address, entry_instructions, parking_instructions, wifi, location_contact, nearest_hospital, " +
  "call_sheet_crew(crew_member_id), call_sheet_props(item, position), call_sheet_shots(id, position)";

async function liveSheet(shootId: string): Promise<SheetRow | null> {
  const rows = await unwrap(db.from("call_sheets").select<SheetRow[]>(SHEET_COLUMNS).eq("shoot_id", shootId).eq("revoked", false).order("created_at", { ascending: false }));
  return rows[0] ?? null;
}

export interface PrefillPreview {
  sheetId: string | null;
  plan: PrefillPlan | null;
}

/** What prefill would add to the shoot's live call sheet, without changing anything. */
export async function previewPrefill(shootId: string, answers: IntakeAnswers): Promise<PrefillPreview> {
  const sheet = await liveSheet(shootId);
  if (!sheet) return { sheetId: null, plan: null };
  const plan = prefillPlan(answers, {
    general_notes: sheet.general_notes,
    location_address: sheet.location_address,
    props: sheet.call_sheet_props.map((p) => p.item),
    shotCount: sheet.call_sheet_shots.length,
  });
  return { sheetId: sheet.id, plan };
}

/** Applies the plan. Returns false when there was nothing to add. Existing text is never replaced. */
export async function applyPrefill(shootId: string, answers: IntakeAnswers): Promise<boolean> {
  const sheet = await liveSheet(shootId);
  if (!sheet) throw new DashboardError({ message: "Make a call sheet for this shoot first." });
  const plan = prefillPlan(answers, {
    general_notes: sheet.general_notes,
    location_address: sheet.location_address,
    props: sheet.call_sheet_props.map((p) => p.item),
    shotCount: sheet.call_sheet_shots.length,
  });
  if (planIsEmpty(plan)) return false;
  if (plan.general_notes) {
    await updateCallSheet(sheet.id, {
      p_call_time: sheet.call_time ? sheet.call_time.slice(0, 5) : null,
      p_wrap_time_estimate: sheet.wrap_time_estimate,
      p_general_notes: plan.general_notes,
      p_crew_member_ids: sheet.call_sheet_crew.map((c) => c.crew_member_id),
    });
  }
  if (plan.location_address) {
    await setCallSheetLocation(sheet.id, {
      p_location_name: sheet.location_name,
      p_location_address: plan.location_address,
      p_entry_instructions: sheet.entry_instructions,
      p_parking_instructions: sheet.parking_instructions,
      p_wifi: sheet.wifi,
      p_location_contact: sheet.location_contact,
      p_nearest_hospital: sheet.nearest_hospital,
    });
  }
  let pos = Math.max(-1, ...sheet.call_sheet_props.map((p) => p.position)) + 1;
  for (const item of plan.props) await addProp(sheet.id, pos++, { item, quantity: 1, shoot_asset_id: null });
  pos = Math.max(-1, ...sheet.call_sheet_shots.map((s) => s.position)) + 1;
  for (const description of plan.shots) await addShot(sheet.id, pos++, { shoot_asset_id: null, description, est_minutes: null });
  return true;
}
