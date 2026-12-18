// Shipment watcher (US-022): types and wording for the changes the daily carrier check made.
// Pure helpers only; reads are in shipmentWatchApi.ts.

export interface StatusEvent {
  id: string;
  shipment_id: string | null;
  client_slug: string;
  client_name: string | null;
  contents: string | null;
  recipient: string | null;
  old_status: string;
  new_status: string;
  eta: string | null;
  slack_state: "pending" | "posted" | "not_configured" | "failed";
  created_at: string;
}

export interface WatchRun {
  ok?: boolean;
  status?: "done" | "not_configured" | "configured";
  checked?: number;
  changed?: number;
  unchanged?: number;
  errors?: number;
  stoppedEarly?: boolean;
}

export const SLACK_STATE_TEXT: Record<StatusEvent["slack_state"], string> = {
  pending: "Slack alert waiting",
  posted: "Posted to Slack",
  not_configured: "Not sent to Slack (Slack alerts are off)",
  failed: "Slack alert failed, will retry",
};

/** One sentence for the result of "Check carriers now". */
export function runSummary(run: WatchRun): string {
  if (run.status === "not_configured") return "Carrier tracking is not set up yet, so nothing was checked.";
  if (run.status !== "done") return "The carrier check did not finish.";
  const parts = [
    `Checked ${run.checked ?? 0} shipment${run.checked === 1 ? "" : "s"}`,
    `${run.changed ?? 0} changed`,
    run.errors ? `${run.errors} could not be checked` : null,
    run.stoppedEarly ? "stopped early, run again for the rest" : null,
  ];
  return `${parts.filter(Boolean).join(", ")}.`;
}

/** The note shown on a shipment whose last carrier lookup failed. */
export function carrierErrorNote(r: { carrier_check_error?: string | null }): string | null {
  const e = r.carrier_check_error?.trim();
  return e ? `Carrier check failed: ${e}` : null;
}
