// Reads for Production > Overview (US-039). Every call runs through the signed-in user's session, so
// the staff-only row rules on shoots, call_sheets, shoot_assets and creator_productions apply.
import { db, unwrap } from "./api";
import { TRACKING_COLUMNS, type TrackingRow } from "./creatorTrackingModel";
import type { OverviewShoot } from "./productionOverviewModel";

export interface ProductionOverviewData {
  shoots: OverviewShoot[];
  tracking: TrackingRow[];
}

/** Shoots from `today` on (with call sheets and linked assets) and this month's tracking rows. */
export async function loadProductionOverview(today: string, month: string): Promise<ProductionOverviewData> {
  const [shoots, tracking] = await Promise.all([
    unwrap(db.from("shoots").select<OverviewShoot[]>("id, client_slug, shoot_date, call_sheets(id, revoked), shoot_assets(clickup_task_id, client_slug)").gte("shoot_date", today).order("shoot_date").range(0, 999)),
    unwrap(db.from("creator_productions").select<TrackingRow[]>(TRACKING_COLUMNS).eq("month", month).range(0, 1999)),
  ]);
  return { shoots, tracking };
}
