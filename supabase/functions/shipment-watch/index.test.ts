import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { alertText, handler, type SlackLike } from "./index.ts";
import { type CarrierClient, type CarrierResult } from "../_shared/carrier-tracking.ts";

const ENV = (name: string) => ({ SLACK_BOT_TOKEN: "fake-bot-credential-for-tests" } as Record<string, string>)[name];
const allow = () => Promise.resolve(null);
const req = () => new Request("https://example.test/functions/v1/shipment-watch", { method: "POST", body: "{}" });

interface Shipment { id: string; tracking_number: string | null; status: string }
interface Event { id: string; client_slug: string; client_name: string | null; contents: string | null; recipient: string | null; old_status: string; new_status: string; eta: string | null; slack_state: string; slack_error: string | null }

/** A query chain that records what was asked and answers with fixed rows. */
function chain(result: unknown, log: Record<string, unknown>[], table: string) {
  const entry: Record<string, unknown> = { table };
  log.push(entry);
  const c: Record<string, unknown> = {};
  for (const m of ["select", "not", "order", "limit", "in", "gte", "eq"]) {
    c[m] = (...args: unknown[]) => {
      entry[m] = args;
      return c;
    };
  }
  c.update = (patch: unknown) => {
    entry.update = patch;
    return c;
  };
  c.maybeSingle = () => Promise.resolve(result);
  c.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej);
  return c;
}

