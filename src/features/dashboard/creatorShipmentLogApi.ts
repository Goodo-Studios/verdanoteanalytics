// Reads for the shipment log on a creator's page (US-038). Every read runs as the signed-in user,
// so the staff-only row rules on shipment_tracking, creator_productions and creator_assignments
// decide what comes back. Nothing here writes.
import { db, unwrap } from "./api";
import { buildShipmentLog, type LogAssignment, type LogProduction, type LogTracked, type ShipmentLogEntry } from "./creatorShipmentLogModel";
import { todayValue } from "./model";

const TRACKED =
  "id, client_slug, item, description, carrier, tracking_number, status, eta, delivered_at, created_at, creator_production_id, clients(name), creator_productions!inner(creator_id, month, asset_name, product, prop)";
const PRODUCTIONS = "id, client_slug, month, asset_name, product, product_tracking, product_eta, product_stage, prop, prop_tracking, clients(name)";
const ASSIGNMENTS = "id, client_slug, tracking_number, product_delivered_at, delivery_notes, next_follow_up_at, clients(name)";

export async function loadCreatorShipments(creatorId: string, now: Date = new Date()): Promise<ShipmentLogEntry[]> {
  const [tracked, productions, assignments] = await Promise.all([
    unwrap(db.from("shipment_tracking").select<LogTracked[]>(TRACKED).eq("lane", "creator").eq("creator_productions.creator_id", creatorId).range(0, 999)),
    unwrap(db.from("creator_productions").select<LogProduction[]>(PRODUCTIONS).eq("creator_id", creatorId).range(0, 999)),
    unwrap(
      db.from("creator_assignments").select<LogAssignment[]>(ASSIGNMENTS).eq("creator_id", creatorId)
        .or("tracking_number.not.is.null,product_delivered_at.not.is.null,delivery_notes.not.is.null"),
    ),
  ]);
  return buildShipmentLog(tracked, productions, assignments, todayValue(now));
}
