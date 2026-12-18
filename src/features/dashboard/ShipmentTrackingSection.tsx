// Shipments > Tracking (US-021): carrier, tracking number, status, ETA and delivered date for each
// creator or studio shipment, in one place, edited in place. A creator shipment is linked to a
// creator tracking row (Creators > Tracking) as its product or prop, and that row's product
// tracking, ETA and stage then come from here. "Creator confirmed received" needs no tracking
// number and dates the delivery today. Shipments at "No tracking yet" for more than 3 days are
// listed first. The carrier is worked out from the tracking number unless it is set by hand,
// and the number links to that carrier's page (or a universal lookup).
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState, useConfirm } from "@/components/page-kit";
import type { BrandOption } from "./api";
import { addTracked, deleteTracked, ensureClientLink, loadProductionChoices, loadTracked, markCreatorConfirmed, saveTracked, type ProductionChoice } from "./shipmentTrackingApi";
import {
  CARRIERS,
  CREATOR_CONFIRMED,
  clientTrackingUrl,
  trackingRequestMessage,
  TRACKING_STATUSES,
  contentsOf,
  daysWithoutTracking,
  isDelivered,
  isStaleNoTracking,
  recipientOf,
  shipmentLink,
  sortTracked,
  trackedValue,
  type TrackedField,
  type TrackedShipment,
  type TrackingItem,
  type TrackingLane,
} from "./shipmentTrackingModel";
import { carrierErrorNote } from "./shipmentWatchModel";
import type { StudioShipment } from "./shipmentsModel";

const INPUT = "h-8 w-full rounded border border-input bg-background px-1 text-xs";

function TrackingInput({ row, onSave }: { row: TrackedShipment; onSave: (v: string) => void }) {
  const value = row.tracking_number ?? "";
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input aria-label={`Tracking number for ${recipientOf(row)}`} className={INPUT} value={draft} placeholder="No tracking yet" onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft.trim() !== value.trim()) onSave(draft); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
  );
}

