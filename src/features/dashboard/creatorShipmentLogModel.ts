// The shipment log on a creator's page (US-038): every shipment to that creator, from all three
// places one can be recorded, with its status and dates.
//   - shipment_tracking (US-021): creator shipments linked to one of the creator's tracking rows.
//   - creator_productions (the Tracking table): a product or prop tracking cell with no linked
//     shipment for that item (a linked one is already listed from shipment_tracking).
//   - creator_assignments: the delivery fields on the Creator pipeline (the Shipments creators lane).
// Pure helpers only; the reads are in creatorShipmentLogApi.ts and the section is CreatorShipmentLog.tsx. Tracking links use the US-021
// carrier detection.
import { extractTracking, type TrackingLink } from "@/lib/carrierTracking";
import { isDelivered, shipmentLink, type TrackingItem, type TrackingStatus } from "./shipmentTrackingModel";
import { STATUS_LABELS, shipmentStatus } from "./shipmentsModel";

type ClientName = { name: string } | null;

export interface LogTracked {
  id: string;
  client_slug: string;
  item: TrackingItem;
  description: string | null;
  carrier: string | null;
  tracking_number: string | null;
  status: TrackingStatus;
  eta: string | null;
  delivered_at: string | null;
  created_at: string;
  creator_production_id: string | null;
  clients: ClientName;
  creator_productions: { month: string; asset_name: string | null; product: string | null; prop: string | null } | null;
}

export interface LogProduction {
  id: string;
  client_slug: string;
  month: string;
  asset_name: string | null;
  product: string | null;
  product_tracking: string | null;
  product_eta: string | null;
  product_stage: string | null;
  prop: string | null;
  prop_tracking: string | null;
  clients: ClientName;
}

export interface LogAssignment {
  id: string;
  client_slug: string;
  tracking_number: string | null;
  product_delivered_at: string | null;
  delivery_notes: string | null;
  next_follow_up_at: string | null;
  clients: ClientName;
}

export type ShipmentLogSource = "Shipments" | "Tracking table" | "Creator pipeline";

export interface ShipmentLogEntry {
  key: string;
  clientSlug: string;
  clientName: string;
  /** What was sent, for example "Product: Lip oil (Spring hook)". */
  what: string;
  /** The tracking row's month (YYYY-MM), when the shipment belongs to one. */
  month: string | null;
  status: string;
  delivered: boolean;
  /** YYYY-MM-DD dates. */
  added: string | null;
  eta: string | null;
  deliveredAt: string | null;
  links: TrackingLink[];
  /** The tracking text as typed when no number could be read from it ("N/A", a note). */
  trackingNote: string | null;
  notes: string | null;
  source: ShipmentLogSource;
}

const day = (ts: string | null | undefined) => (ts ? ts.slice(0, 10) : null);
const clean = (t: string | null | undefined) => (t ?? "").trim() || null;

function describe(item: TrackingItem, thing: string | null, asset: string | null): string {
  const label = item === "prop" ? "Prop" : "Product";
  const name = clean(thing);
  const a = clean(asset);
  return `${label}${name ? `: ${name}` : ""}${a ? ` (${a})` : ""}`;
}

function linksAndNote(text: string | null): { links: TrackingLink[]; trackingNote: string | null } {
  const links = extractTracking(text);
  return { links, trackingNote: links.length ? null : clean(text) };
}

export function fromTracked(r: LogTracked): ShipmentLogEntry {
  const p = r.creator_productions;
  const link = shipmentLink(r);
  return {
    key: `shipment:${r.id}`, clientSlug: r.client_slug, clientName: r.clients?.name ?? r.client_slug,
    what: clean(r.description) ?? describe(r.item, r.item === "prop" ? p?.prop ?? null : p?.product ?? null, p?.asset_name ?? null),
    month: p?.month ?? null, status: r.status, delivered: isDelivered(r), added: day(r.created_at), eta: r.eta, deliveredAt: r.delivered_at,
    links: link ? [link] : [], trackingNote: link ? null : clean(r.tracking_number), notes: null, source: "Shipments",
  };
}

/** The product and prop shipments on one tracking row that have no linked shipment record. */
export function fromProduction(r: LogProduction, linked: Set<string>): ShipmentLogEntry[] {
  const out: ShipmentLogEntry[] = [];
  const base = { clientSlug: r.client_slug, clientName: r.clients?.name ?? r.client_slug, month: r.month, added: null, notes: null, source: "Tracking table" as const };
  if (!linked.has(`${r.id}:product`) && (clean(r.product_tracking) || r.product_stage || r.product_eta)) {
    const stage = r.product_stage ?? (clean(r.product_tracking) ? "Tracking added" : "Product Requested");
    out.push({
      ...base, key: `production:${r.id}:product`, what: describe("product", r.product, r.asset_name), status: stage, delivered: stage === "Delivered",
      eta: r.product_eta, deliveredAt: null, ...linksAndNote(r.product_tracking),
    });
  }
  if (!linked.has(`${r.id}:prop`) && clean(r.prop_tracking)) {
    out.push({
      ...base, key: `production:${r.id}:prop`, what: describe("prop", r.prop, r.asset_name), status: "Tracking added", delivered: false,
      eta: null, deliveredAt: null, ...linksAndNote(r.prop_tracking),
    });
  }
  return out;
}

export function fromAssignment(r: LogAssignment, today: string): ShipmentLogEntry {
  const status = shipmentStatus({
    deliveredAt: r.product_delivered_at, expectedDeliveryAt: null, shippedAt: null, trackingNumber: r.tracking_number,
    footageDueAt: r.product_delivered_at === null ? null : r.next_follow_up_at,
  }, today);
  return {
    key: `assignment:${r.id}`, clientSlug: r.client_slug, clientName: r.clients?.name ?? r.client_slug, what: "Product", month: null,
    status: STATUS_LABELS[status], delivered: r.product_delivered_at !== null, added: null, eta: null, deliveredAt: r.product_delivered_at,
    ...linksAndNote(r.tracking_number), notes: clean(r.delivery_notes), source: "Creator pipeline",
  };
}

/** The date a shipment sorts by: delivered, else expected, else added, else its month. */
const sortDate = (e: ShipmentLogEntry) => e.deliveredAt ?? e.eta ?? e.added ?? (e.month ? `${e.month}-01` : "");

/** Every shipment to the creator: ones still on the way first, then delivered ones; newest first within each. */
export function buildShipmentLog(tracked: LogTracked[], productions: LogProduction[], assignments: LogAssignment[], today: string): ShipmentLogEntry[] {
  const linked = new Set(tracked.filter((t) => t.creator_production_id).map((t) => `${t.creator_production_id}:${t.item}`));
  const all = [
    ...tracked.map(fromTracked),
    ...productions.flatMap((p) => fromProduction(p, linked)),
    ...assignments.map((a) => fromAssignment(a, today)),
  ];
  return all.sort((a, b) => Number(a.delivered) - Number(b.delivered) || sortDate(b).localeCompare(sortDate(a)) || a.key.localeCompare(b.key));
}
