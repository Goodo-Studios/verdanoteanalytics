// Reads and writes for Creators > Tracking (US-001). Every call runs through the signed-in user's
// session, so the staff-only row rules on creator_productions decide what happens (client logins
// and signed-out visitors get nothing; see supabase/tests/creator_productions_test.sql).
import { db, unwrap } from "./api";
import { TRACKING_COLUMNS, type Field, type TrackingRow } from "./creatorTrackingModel";

export interface AssetChoice {
  clickup_task_id: string;
  task_name: string | null;
}

/** One month's rows, for one client or (client "") for every client. */
export async function loadTracking(month: string, clientSlug: string): Promise<TrackingRow[]> {
  let q = db.from("creator_productions").select<TrackingRow[]>(TRACKING_COLUMNS).eq("month", month);
  if (clientSlug) q = q.eq("client_slug", clientSlug);
  return unwrap(q.order("created_at").range(0, 1999));
}

/** Saves one cell. A save that changed no row (row gone, or no access) is an error, not a silent no-op. */
export async function saveCell(id: string, field: Field | "clickup_task_id", value: string | boolean | null, extra: Record<string, unknown> = {}): Promise<void> {
  const rows = await unwrap(db.from("creator_productions").update<{ id: string }[]>({ [field]: value, ...extra }).eq("id", id).select("id"));
  if (!rows.length) throw new Error("The change was not saved: the row is gone or you no longer have access.");
}

/** Adds an empty row for a client in a month, the way Ellie adds a line to her tab. */
export async function addRow(month: string, clientSlug: string): Promise<void> {
  await unwrap(db.from("creator_productions").insert({ month, client_slug: clientSlug }));
}

export async function deleteRow(id: string): Promise<void> {
  await unwrap(db.from("creator_productions").delete().eq("id", id));
}

/** A client's ClickUp assets (pipeline_tasks, the Work tab source), to link a row to its asset. */
export async function loadClientAssets(clientSlug: string): Promise<AssetChoice[]> {
  return unwrap(db.from("pipeline_tasks").select<AssetChoice[]>("clickup_task_id, task_name").eq("client_slug", clientSlug).not("clickup_task_id", "is", null).order("task_name").range(0, 999));
}
