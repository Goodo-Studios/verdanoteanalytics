// Shipment tracking (US-021): carrier, tracking number, status, ETA and delivered date for creator
// and studio shipments, kept in one place (shipment_tracking). A creator shipment linked to a
// creator tracking row writes that row's product (or prop) tracking, ETA and stage (a database
// trigger does it). Pure helpers only; reads and writes are in shipmentTrackingApi.ts.

import { KNOWN_CARRIERS, trackingLink, type TrackingLink } from "@/lib/carrierTracking";
import { publicLinkUrl } from "@/features/public-links/publicLinkApi";

/** Carriers that can be set by hand; left empty, the carrier is worked out from the number. */
export const CARRIERS = [...KNOWN_CARRIERS, "Other"] as const;
export const TRACKING_STATUSES = ["No tracking yet", "In transit", "Out for delivery", "Delivered", "Exception", "Creator confirmed received"] as const;
export type TrackingStatus = (typeof TRACKING_STATUSES)[number];
export const CREATOR_CONFIRMED: TrackingStatus = "Creator confirmed received";
/** "No tracking yet" for longer than this many days lists a shipment at the top. */
export const NO_TRACKING_DAYS = 3;

export type TrackingLane = "creator" | "studio";
export type TrackingItem = "product" | "prop";

export interface TrackedShipment {
  id: string;
  lane: TrackingLane;
  client_slug: string;
  creator_production_id: string | null;
  item: TrackingItem;
  studio_shipment_id: string | null;
  description: string | null;
  carrier: string | null;
  tracking_number: string | null;
  status: TrackingStatus;
  eta: string | null;
  delivered_at: string | null;
  status_changed_at: string;
  created_at: string;
  /** The secret in the client's no-login add-tracking link (US-047). Staff only. */
  client_token?: string | null;
  /** When the client entered the number through that link. */
  client_added_at?: string | null;
  /** US-022: when the daily carrier check last looked, and the error it logged if the lookup failed. */
  carrier_checked_at?: string | null;
  carrier_check_error?: string | null;
  creator_productions: { creator_name: string | null; asset_name: string | null; month: string } | null;
  studio_shipments: { description: string } | null;
}

export const TRACKED_COLUMNS =
  "id, lane, client_slug, creator_production_id, item, studio_shipment_id, description, carrier, tracking_number, status, eta, delivered_at, status_changed_at, created_at, client_token, client_added_at, carrier_checked_at, carrier_check_error, creator_productions(creator_name, asset_name, month), studio_shipments(description)";

export type TrackedField = "carrier" | "tracking_number" | "status" | "eta" | "delivered_at";

/** The product stage a creator tracking row shows for a status (same as the database trigger). */
export function productStageFor(status: TrackingStatus): string {
  switch (status) {
    case "No tracking yet": return "Product Requested";
    case "In transit":
    case "Out for delivery": return "In transit";
    case "Delivered":
    case "Creator confirmed received": return "Delivered";
    case "Exception": return "DELAY";
  }
}

export function isDelivered(r: Pick<TrackedShipment, "status">): boolean {
  return r.status === "Delivered" || r.status === CREATOR_CONFIRMED;
}

/** Whole days a shipment has sat at "No tracking yet", or null when it has tracking. */
export function daysWithoutTracking(r: Pick<TrackedShipment, "status" | "status_changed_at">, now: Date): number | null {
  if (r.status !== "No tracking yet") return null;
  return Math.floor((now.getTime() - Date.parse(r.status_changed_at)) / 86400000);
}

/** "No tracking yet" for more than three days. */
export function isStaleNoTracking(r: Pick<TrackedShipment, "status" | "status_changed_at">, now: Date): boolean {
  const d = daysWithoutTracking(r, now);
  return d !== null && d > NO_TRACKING_DAYS;
}

export function recipientOf(r: TrackedShipment): string {
  if (r.lane === "studio") return "Goodo studio";
  return (r.creator_productions?.creator_name ?? "").trim() || "Creator row";
}