function AddShipment({ lane, brands, studio, onAdded, onError }: {
  lane: TrackingLane;
  brands: BrandOption[];
  studio: StudioShipment[];
  onAdded: () => void;
  onError: (m: string) => void;
}) {
  const [client, setClient] = useState("");
  const [choices, setChoices] = useState<ProductionChoice[] | null>(null);
  const [production, setProduction] = useState("");
  const [item, setItem] = useState<TrackingItem>("product");
  const [studioId, setStudioId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setProduction("");
    setStudioId("");
    setChoices(null);
    if (lane === "creator" && client) loadProductionChoices(client).then(setChoices, () => setChoices([]));
  }, [client, lane]);

  const ready = client && (lane === "creator" ? production : studioId);
  const add = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await addTracked(lane === "creator" ? { lane, client_slug: client, creator_production_id: production, item } : { lane, client_slug: client, studio_shipment_id: studioId });
      setProduction("");
      setStudioId("");
      onAdded();
    } catch (e) {
      onError(e instanceof Error && /duplicate|23505/i.test(e.message) ? "That shipment is already tracked." : e instanceof Error ? e.message : "The shipment could not be added.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-end gap-2 text-xs" data-testid="add-tracked-shipment">
      <label className="flex flex-col">Shipment for
        <select aria-label="Client for the new shipment" className={INPUT} value={client} onChange={(e) => setClient(e.target.value)}>
          <option value="">Pick a client</option>
          {brands.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
        </select>
      </label>
      {lane === "creator" ? (
        <>
          <label className="flex flex-col">Creator tracking row
            <select aria-label="Creator tracking row" className={INPUT} value={production} disabled={!client} onChange={(e) => setProduction(e.target.value)}>
              <option value="">{!client ? "Pick a client first" : choices === null ? "Loading..." : choices.length ? "Pick the creator and asset" : "No creator rows for this client"}</option>
              {(choices ?? []).map((c) => <option key={c.id} value={c.id}>{`${c.creator_name || "Unnamed creator"}${c.asset_name ? ` - ${c.asset_name}` : ""} (${c.month})`}</option>)}
            </select>
          </label>
          <label className="flex flex-col">Item
            <select aria-label="Item shipped" className={INPUT} value={item} onChange={(e) => setItem(e.target.value as TrackingItem)}>
              <option value="product">Product</option>
              <option value="prop">Prop</option>
            </select>
          </label>
        </>
      ) : (
        <label className="flex flex-col">Studio shipment
          <select aria-label="Studio shipment" className={INPUT} value={studioId} disabled={!client} onChange={(e) => setStudioId(e.target.value)}>
            <option value="">{client ? "Pick the shipment" : "Pick a client first"}</option>
            {studio.filter((s) => s.client_slug === client).map((s) => <option key={s.id} value={s.id}>{s.description}</option>)}
          </select>
        </label>
      )}
      <Button type="button" size="sm" variant="outline" disabled={!ready || busy} onClick={() => void add()}>Track shipment</Button>
    </div>
  );
}

export function ShipmentTrackingSection({ lane, brands, studio, clientName, showCarrierErrors = false }: {
  lane: TrackingLane;
  brands: BrandOption[];
  studio: StudioShipment[];
  clientName: (slug: string) => string;
  /** Carrier errors from the daily check; shown only while carrier tracking is set up. */
  showCarrierErrors?: boolean;
}) {
  const [rows, setRows] = useState<TrackedShipment[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
  const now = new Date();

  const load = useCallback(async () => {
    try {
      setRows(await loadTracked());
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load shipment tracking.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const shown = sortTracked((rows ?? []).filter((r) => r.lane === lane), now);
  const stale = shown.filter((r) => isStaleNoTracking(r, now)).length;

  const save = async (row: TrackedShipment, field: TrackedField, raw: string) => {
    let value: string | null;
    try {
      value = trackedValue(field, raw);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the value.");
      return;
    }
    setError(null);
    try {
      await saveTracked(row.id, { [field]: value });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The change could not be saved.");
    }
    void load();
  };

  const confirmed = async (row: TrackedShipment) => {
    setError(null);
    try {
      await markCreatorConfirmed(row.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The change could not be saved.");
    }
    void load();
  };

  // US-047: the product request message with the client's no-login add-tracking link.
  const copyRequest = async (row: TrackedShipment) => {
    setError(null);
    setNotice(null);
    try {
      const token = row.client_token || (await ensureClientLink(row.id));
      const text = trackingRequestMessage({ clientName: clientName(row.client_slug), assetName: row.creator_productions?.asset_name ?? null, link: clientTrackingUrl(token) });
      let copied = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        copied = false;
      }
      setNotice(copied ? "Product request copied, with the tracking link." : `Copy the message: ${text}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The tracking link could not be made.");
    }
    void load();
  };

  const remove = async (row: TrackedShipment) => {
    if (!(await confirm({ title: `Stop tracking the shipment to ${recipientOf(row)}?`, description: "This removes the tracking record. A linked creator row keeps the values it has now.", actionLabel: "Remove" }))) return;
    try {
      await deleteTracked(row.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The shipment could not be removed.");
    }
    void load();
  };

  return (
    <section className="space-y-2 rounded-lg border p-3" aria-label="Shipment tracking" data-testid="shipment-tracking">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-sm font-semibold">Tracking</h2>
        <p className="text-xs text-muted-foreground">
          Carrier, tracking number, status and ETA in one place.{lane === "creator" ? " A creator shipment fills in product tracking, ETA and product stage on its row in Creators > Tracking." : ""}
          {stale ? ` ${stale} with no tracking for more than 3 days, listed first.` : ""}
        </p>
      </div>
      <AddShipment lane={lane} brands={brands} studio={studio} onAdded={() => void load()} onError={setError} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !rows ? (
        <LoadingState label="Loading shipment tracking" />
      ) : shown.length === 0 ? (
        <EmptyState title={lane === "creator" ? "No creator shipments tracked yet." : "No studio shipments tracked yet."} />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-[60rem] text-left text-xs">
            <thead>
              <tr className="border-b">
                {["Client", "Recipient", "Contents", "Carrier", "Tracking number", "Status", "ETA", "Delivered", ""].map((h) => <th key={h} scope="col" className="px-1 py-1 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const staleRow = isStaleNoTracking(r, now);
                const link = shipmentLink(r);
                return (
                  <tr key={r.id} data-testid={`tracked-${r.id}`} data-stale={staleRow ? "true" : undefined} className={`border-b ${staleRow ? "bg-red-50" : ""}`}>
                    <td className="px-1 py-1">{clientName(r.client_slug)}</td>
                    <td className="px-1 py-1">{recipientOf(r)}</td>
                    <td className="px-1 py-1">{contentsOf(r)}{staleRow ? <span className="block font-semibold text-red-900">No tracking for {daysWithoutTracking(r, now)} days</span> : null}{showCarrierErrors && carrierErrorNote(r) ? <span className="block font-semibold text-red-900" data-testid={`carrier-error-${r.id}`}>{carrierErrorNote(r)}</span> : null}</td>
                    <td className="px-1 py-1">
                      <select aria-label={`Carrier for ${recipientOf(r)}`} className={INPUT} value={r.carrier ?? ""} onChange={(e) => void save(r, "carrier", e.target.value)}>
                        <option value="">{link?.carrier && !r.carrier ? `Detected: ${link.carrier}` : "Detect from number"}</option>
                        {CARRIERS.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                    <td className="px-1 py-1">
                      <div className="flex items-center gap-1"><TrackingInput row={r} onSave={(v) => void save(r, "tracking_number", v)} />{link ? <a href={link.url} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap underline" data-testid={`track-link-${r.id}`}>{link.carrier ?? "Track"}</a> : null}</div>
                    </td>
                    <td className="px-1 py-1">
                      <select aria-label={`Status for ${recipientOf(r)}`} className={INPUT} value={r.status} onChange={(e) => void save(r, "status", e.target.value)}>
                        {TRACKING_STATUSES.filter((s) => r.lane === "creator" || s !== CREATOR_CONFIRMED).map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td className="px-1 py-1"><input type="date" aria-label={`ETA for ${recipientOf(r)}`} className={INPUT} value={r.eta ?? ""} onChange={(e) => void save(r, "eta", e.target.value)} /></td>
                    <td className="px-1 py-1"><input type="date" aria-label={`Delivered date for ${recipientOf(r)}`} className={INPUT} value={r.delivered_at ?? ""} onChange={(e) => void save(r, "delivered_at", e.target.value)} /></td>
                    <td className="whitespace-nowrap px-1 py-1">
                      {r.lane === "creator" && r.item === "product" && !isDelivered(r) ? <Button type="button" size="sm" variant="outline" className="mr-1 h-7 text-xs" onClick={() => void copyRequest(r)}>Copy request</Button> : null}
                      {r.client_added_at ? <span className="mr-1 text-xs text-muted-foreground" data-testid={`client-added-${r.id}`}>Client added it</span> : null}
                      {r.lane === "creator" && !isDelivered(r) ? <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => void confirmed(r)}>Creator confirmed received</Button> : null}
                      <Button type="button" variant="link" size="sm" className="h-auto p-0 pl-2 text-xs" aria-label={`Stop tracking the shipment to ${recipientOf(r)}`} onClick={() => void remove(r)}>Remove</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {dialog}
    </section>
  );
}