function fakeDb(opts: { shipments?: Shipment[]; events?: Event[]; switchOn?: boolean; apply?: (args: Record<string, unknown>) => unknown }) {
  const log: Record<string, unknown>[] = [];
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const db = {
    log,
    rpcs,
    from(table: string) {
      if (table === "shipment_tracking") return chain({ data: opts.shipments ?? [], error: null }, log, table);
      if (table === "outbound_switches") return chain({ data: opts.switchOn ? { enabled: true } : null, error: null }, log, table);
      if (table === "shipment_status_events") return chain({ data: opts.events ?? [], error: null }, log, table);
      throw new Error(`unexpected table ${table}`);
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpcs.push({ name, args });
      if (name === "shipment_watch_apply") return Promise.resolve({ data: opts.apply ? opts.apply(args) : { changed: false, reason: "no_change" }, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return db;
}

function carrierOf(replies: Record<string, CarrierResult>): CarrierClient & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    track(number: string) {
      asked.push(number);
      return Promise.resolve(replies[number] ?? { kind: "error", message: "no reply set" });
    },
  };
}

function slackRecorder(outcome: { kind: string; error?: string } = { kind: "ok" }): SlackLike & { posts: { channel: string; text: string }[] } {
  const posts: { channel: string; text: string }[] = [];
  return {
    posts,
    postMessage(channel: string, text: string) {
      posts.push({ channel, text });
      return Promise.resolve(outcome);
    },
  };
}

const EVENT: Event = {
  id: "e1", client_slug: "acme", client_name: "Acme Co", contents: "product: Serum kit", recipient: "Dana", old_status: "In transit",
  new_status: "Delivered", eta: null, slack_state: "pending", slack_error: null,
};

Deno.test("status change: saves it through the database and posts one alert to the production channel", async () => {
  const db = fakeDb({
    shipments: [{ id: "s1", tracking_number: "1Z999AA10123456784", status: "In transit" }],
    events: [EVENT],
    switchOn: true,
    apply: () => ({ changed: true, event_id: "e1" }),
  });
  const carrier = carrierOf({ "1Z999AA10123456784": { kind: "ok", status: "Delivered", eta: null, deliveredAt: "2026-12-20" } });
  const slack = slackRecorder();
  const res = await handler(req(), { db, carrier, slack, env: ENV, authorize: allow });
  const body = await res.json();
  assertEquals(res.status, 200);
  assertEquals(body.changed, 1);
  assertEquals(body.alerts.posted, 1);
  const apply = db.rpcs.find((r) => r.name === "shipment_watch_apply")!;
  assertEquals(apply.args, { p_id: "s1", p_status: "Delivered", p_eta: null, p_delivered: "2026-12-20" });
  assertEquals(slack.posts.length, 1);
  assertEquals(slack.posts[0].channel, "C056286LXQV");
  assertStringIncludes(slack.posts[0].text, "Acme Co");
  assertStringIncludes(slack.posts[0].text, "Serum kit");
  assertStringIncludes(slack.posts[0].text, "In transit -> Delivered");
  const marked = db.log.find((l) => l.table === "shipment_status_events" && l.update);
  assertEquals((marked!.update as Record<string, unknown>).slack_state, "posted");
});

Deno.test("no change: nothing is posted", async () => {
  const db = fakeDb({ shipments: [{ id: "s1", tracking_number: "9400111899223197428490", status: "In transit" }], events: [], switchOn: true });
  const carrier = carrierOf({ "9400111899223197428490": { kind: "ok", status: "In transit", eta: "2026-12-22", deliveredAt: null } });
  const slack = slackRecorder();
  const body = await (await handler(req(), { db, carrier, slack, env: ENV, authorize: allow })).json();
  assertEquals(body.changed, 0);
  assertEquals(body.unchanged, 1);
  assertEquals(slack.posts.length, 0);
});

Deno.test("no tracking number and creator-confirmed shipments are never sent to the carrier", async () => {
  const db = fakeDb({
    shipments: [
      { id: "a", tracking_number: null, status: "No tracking yet" },
      { id: "b", tracking_number: "   ", status: "No tracking yet" },
      { id: "c", tracking_number: "1Z999AA10123456784", status: "Creator confirmed received" },
      { id: "d", tracking_number: "1Z999AA10123456785", status: "Delivered" },
    ],
    switchOn: true,
  });
  const carrier = carrierOf({});
  const body = await (await handler(req(), { db, carrier, env: ENV, authorize: allow })).json();
  assertEquals(carrier.asked, []);
  assertEquals(body.checked, 0);
  assertEquals(db.rpcs.length, 0);
  // The list itself already leaves out finished shipments and shipments with no number.
  const q = db.log.find((l) => l.table === "shipment_tracking")!;
  assertEquals(q.not, ["status", "in", "(Delivered,Creator confirmed received)"]);
});

Deno.test("carrier error: logged on the shipment and the run continues with the next one", async () => {
  const db = fakeDb({
    shipments: [
      { id: "s1", tracking_number: "BAD", status: "In transit" },
      { id: "s2", tracking_number: "1Z999AA10123456784", status: "In transit" },
    ],
    events: [],
    switchOn: true,
    apply: () => ({ changed: true, event_id: "e2" }),
  });
  const carrier = carrierOf({
    BAD: { kind: "error", message: "Carrier service did not answer (network or timeout)" },
    "1Z999AA10123456784": { kind: "ok", status: "Out for delivery", eta: "2026-12-21", deliveredAt: null },
  });
  const body = await (await handler(req(), { db, carrier, env: ENV, authorize: allow })).json();
  assertEquals(body.errors, 1);
  assertEquals(body.changed, 1);
  const logged = db.rpcs.find((r) => r.name === "shipment_watch_record_error")!;
  assertEquals(logged.args.p_id, "s1");
  assertStringIncludes(String(logged.args.p_error), "did not answer");
  assert(db.rpcs.some((r) => r.name === "shipment_watch_apply" && r.args.p_id === "s2"));
});

Deno.test("a carrier lookup that throws is a logged error, not a crashed run", async () => {
  const db = fakeDb({ shipments: [{ id: "s1", tracking_number: "X1", status: "In transit" }], switchOn: true });
  const carrier: CarrierClient = { track: () => Promise.reject(new Error("boom with secret-ish text")) };
  const res = await handler(req(), { db, carrier, env: ENV, authorize: allow });
  const body = await res.json();
  assertEquals(res.status, 200);
  assertEquals(body.errors, 1);
  assertEquals(String(db.rpcs[0].args.p_error), "Carrier lookup failed");
});

Deno.test("Slack off: the change is kept and the alert is closed as not_configured, nothing is sent", async () => {
  const db = fakeDb({ shipments: [{ id: "s1", tracking_number: "T1", status: "In transit" }], events: [EVENT], switchOn: false, apply: () => ({ changed: true, event_id: "e1" }) });
  const carrier = carrierOf({ T1: { kind: "ok", status: "Delivered", eta: null, deliveredAt: null } });
  const slack = slackRecorder();
  const body = await (await handler(req(), { db, carrier, slack, env: ENV, authorize: allow })).json();
  assertEquals(slack.posts.length, 0);
  assertEquals(body.alerts.not_configured, 1);
  const marked = db.log.find((l) => l.table === "shipment_status_events" && l.update);
  assertEquals((marked!.update as Record<string, unknown>).slack_state, "not_configured");
});

Deno.test("no Slack token: nothing is sent even with the switch on", async () => {
  const db = fakeDb({ shipments: [], events: [EVENT], switchOn: true });
  const slack = slackRecorder();
  await handler(req(), { db, carrier: carrierOf({}), slack, env: () => undefined, authorize: allow });
  assertEquals(slack.posts.length, 0);
});

Deno.test("a Slack refusal is recorded as failed and retried on the next run; an unclear send is not repeated", async () => {
  const refused = fakeDb({ shipments: [], events: [{ ...EVENT, slack_state: "failed", slack_error: "channel_not_found" }], switchOn: true });
  const slack = slackRecorder({ kind: "rejected", error: "channel_not_found" });
  const body = await (await handler(req(), { db: refused, carrier: carrierOf({}), slack, env: ENV, authorize: allow })).json();
  assertEquals(slack.posts.length, 1);
  assertEquals(body.alerts.failed, 1);

  const unclear = fakeDb({ shipments: [], events: [{ ...EVENT, slack_state: "failed", slack_error: "unclear" }], switchOn: true });
  const slack2 = slackRecorder();
  await handler(req(), { db: unclear, carrier: carrierOf({}), slack: slack2, env: ENV, authorize: allow });
  assertEquals(slack2.posts.length, 0);
});

Deno.test("no carrier key: answers not_configured and touches nothing", async () => {
  const db = fakeDb({ shipments: [{ id: "s1", tracking_number: "T1", status: "In transit" }], switchOn: true });
  const res = await handler(req(), { db, env: () => undefined, authorize: allow });
  assertEquals(await res.json(), { ok: true, status: "not_configured" });
  assertEquals(db.log.length, 0);
});

Deno.test("callers who fail the staff or service gate get the gate's answer", async () => {
  const deny = () => Promise.resolve(new Response("{}", { status: 403 }));
  const res = await handler(req(), { db: fakeDb({}), carrier: carrierOf({}), env: ENV, authorize: deny });
  assertEquals(res.status, 403);
  assertEquals((await handler(new Request("https://example.test/x", { method: "GET" }), { authorize: allow })).status, 405);
});

Deno.test("alert text names client, contents, old and new status, and cannot ping a channel", () => {
  const text = alertText({ ...EVENT, client_name: "Acme @channel <b>", eta: "2026-12-22", new_status: "Out for delivery" });
  assertStringIncludes(text, "Acme @\u200bchannel &lt;b&gt;");
  assertStringIncludes(text, "In transit -> Out for delivery");
  assertStringIncludes(text, "ETA: 2026-12-22");
});

const statusReq = () => new Request("https://example.test/functions/v1/shipment-watch", { method: "POST", body: JSON.stringify({ action: "status" }) });

Deno.test("status action: says whether carrier tracking is set up and runs nothing", async () => {
  const db = fakeDb({ shipments: [{ id: "s1", tracking_number: "T1", status: "In transit" }], switchOn: true });
  const off = await handler(statusReq(), { db, env: () => undefined, authorize: allow });
  assertEquals(await off.json(), { ok: true, status: "not_configured" });
  const on = await handler(statusReq(), { db, env: (n) => (n === "CARRIER_TRACKING_API_KEY" ? "fake-key-for-tests" : undefined), authorize: allow });
  assertEquals(await on.json(), { ok: true, status: "configured" });
  assertEquals(db.log.length, 0);
  assertEquals(db.rpcs.length, 0);
});

Deno.test("status action still needs the staff or service gate", async () => {
  const deny = () => Promise.resolve(new Response("{}", { status: 403 }));
  assertEquals((await handler(statusReq(), { db: fakeDb({}), env: () => undefined, authorize: deny })).status, 403);
});
