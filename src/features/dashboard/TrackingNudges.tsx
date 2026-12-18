// Creators > Tracking (US-047): product shipments still waiting on a tracking number two business
// days after the request. Each one has a ready-to-copy nudge with the client's no-login add-tracking
// link, so Ellie does not chase by hand. Nothing is sent: she copies the message.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ensureClientLink, loadTracked } from "./shipmentTrackingApi";
import { clientTrackingUrl, isNudgeDue, recipientOf, trackingNudgeMessage, type TrackedShipment } from "./shipmentTrackingModel";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Shipments due a nudge, for one client or (empty slug) every client. */
export function TrackingNudges({ clientSlug, clientName }: { clientSlug: string; clientName: (slug: string) => string }) {
  const [rows, setRows] = useState<TrackedShipment[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await loadTracked();
      const now = new Date();
      setRows(all.filter((r) => (!clientSlug || r.client_slug === clientSlug) && isNudgeDue(r, now)));
      setError(null);
    } catch {
      setRows([]);
      setError("Could not check which shipments are waiting on tracking numbers.");
    }
  }, [clientSlug]);
  useEffect(() => {
    void load();
  }, [load]);

  const copy = async (r: TrackedShipment) => {
    setNotice(null);
    setError(null);
    try {
      const token = r.client_token || (await ensureClientLink(r.id));
      const text = trackingNudgeMessage({ clientName: clientName(r.client_slug), assetName: r.creator_productions?.asset_name ?? null, link: clientTrackingUrl(token) });
      setNotice((await copyText(text)) ? "Nudge copied." : `Copy the message: ${text}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The link could not be made.");
    }
  };

  if (!rows?.length && !error) return null;
  return (
    <section aria-label="Waiting on tracking numbers" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="tracking-nudges">
      <h2 className="font-semibold">Waiting on tracking numbers ({rows?.length ?? 0})</h2>
      <p className="text-xs text-muted-foreground">No tracking number two business days after the request. Copy the nudge and send it yourself.</p>
      {notice && <p role="status" className="text-xs">{notice}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <ul className="mt-1">
        {(rows ?? []).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-1" data-testid={`nudge-${r.id}`}>
            <span>{clientName(r.client_slug)}: {recipientOf(r)}{r.creator_productions?.asset_name ? `, ${r.creator_productions.asset_name}` : ""}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void copy(r)}>Copy nudge</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
