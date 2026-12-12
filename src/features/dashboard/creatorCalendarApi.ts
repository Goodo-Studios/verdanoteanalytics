// Reads for Creators > Calendar (US-030). Every call runs through the signed-in user's session, so
// the staff-only row rules on creator_productions and creator_assignments decide what comes back.
import { db, unwrap } from "./api";
import { pairKey, type CalendarAssignmentRow, type CalendarTrackingRow } from "./creatorCalendarModel";

const TRACKING_FIELDS = "id, month, client_slug, asset_name, creator_id, creator_name, contract_start, product_eta, footage_due, footage_received";
const ASSIGNMENT_FIELDS = "id, creator_id, client_slug, stage, product_delivered_at, next_follow_up_at, next_follow_up_source, dashboard_creators(name)";

interface AssignmentWithName extends Omit<CalendarAssignmentRow, "creator_name"> {
  dashboard_creators: { name: string } | null;
}

export interface CreatorCalendarData {
  tracking: CalendarTrackingRow[];
  assignments: CalendarAssignmentRow[];
  /** pairKey of every creator and client that has a tracking row (any month). */
  trackedPairs: Set<string>;
}

const between = (field: string, from: string, to: string) => `and(${field}.gte.${from},${field}.lte.${to})`;

/** Every dated item between two days (YYYY-MM-DD), for one client or (client "") every client. */
export async function loadCreatorCalendar(from: string, to: string, clientSlug: string): Promise<CreatorCalendarData> {
  let tq = db.from("creator_productions").select<CalendarTrackingRow[]>(TRACKING_FIELDS)
    .or([between("contract_start", from, to), between("product_eta", from, to), between("footage_due", from, to)].join(","));
  let aq = db.from("creator_assignments").select<AssignmentWithName[]>(ASSIGNMENT_FIELDS)
    .or([between("product_delivered_at", from, to), between("next_follow_up_at", from, to)].join(","));
  if (clientSlug) {
    tq = tq.eq("client_slug", clientSlug);
    aq = aq.eq("client_slug", clientSlug);
  }
  const [tracking, raw] = await Promise.all([unwrap(tq.order("created_at").range(0, 1999)), unwrap(aq.range(0, 1999))]);
  const assignments: CalendarAssignmentRow[] = raw.map(({ dashboard_creators, ...a }) => ({ ...a, creator_name: dashboard_creators?.name ?? null }));
  const trackedPairs = new Set<string>();
  const creatorIds = [...new Set(assignments.map((a) => a.creator_id))];
  if (creatorIds.length) {
    const pairs = await unwrap(db.from("creator_productions").select<{ creator_id: string | null; client_slug: string }[]>("creator_id, client_slug").in("creator_id", creatorIds).range(0, 4999));
    for (const p of pairs) trackedPairs.add(pairKey(p.creator_id, p.client_slug));
  }
  return { tracking, assignments, trackedPairs };
}
