// Reads and writes for shipment tracking (US-021). Every call runs through the signed-in user's
// session, so the staff-only row rules on shipment_tracking decide (see
// supabase/tests/shipment_tracking_test.sql). Linked creator tracking rows are updated by the
// database trigger, not here. Nothing calls a carrier.
import { db, unwrap } from "./api";
import { CREATOR_CONFIRMED, TRACKED_COLUMNS, type TrackedField, type TrackedShipment, type TrackingItem, type TrackingLane } from "./shipmentTrackingModel";

export interface ProductionChoice {
  id: string;
  month: string;
  creator_name: string | null;
  asset_name: string | null;
}

export async function loadTracked(): Promise<TrackedShipment[]> {
  return unwrap(db.from("shipment_tracking").select<TrackedShipment[]>(TRACKED_COLUMNS).order("created_at", { ascending: false }).range(0, 1999));
}

/** Saves one field. A save that changed no row is an error, not a silent no-op. */
export async function saveTracked(id: string, patch: Partial<Record<TrackedField, string | null>>): Promise<void> {
  const rows = await unwrap(db.from("shipment_tracking").update<{ id: string }[]>(patch).eq("id", id).select("id"));
  if (!rows.length) throw new Error("The change was not saved: the shipment is gone or you no longer have access.");
}

/** The creator says it arrived: no tracking number needed; the database dates it today. */
export async function markCreatorConfirmed(id: string): Promise<void> {
  await saveTracked(id, { status: CREATOR_CONFIRMED, delivered_at: null });
}

export interface NewTracked {
  lane: TrackingLane;
  client_slug: string;
  creator_production_id?: string | null;
  item?: TrackingItem;
  studio_shipment_id?: string | null;
  description?: string | null;
}

export async function addTracked(n: NewTracked): Promise<void> {
  await unwrap(db.from("shipment_tracking").insert({
    lane: n.lane, client_slug: n.client_slug, item: n.item ?? "product",
    creator_production_id: n.lane === "creator" ? n.creator_production_id ?? null : null,
    studio_shipment_id: n.lane === "studio" ? n.studio_shipment_id ?? null : null,
    description: n.description?.trim() || null,
  }));
}

/** The secret in a product shipment's no-login add-tracking link (made on first use). */
export async function ensureClientLink(id: string, renew = false): Promise<string> {
  const token = await unwrap(db.rpc<string>("shipment_tracking_client_link", { p_id: id, p_renew: renew }));
  if (!token) throw new Error("The tracking link was not made.");
  return token;
}

export async function deleteTracked(id: string): Promise<void> {
  await unwrap(db.from("shipment_tracking").delete().eq("id", id));
}

/** A client's creator tracking rows, newest month first, to link a creator shipment to. */
export async function loadProductionChoices(clientSlug: string): Promise<ProductionChoice[]> {
  return unwrap(db.from("creator_productions").select<ProductionChoice[]>("id, month, creator_name, asset_name").eq("client_slug", clientSlug).order("month", { ascending: false }).order("created_at").range(0, 499));
}
