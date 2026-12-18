// Reads and writes for Creators > Tracking (US-001). Every call runs through the signed-in user's
// session, so the staff-only row rules on creator_productions decide what happens (client logins
// and signed-out visitors get nothing; see supabase/tests/creator_productions_test.sql).
import { fetchAllPages } from "@/lib/pagedSelect";
import { ALL_BRANDS } from "./model";
import { db, unwrap } from "./api";
import { TRACKING_COLUMNS, withPayee, type Field, type TrackingRow } from "./creatorTrackingModel";

export interface AssetChoice {
  clickup_task_id: string;
  task_name: string | null;
}

/** One month's rows, for one client or (client "") for every client. */
export async function loadTracking(month: string, clientSlug: string): Promise<TrackingRow[]> {
  const rows = await fetchAllPages<TrackingRow>((from, to) => {
    let q = db.from("creator_productions").select<TrackingRow[]>(TRACKING_COLUMNS).eq("month", month);
    if (clientSlug) q = q.eq("client_slug", clientSlug);
    return unwrap(q.order("created_at").order("id").range(from, to));
  });
  return rows.map(withPayee);
}

export type ProductHistoryRow = Pick<TrackingRow, "id" | "month" | "creator_name" | "asset_name" | "product" | "product_stage">;

export function loadProductHistory(clientSlug: string): Promise<ProductHistoryRow[]> {
  if (!clientSlug) throw new Error("Select a client first.");
  return fetchAllPages<ProductHistoryRow>((from, to) =>
    unwrap(db.from("creator_productions").select<ProductHistoryRow[]>("id,month,creator_name,asset_name,product,product_stage")
      .eq("client_slug", clientSlug).not("product", "is", null).order("month", { ascending: false }).order("id").range(from, to)));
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

/** The creators on one asset's tracking rows (US-050), for the asset panel. One entry per creator. */
export interface AssetCreator {
  creator_id: string;
  creator_name: string | null;
}

export async function loadAssetCreators(clickupTaskId: string): Promise<AssetCreator[]> {
  const rows = await unwrap(db.from("creator_productions").select<{ creator_id: string | null; creator_name: string | null; dashboard_creators: { name: string } | null }[]>("creator_id, creator_name, dashboard_creators(name)")
    .eq("clickup_task_id", clickupTaskId).not("creator_id", "is", null).order("created_at").range(0, 99));
  const seen = new Map<string, AssetCreator>();
  for (const r of rows) {
    if (r.creator_id && !seen.has(r.creator_id)) seen.set(r.creator_id, { creator_id: r.creator_id, creator_name: r.dashboard_creators?.name ?? r.creator_name });
  }
  return [...seen.values()];
}

/** A client's ClickUp assets (pipeline_tasks, the Work tab source), to link a row to its asset. */
export async function loadClientAssets(clientSlug: string): Promise<AssetChoice[]> {
  return unwrap(db.from("pipeline_tasks").select<AssetChoice[]>("clickup_task_id, task_name").eq("client_slug", clientSlug).not("clickup_task_id", "is", null).order("task_name").range(0, 999));
}

/** What the creator pipeline needs to know about a tracking row (US-018). */
export interface TrackingLink {
  id: string;
  month: string;
  client_slug: string;
  creator_id: string | null;
  creator_assignment_id: string | null;
  clickup_task_id: string | null;
  asset_name: string | null;
}

/** Tracking rows of one client, or of every client with ALL_BRANDS, for the pipeline's "See tracking" links. */
export function loadTrackingLinks(brand: string): Promise<TrackingLink[]> {
  return fetchAllPages<TrackingLink>((from, to) => {
    const q = db.from("creator_productions").select<TrackingLink[]>("id, month, client_slug, creator_id, creator_assignment_id, clickup_task_id, asset_name");
    return unwrap((brand === ALL_BRANDS ? q : q.eq("client_slug", brand)).order("id").range(from, to));
  });
}

/**
 * "Add to tracking" on the pipeline: puts a client-approved creator on the tracking table for one
 * asset. The database fills in the row it started at client approval when that row has no asset
 * yet, otherwise adds a row, and refuses the same creator and asset twice.
 */
export async function addAssignmentToTracking(assignmentId: string, asset: AssetChoice): Promise<{ id: string; month: string }> {
  return unwrap(db.rpc<{ id: string; month: string }>("add_creator_assignment_to_tracking", {
    p_assignment_id: assignmentId,
    p_clickup_task_id: asset.clickup_task_id,
    p_asset_name: asset.task_name,
  }));
}
