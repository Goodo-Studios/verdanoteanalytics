// Shipments > recent status changes (US-022): what the daily carrier check changed, with the old
// and new status and whether its Slack alert went out, plus a button to run the check now.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { loadStatusEvents, loadWatchConfigured, runShipmentWatch } from "./shipmentWatchApi";
import { runSummary, SLACK_STATE_TEXT, type StatusEvent } from "./shipmentWatchModel";

/**
 * Shows nothing until carrier tracking is known to be set up (the free carrier links are the way
 * to track while it is not), and tells the page, so the page can hide carrier errors too.
 */
export function ShipmentWatchPanel({ onChecked, onConfigured }: { onChecked?: () => void; onConfigured?: (configured: boolean) => void }) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [events, setEvents] = useState<StatusEvent[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEvents(await loadStatusEvents());
    } catch {
      setEvents([]);
    }
  }, []);
  useEffect(() => {
    let live = true;
    void loadWatchConfigured().then((c) => {
      if (!live) return;
      setConfigured(c);
      onConfigured?.(c);
      if (c) void load();
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const check = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(runSummary(await runShipmentWatch()));
      await load();
      onChecked?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The carrier check could not be run.");
    } finally {
      setBusy(false);
    }
  };

  if (!configured) return null;
  return (
    <section className="space-y-2 rounded-lg border p-3" aria-label="Carrier status changes" data-testid="shipment-watch">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Carrier status changes</h2>
        <p className="text-xs text-muted-foreground">Checked once a day for every shipment with a tracking number. Each change is also posted once to #03-production-planning.</p>
        <Button type="button" size="sm" variant="outline" className="ml-auto h-7 text-xs" disabled={busy} onClick={() => void check()}>{busy ? "Checking..." : "Check carriers now"}</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
      {events && events.length === 0 ? (
        <p className="text-xs text-muted-foreground">No status changes from the carrier check yet.</p>
      ) : (
        <ul className="space-y-1 text-xs" data-testid="shipment-watch-events">
          {(events ?? []).map((e) => (
            <li key={e.id} data-testid={`watch-event-${e.id}`}>
              <span className="font-medium">{e.client_name || e.client_slug}</span>
              {e.contents ? `, ${e.contents}` : ""}: {e.old_status} to <span className="font-medium">{e.new_status}</span>
              {e.eta && e.new_status !== "Delivered" ? `, ETA ${e.eta}` : ""}
              <span className="text-muted-foreground"> ({new Date(e.created_at).toLocaleDateString()}, {SLACK_STATE_TEXT[e.slack_state] ?? e.slack_state})</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