export function contentsOf(r: TrackedShipment): string {
  if (r.lane === "studio") return (r.studio_shipments?.description ?? r.description ?? "").trim() || "Studio shipment";
  const asset = (r.creator_productions?.asset_name ?? "").trim();
  return `${r.item === "prop" ? "Prop" : "Product"}${asset ? ` for ${asset}` : ""}`;
}

/**
 * Stale "No tracking yet" first (longest waiting first), then shipments still on the way by ETA
 * (soonest first, no ETA after), then delivered ones (latest first).
 */
export function sortTracked(rows: TrackedShipment[], now: Date): TrackedShipment[] {
  const group = (r: TrackedShipment) => (isStaleNoTracking(r, now) ? 0 : isDelivered(r) ? 2 : 1);
  return [...rows].sort((a, b) => {
    const g = group(a) - group(b);
    if (g) return g;
    if (group(a) === 0) return a.status_changed_at.localeCompare(b.status_changed_at);
    if (group(a) === 2) return (b.delivered_at ?? "").localeCompare(a.delivered_at ?? "");
    return (a.eta ?? "9999-12-31").localeCompare(b.eta ?? "9999-12-31") || a.created_at.localeCompare(b.created_at);
  });
}

/** A typed value as it is saved: blanks become null; dates must be YYYY-MM-DD. */
export function trackedValue(field: TrackedField, raw: string): string | null {
  const t = raw.trim();
  if (!t) {
    if (field === "status") throw new Error("Pick a status.");
    return null;
  }
  if ((field === "eta" || field === "delivered_at") && !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error("Pick a date.");
  if (field === "tracking_number" && t.length > 100) throw new Error("The tracking number must be 100 characters or fewer.");
  return t;
}

/** The tracking link: the carrier set by hand (unless "Other"), else detected from the number, else a universal lookup. */
export function shipmentLink(r: Pick<TrackedShipment, "carrier" | "tracking_number">): TrackingLink | null {
  return trackingLink(r.tracking_number, r.carrier === "Other" ? null : r.carrier);
}

// ---------------------------------------------------------------- client tracking link (US-047)

/** A product shipment with no tracking number this many business days after the request gets a nudge. */
export const NUDGE_BUSINESS_DAYS = 2;

/** The no-login address the client opens to add the tracking number. */
export function clientTrackingUrl(token: string, origin?: string): string {
  return publicLinkUrl("shipment", token, origin);
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Monday to Friday days after the request day, up to and including today. A Friday request is 1 on Monday, 2 on Tuesday. */
export function businessDaysSince(fromIso: string, now: Date): number {
  const from = startOfDay(new Date(fromIso));
  const end = startOfDay(now);
  let n = 0;
  for (const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1); d <= end; d.setDate(d.getDate() + 1)) {
    const day = d.getDay();
    if (day !== 0 && day !== 6) n += 1;
  }
  return n;
}

/** A creator product shipment still at "No tracking yet" with no number, two business days after the request. */
export function isNudgeDue(r: Pick<TrackedShipment, "lane" | "item" | "status" | "tracking_number" | "created_at">, now: Date): boolean {
  return r.lane === "creator" && r.item === "product" && r.status === "No tracking yet" && !(r.tracking_number ?? "").trim()
    && businessDaysSince(r.created_at, now) >= NUDGE_BUSINESS_DAYS;
}

export interface MessageParts {
  clientName: string;
  assetName: string | null;
  link: string;
}

/** The product request message Ellie copies to the client. It carries the add-tracking link. */
export function trackingRequestMessage(p: MessageParts): string {
  const forAsset = p.assetName ? ` for ${p.assetName}` : "";
  return `Hi ${p.clientName} team! We are ready to send product to the creator${forAsset}. Once it ships, please add the tracking number here (no login needed): ${p.link}\n\nThank you!`;
}

/** The ready-to-copy nudge when no tracking number has come in. */
export function trackingNudgeMessage(p: MessageParts): string {
  const forAsset = p.assetName ? ` for ${p.assetName}` : "";
  return `Hi ${p.clientName} team! Just checking in on the tracking number for the creator's product${forAsset}. You can add it here whenever it is ready (no login needed): ${p.link}\n\nThank you!`;
}
