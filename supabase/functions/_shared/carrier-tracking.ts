// The one place that talks to a carrier tracking service (US-022). Today that is 17TRACK
// (api.17track.net, v2.2): one tracking number in, the carrier worked out by the service (UPS,
// FedEx, USPS, DHL and more), a status, an ETA and a delivered date out. To swap services, write
// another client with the same `track(number)` shape and change the one line in shipment-watch
// that builds it; nothing else knows which service is behind it.
//
// Nothing here logs or returns the API key. Errors carry a short plain message only.

export type WatchedStatus = "In transit" | "Out for delivery" | "Delivered" | "Exception";

export type CarrierResult =
  /** status null: the carrier has no usable status yet (not found, label created), so keep the current one. */
  | { kind: "ok"; status: WatchedStatus | null; eta: string | null; deliveredAt: string | null }
  | { kind: "error"; message: string };

export interface CarrierClient {
  track(number: string): Promise<CarrierResult>;
}

export type CarrierFetch = (input: string, init: RequestInit) => Promise<Response>;

export const CARRIER_API_BASE = "https://api.17track.net/track/v2.2";
/** 17TRACK's "this number is not registered yet" rejection. */
const NOT_REGISTERED = -18019902;

/** The service's own status words mapped onto the Shipments statuses. null: no usable status. */
export function mapCarrierStatus(raw: unknown): WatchedStatus | null {
  switch (typeof raw === "string" ? raw : "") {
    case "InTransit":
      return "In transit";
    case "OutForDelivery":
    case "AvailableForPickup":
      return "Out for delivery";
    case "Delivered":
      return "Delivered";
    case "Exception":
    case "DeliveryFailure":
    case "Expired":
      return "Exception";
    default:
      // NotFound, InfoReceived, or a word we do not know: leave the shipment as it is.
      return null;
  }
}

const DATE = /^(\d{4}-\d{2}-\d{2})/;
const dateOf = (v: unknown): string | null => {
  const m = typeof v === "string" ? DATE.exec(v) : null;
  return m ? m[1] : null;
};

interface Json { [k: string]: unknown }
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});

/** Reads one accepted entry of a gettrackinfo answer. */
export function parseTrackInfo(entry: unknown): CarrierResult {
  const info = obj(obj(entry).track_info);
  const status = mapCarrierStatus(obj(info.latest_status).status);
  const eta = dateOf(obj(obj(info.time_metrics).estimated_delivery_date).from) ?? dateOf(obj(obj(info.time_metrics).estimated_delivery_date).to);
  let deliveredAt: string | null = null;
  if (status === "Delivered") {
    const latest = obj(info.latest_event);
    deliveredAt = dateOf(latest.time_iso) ?? dateOf(latest.time_utc);
  }
  return { kind: "ok", status, eta: status === "Delivered" ? null : eta, deliveredAt };
}

export interface CarrierClientOptions {
  apiKey: string;
  fetch?: CarrierFetch;
  timeoutMs?: number;
}

export function createCarrierClient(options: CarrierClientOptions): CarrierClient {
  const key = typeof options.apiKey === "string" ? options.apiKey.trim() : "";
  if (!key) throw new Error("Carrier tracking API key is required");
  const doFetch: CarrierFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function call(path: string, number: string): Promise<{ ok: true; body: Json } | { ok: false; message: string }> {
    let res: Response;
    try {
      res = await doFetch(`${CARRIER_API_BASE}/${path}`, {
        method: "POST",
        headers: { "17token": key, "Content-Type": "application/json" },
        body: JSON.stringify([{ number }]),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { ok: false, message: "Carrier service did not answer (network or timeout)" };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, message: "Carrier service refused the API key" };
    if (res.status === 429) return { ok: false, message: "Carrier service rate limit reached" };
    if (!res.ok) return { ok: false, message: `Carrier service error (HTTP ${res.status})` };
    let body: Json;
    try {
      body = obj(await res.json());
    } catch {
      return { ok: false, message: "Carrier service sent an unreadable answer" };
    }
    if (typeof body.code === "number" && body.code !== 0) return { ok: false, message: `Carrier service error (code ${body.code})` };
    return { ok: true, body };
  }

  const first = (list: unknown): Json => obj(Array.isArray(list) ? list[0] : undefined);

  async function lookup(number: string) {
    const r = await call("gettrackinfo", number);
    if (!r.ok) return r;
    const data = obj(r.body.data);
    const accepted = first(data.accepted);
    if (Object.keys(accepted).length) return { ok: true as const, entry: accepted };
    const rejected = obj(first(data.rejected).error);
    return { ok: false as const, code: typeof rejected.code === "number" ? rejected.code : null, message: typeof rejected.message === "string" ? rejected.message.slice(0, 120) : "Carrier service rejected the number" };
  }

  return {
    async track(number: string): Promise<CarrierResult> {
      let got = await lookup(number);
      if (!got.ok && "code" in got && got.code === NOT_REGISTERED) {
        // First time the service sees this number: register it (it detects the carrier itself),
        // then read once. A number with no events yet comes back as "no usable status".
        const reg = await call("register", number);
        if (!reg.ok) return { kind: "error", message: reg.message };
        const regData = obj(reg.body.data);
        if (!Object.keys(first(regData.accepted)).length) {
          const why = obj(first(regData.rejected).error);
          // Already registered (a repeat) is fine; anything else is a bad number.
          if (typeof why.message === "string" && !/already/i.test(why.message)) return { kind: "error", message: `Carrier service rejected the number: ${why.message.slice(0, 100)}` };
        }
        got = await lookup(number);
        if (!got.ok && "code" in got && got.code === NOT_REGISTERED) return { kind: "ok", status: null, eta: null, deliveredAt: null };
      }
      if (!got.ok) return { kind: "error", message: got.message };
      return parseTrackInfo(got.entry);
    },
  };
}
