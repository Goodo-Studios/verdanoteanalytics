import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createCarrierClient, mapCarrierStatus, parseTrackInfo } from "./carrier-tracking.ts";

const FAKE_KEY = "fake-carrier-key-for-tests";
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function client(handler: (path: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { path: string; key: string | null; body: string }[] = [];
  const c = createCarrierClient({
    apiKey: FAKE_KEY,
    fetch: (input, init) => {
      const path = String(input).split("/").pop()!;
      calls.push({ path, key: new Headers(init.headers).get("17token"), body: String(init.body) });
      return Promise.resolve(handler(path, init));
    },
  });
  return { c, calls };
}

const info = (status: string, extra: Record<string, unknown> = {}) => ({
  code: 0,
  data: { accepted: [{ number: "N", carrier: 100002, track_info: { latest_status: { status }, ...extra } }], rejected: [] },
});

Deno.test("maps the service's statuses onto the Shipments statuses", () => {
  assertEquals(mapCarrierStatus("InTransit"), "In transit");
  assertEquals(mapCarrierStatus("OutForDelivery"), "Out for delivery");
  assertEquals(mapCarrierStatus("AvailableForPickup"), "Out for delivery");
  assertEquals(mapCarrierStatus("Delivered"), "Delivered");
  assertEquals(mapCarrierStatus("Exception"), "Exception");
  assertEquals(mapCarrierStatus("DeliveryFailure"), "Exception");
  assertEquals(mapCarrierStatus("NotFound"), null);
  assertEquals(mapCarrierStatus("InfoReceived"), null);
  assertEquals(mapCarrierStatus(undefined), null);
});

Deno.test("reads status, ETA and delivered date", () => {
  assertEquals(
    parseTrackInfo({ track_info: { latest_status: { status: "InTransit" }, time_metrics: { estimated_delivery_date: { from: "2026-12-22T00:00:00-08:00", to: null } } } }),
    { kind: "ok", status: "In transit", eta: "2026-12-22", deliveredAt: null },
  );
  assertEquals(
    parseTrackInfo({ track_info: { latest_status: { status: "Delivered" }, latest_event: { time_iso: "2026-12-20T14:03:00-08:00" } } }),
    { kind: "ok", status: "Delivered", eta: null, deliveredAt: "2026-12-20" },
  );
});

Deno.test("a known number is read with one call and the key goes in the header only", async () => {
  const { c, calls } = client(() => reply(200, info("Delivered", { latest_event: { time_iso: "2026-12-19T10:00:00Z" } })));
  const r = await c.track("1Z999AA10123456784");
  assertEquals(r, { kind: "ok", status: "Delivered", eta: null, deliveredAt: "2026-12-19" });
  assertEquals(calls.map((x) => x.path), ["gettrackinfo"]);
  assertEquals(calls[0].key, FAKE_KEY);
  assertEquals(calls[0].body.includes(FAKE_KEY), false);
});

Deno.test("a number the service has not seen is registered, then read", async () => {
  let reads = 0;
  const { c, calls } = client((path) => {
    if (path === "register") return reply(200, { code: 0, data: { accepted: [{ number: "N", carrier: 3 }], rejected: [] } });
    reads++;
    return reads === 1
      ? reply(200, { code: 0, data: { accepted: [], rejected: [{ number: "N", error: { code: -18019902, message: "not registered" } }] } })
      : reply(200, info("InTransit"));
  });
  const r = await c.track("N");
  assertEquals(r, { kind: "ok", status: "In transit", eta: null, deliveredAt: null });
  assertEquals(calls.map((x) => x.path), ["gettrackinfo", "register", "gettrackinfo"]);
});

Deno.test("a just-registered number with no events yet keeps its status", async () => {
  const { c } = client((path) =>
    path === "register"
      ? reply(200, { code: 0, data: { accepted: [{ number: "N" }], rejected: [] } })
      : reply(200, { code: 0, data: { accepted: [], rejected: [{ number: "N", error: { code: -18019902, message: "not registered" } }] } })
  );
  assertEquals(await c.track("N"), { kind: "ok", status: null, eta: null, deliveredAt: null });
});

Deno.test("carrier errors come back as short plain messages", async () => {
  assertEquals((await client(() => reply(401, {})).c.track("N")), { kind: "error", message: "Carrier service refused the API key" });
  assertEquals((await client(() => reply(429, {})).c.track("N")), { kind: "error", message: "Carrier service rate limit reached" });
  assertEquals((await client(() => reply(500, {})).c.track("N")), { kind: "error", message: "Carrier service error (HTTP 500)" });
  assertEquals((await client(() => reply(200, { code: -18010002, data: {} })).c.track("N")), { kind: "error", message: "Carrier service error (code -18010002)" });
  const down = createCarrierClient({ apiKey: FAKE_KEY, fetch: () => Promise.reject(new Error("socket hang up")) });
  assertEquals(await down.track("N"), { kind: "error", message: "Carrier service did not answer (network or timeout)" });
  const bad = await client(() => new Response("<html>", { status: 200 })).c.track("N");
  assertEquals(bad, { kind: "error", message: "Carrier service sent an unreadable answer" });
});

Deno.test("a bad number is an error with the service's reason", async () => {
  const { c } = client((path) =>
    path === "register"
      ? reply(200, { code: 0, data: { accepted: [], rejected: [{ number: "N", error: { code: -18010012, message: "The format is invalid" } }] } })
      : reply(200, { code: 0, data: { accepted: [], rejected: [{ number: "N", error: { code: -18019902, message: "not registered" } }] } })
  );
  const r = await c.track("N");
  assertEquals(r.kind, "error");
});

Deno.test("an empty key is refused", () => {
  let threw = false;
  try {
    createCarrierClient({ apiKey: "  " });
  } catch {
    threw = true;
  }
  assertEquals(threw, true);
});
