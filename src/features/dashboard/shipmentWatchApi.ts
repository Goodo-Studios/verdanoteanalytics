// Reads for the shipment watcher panel (US-022) and the "Check carriers now" button. The daily
// check itself runs in the shipment-watch edge function (pg_cron); this only shows what it did.
// Events are read through the signed-in user's session, so the staff-only row rules decide.
import { supabase } from "@/integrations/supabase/client";
import { db, unwrap } from "./api";
import type { StatusEvent, WatchRun } from "./shipmentWatchModel";

export async function loadStatusEvents(): Promise<StatusEvent[]> {
  return unwrap(
    db.from("shipment_status_events")
      .select<StatusEvent[]>("id, shipment_id, client_slug, client_name, contents, recipient, old_status, new_status, eta, slack_state, created_at")
      .order("created_at", { ascending: false })
      .range(0, 29),
  );
}

/**
 * Whether carrier tracking is set up. Anything but a clear "configured" (not set up, an error, a
 * login that is not staff) reads as not set up, so the page never shows a button that cannot work.
 */
export async function loadWatchConfigured(): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke("shipment-watch", { body: { action: "status" } });
    return !error && (data as WatchRun | null)?.status === "configured";
  } catch {
    return false;
  }
}

/** Runs the daily check now. Needs a staff login; the function refuses anyone else. */
export async function runShipmentWatch(): Promise<WatchRun> {
  const { data, error } = await supabase.functions.invoke("shipment-watch", { body: {} });
  if (error) throw new Error("The carrier check could not be run.");
  return data as WatchRun;
}
