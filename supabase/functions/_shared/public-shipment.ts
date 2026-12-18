// The public "add tracking" page (US-047), behind the `public-link` function. One link per product
// shipment; the client opens it with no login and enters the tracking number and carrier.
//
// get returns only the client's name, what is being shipped, and the tracking number, carrier and
// status already on the shipment. Nothing about the creator, the address or any other client leaves
// the database function, and this file passes on exactly those keys. set records the number and
// carrier; the database function validates them and refuses a delivered shipment.
import { jsonResponse, statusResponse } from "./public-link.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export const SHIPMENT_CARRIERS = ["UPS", "USPS", "FedEx", "DHL", "OnTrac", "Amazon", "SPX", "CIRRO", "Canada Post", "Other"];

export async function getShipment(db: Db, tokenHash: string): Promise<Response> {
  const { data, error } = await db.rpc("public_shipment_get", { p_token_hash: tokenHash });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status !== "ok") return statusResponse(String(data.status));
  return jsonResponse({
    client_name: str(data.client_name) ?? "",
    item: data.item === "prop" ? "prop" : "product",
    tracking_number: str(data.tracking_number),
    carrier: str(data.carrier),
    shipment_status: str(data.shipment_status) ?? "",
    delivered: data.delivered === true,
  });
}

export async function setShipment(db: Db, tokenHash: string, body: Record<string, unknown>): Promise<Response> {
  const number = str(body.tracking_number)?.slice(0, 200) ?? "";
  const carrierRaw = str(body.carrier)?.trim() ?? "";
  const carrier = carrierRaw && SHIPMENT_CARRIERS.includes(carrierRaw) ? carrierRaw : null;
  if (carrierRaw && !carrier) return jsonResponse({ error: "invalid" }, 400);
  const { data, error } = await db.rpc("public_shipment_set", {
    p_token_hash: tokenHash,
    p_carrier: carrier,
    p_tracking_number: number,
  });
  if (error) return jsonResponse({ error: "server_error" }, 500);
  if (data === "ok") return jsonResponse({ ok: true });
  if (data === "invalid") return jsonResponse({ error: "invalid" }, 400);
  if (data === "delivered") return jsonResponse({ error: "delivered" }, 409);
  return statusResponse(String(data));
}
