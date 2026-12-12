// The shipment log on a creator's page (US-038): every shipment to the creator with its status
// and dates. It loads on its own, so a failed read shows here and leaves the rest of the page
// working. Shipments are changed on the Shipments and Tracking pages, linked below.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useRolePrefix } from "@/hooks/useRolePath";
import { loadCreatorShipments } from "./creatorShipmentLogApi";
import type { ShipmentLogEntry } from "./creatorShipmentLogModel";
import { formatDay } from "./model";

const date = (d: string | null) => (d ? formatDay(d) : "-");

export function CreatorShipmentLog({ creatorId }: { creatorId: string }) {
  const prefix = useRolePrefix();
  const [rows, setRows] = useState<ShipmentLogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await loadCreatorShipments(creatorId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the shipments.");
    }
  }, [creatorId]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section aria-label="Shipments" className="rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Shipments{rows ? ` (${rows.length})` : ""}</h2>
        <span className="ml-auto text-xs text-muted-foreground">
          Change them on <Link to={`${prefix}/production/shipments`} className="underline">Shipments</Link> or the <Link to={`${prefix}/talent/tracking`} className="underline">Tracking</Link> page.
        </span>
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-sm text-destructive">
          The shipments could not be loaded: {error}{" "}
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => void load()}>Try again</Button>
        </p>
      ) : !rows ? (
        <p className="mt-1 text-sm text-muted-foreground">Loading the shipments...</p>
      ) : rows.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Nothing has been shipped to this creator yet.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-2 font-medium">Client</th>
                <th className="py-1 pr-2 font-medium">What</th>
                <th className="py-1 pr-2 font-medium">Status</th>
                <th className="py-1 pr-2 font-medium">Tracking</th>
                <th className="py-1 pr-2 font-medium">Added</th>
                <th className="py-1 pr-2 font-medium">ETA</th>
                <th className="py-1 pr-2 font-medium">Delivered</th>
                <th className="py-1 font-medium">From</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t align-top" data-testid={`shipment-log-${r.key}`}>
                  <td className="py-1.5 pr-2">{r.clientName}</td>
                  <td className="py-1.5 pr-2">
                    {r.what}
                    {r.month && <span className="text-muted-foreground"> {r.month}</span>}
                    {r.notes && <div className="text-xs text-muted-foreground">{r.notes}</div>}
                  </td>
                  <td className="py-1.5 pr-2">{r.status}</td>
                  <td className="py-1.5 pr-2">
                    {r.links.length ? (
                      <span className="flex flex-wrap gap-x-2">
                        {r.links.map((l) => (
                          <a key={l.number} href={l.url} target="_blank" rel="noopener noreferrer" className="underline" title={`Track ${l.number}`}>
                            {l.carrier ?? "Track"} {l.number.length > 30 ? "link" : l.number}
                          </a>
                        ))}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{r.trackingNote ?? "No tracking yet"}</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2">{date(r.added)}</td>
                  <td className="py-1.5 pr-2">{date(r.eta)}</td>
                  <td className="py-1.5 pr-2">{date(r.deliveredAt)}</td>
                  <td className="py-1.5 text-xs text-muted-foreground">{r.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
