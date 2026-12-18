// US-052: creator stage drafts. Gmail is a mock; nothing reaches Google.
// Run: deno test --allow-all supabase/functions/gmail-drafts/
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { encryptToken } from "../_shared/draft-engine.ts";
import { disclosureQuestions, longDate, pendingStages, stageInput, type CreatorContext, type StageKey, type StageRef } from "../_shared/creator-drafts.ts";
import type { CreatorStore, DraftStore, LogRow } from "./index.ts";

Deno.env.set("GMAIL_DRAFTS_NO_SERVE", "1");
const { handler } = await import("./index.ts");

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const USER = "66666666-6666-4666-8666-666666666666";
const KEY = "test-token-key";
const ENV: Record<string, string> = { GOOGLE_GMAIL_CLIENT_ID: "cid", GOOGLE_GMAIL_CLIENT_SECRET: "csecret", GMAIL_TOKEN_KEY: KEY, SUPABASE_URL: "https://proj.supabase.co", SITE_URL: "https://www.example.test" };
const env = (n: string) => ENV[n];

const ref = (production_id: string, stage_key: StageKey): StageRef => ({ production_id, stage_key });

const ctx = (id: string, over: Partial<CreatorContext> = {}): CreatorContext => ({
  production_id: id, client_slug: "glow", client_name: "Glow Co", month: "2027-01", asset_name: "Asset A", creator_name: "Ann Lee", creator_email: "ann@example.test",
  shipping_address: "1 Main St", contract_link: "https://signwell.example.test/c1", product: "Serum", product_tracking: "1Z999", product_eta: "2027-01-12", footage_due: "2027-01-20",
  brief_token: "tok123", upload_link: "https://rolka.example.test/u", contact_name: "Pat", contact_email: "pat@example.test",
  kids_on_camera: null, alcohol: null, other_disclosures: null, needs_answered: null, ...over,
});

const TEMPLATES = new Map<StageKey, { id: string; kind: string; subject: string; body: string }>([
  ["approved", { id: "t1", kind: "creator_outreach", subject: "Approved for {{client}}", body: "Hi {{first_name}}, sign: {{contract_link}}\n{{sender_name}}" }],
  ["product_request", { id: "t2", kind: "creator_outreach", subject: "Product for {{creator_name}}", body: "Hi {{client_contact_name}}, ship {{product}} to {{shipping_address}}" }],
  ["ready", { id: "t3", kind: "creator_outreach", subject: "Brief", body: "{{brief_link}} {{upload_link}}\n{{disclosure_questions}}" }],
  ["tracking", { id: "t4", kind: "creator_outreach", subject: "Shipped", body: "{{tracking}} {{eta}} due {{footage_due}}" }],
  ["footage_3d", { id: "t5", kind: "creator_outreach", subject: "3d", body: "due {{footage_due}}" }],
  ["footage_1d", { id: "t6", kind: "creator_outreach", subject: "1d", body: "due {{footage_due}}" }],
  ["footage_today", { id: "t7", kind: "creator_outreach", subject: "today", body: "due {{footage_due}}" }],
]);

// --------------------------------------------------------------------------- pure

Deno.test("pending stages drop what is logged and fold older reminders into the latest", () => {
  const reached = [ref(P1, "approved"), ref(P1, "tracking"), ref(P1, "footage_3d"), ref(P1, "footage_1d"), ref(P1, "footage_today"), ref(P2, "footage_3d")];
  const { pending, superseded } = pendingStages(reached, [ref(P1, "approved")]);
  assertEquals(pending.map((p) => `${p.production_id.slice(0, 1)}:${p.stage_key}`), ["1:tracking", "1:footage_today", "2:footage_3d"]);
  assertEquals(superseded.map((s) => s.stage_key), ["footage_3d", "footage_1d"]);
});

Deno.test("a logged later reminder does not hide an earlier one that is not logged", () => {
  const { pending } = pendingStages([ref(P1, "footage_3d"), ref(P1, "footage_1d")], [ref(P1, "footage_1d")]);
  assertEquals(pending.map((p) => p.stage_key), ["footage_3d"]);
});

Deno.test("dates read in full and bad dates are gaps", () => {
  assertEquals(longDate("2027-01-20"), "January 20, 2027");
  assertEquals(longDate(null), null);
  assertEquals(longDate("soon"), null);
});

Deno.test("disclosure questions always ask, and repeat what the client listed", () => {
  assert(disclosureQuestions({ kids_on_camera: null, alcohol: null, other_disclosures: null, needs_answered: null }).includes("under 18"));
  assert(disclosureQuestions({ kids_on_camera: true, alcohol: false, other_disclosures: "pets", needs_answered: true }).includes("The client listed: kids on camera, pets."));
  assert(disclosureQuestions({ kids_on_camera: false, alcohol: false, other_disclosures: null, needs_answered: true }).includes("The client listed: none."));
});

Deno.test("the product request goes to the client contact, every other draft to the creator", () => {
  assertEquals(stageInput("product_request", ctx(P1), "https://s").to, "pat@example.test");
  assertEquals(stageInput("approved", ctx(P1), "https://s").to, "ann@example.test");
  assertEquals(stageInput("ready", ctx(P1), "https://s/").fields.brief_link, "https://s/brief/tok123");
  assertEquals(stageInput("ready", ctx(P1, { brief_token: null }), "https://s").fields.brief_link, null);
});

// --------------------------------------------------------------------------- function

function fakes(reached: StageRef[], contexts: CreatorContext[], logged: StageRef[] = []) {
  const logs: LogRow[] = [];
  const events: { production_id: string; stage_key: StageKey; status: string; draft_log_id: string | null }[] = [];
  let connection: { email: string; refresh_token_enc: string } | null = null;
  const store = {
    senderName: () => Promise.resolve("Ellie"),
    getConnection: () => Promise.resolve(connection),
    logDraft: (row: LogRow) => {
      logs.push(row);
      return Promise.resolve(`log-${logs.length}`);
    },
  } as unknown as DraftStore;
  const creator: CreatorStore = {
    stagesReached: () => Promise.resolve(reached),
    logged: () => Promise.resolve(logged),
    context: (ids) => Promise.resolve(contexts.filter((c) => ids.includes(c.production_id))),
    templates: () => Promise.resolve(TEMPLATES),
    recordEvent: (row) => {
      events.push(row);
      return Promise.resolve();
    },
  };
  return { store, creator, logs, events, connect: async () => (connection = { email: "ellie@goodo.test", refresh_token_enc: await encryptToken("rt", KEY) }) };
}

function google() {
  const calls: { url: string; method: string; body: string }[] = [];
  let n = 0;
  const fetchFn = (input: string, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url: input, method: init.method ?? "GET", body: String(init.body ?? "") });
    if (input === "https://oauth2.googleapis.com/token") return Promise.resolve(new Response(JSON.stringify({ access_token: "at" })));
    if (input.endsWith("/drafts")) {
      n++;
      return Promise.resolve(new Response(JSON.stringify({ id: `d${n}`, message: { threadId: `t${n}` } })));
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  return { fetchFn, calls };
}

const post = (body: unknown) => new Request("https://x/functions/v1/gmail-drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const authorize = () => Promise.resolve({ userId: USER });
const NOW = () => Date.parse("2027-01-17T20:00:00Z");

Deno.test("preview lists each reached stage with its draft and creates nothing", async () => {
  const f = fakes([ref(P1, "approved"), ref(P1, "product_request"), ref(P1, "ready"), ref(P1, "tracking")], [ctx(P1)]);
  const g = google();
  const res = await handler(post({ action: "creator_preview" }), { env, now: NOW, store: f.store, creator: f.creator, fetch: g.fetchFn, authorize });
  assertEquals(res.status, 200);
  const j = await res.json();
  assertEquals(j.items.map((i: { stage_key: string }) => i.stage_key), ["approved", "product_request", "ready", "tracking"]);
  const by = (k: string) => j.items.find((i: { stage_key: string }) => i.stage_key === k);
  assert(by("approved").body.includes("sign: https://signwell.example.test/c1"));
  assert(by("approved").body.includes("Ellie"));
  assertEquals(by("product_request").to, "pat@example.test");
  assert(by("ready").body.includes("https://www.example.test/brief/tok123 https://rolka.example.test/u"));
  assert(by("ready").body.includes("under 18"));
  assertEquals(by("tracking").body, "1Z999 January 12, 2027 due January 20, 2027");
  assertEquals(g.calls.length, 0);
  assertEquals(f.logs.length, 0);
});

Deno.test("create makes one draft per stage, logs each on its tracking row, and never calls a send endpoint", async () => {
  const f = fakes([ref(P1, "approved"), ref(P1, "tracking")], [ctx(P1)]);
  await f.connect();
  const g = google();
  const res = await handler(post({ action: "creator_create" }), { env, now: NOW, store: f.store, creator: f.creator, fetch: g.fetchFn, authorize });
  assertEquals(res.status, 200);
  assertEquals((await res.json()).created.length, 2);
  assertEquals(g.calls.filter((c) => c.url.endsWith("/drafts")).length, 2);
  assert(g.calls.every((c) => !/send/i.test(c.url)));
  assertEquals(f.logs.map((l) => [l.person_type, l.person_id, l.kind]), [["creator", P1, "creator_approved"], ["creator", P1, "creator_tracking"]]);
  assertEquals(f.events.map((e) => [e.production_id, e.stage_key, e.status, e.draft_log_id]), [[P1, "approved", "drafted", "log-1"], [P1, "tracking", "drafted", "log-2"]]);
});

Deno.test("a reminder catches up to the latest one and passes the older ones over", async () => {
  const f = fakes([ref(P1, "footage_3d"), ref(P1, "footage_1d"), ref(P1, "footage_today")], [ctx(P1)]);
  await f.connect();
  const g = google();
  const res = await handler(post({ action: "creator_create" }), { env, now: NOW, store: f.store, creator: f.creator, fetch: g.fetchFn, authorize });
  assertEquals((await res.json()).created.map((c: { stage_key: string }) => c.stage_key), ["footage_today"]);
  assertEquals(f.events.map((e) => [e.stage_key, e.status]), [["footage_today", "drafted"], ["footage_3d", "skipped"], ["footage_1d", "skipped"]]);
});

Deno.test("a stage with a gap is held, not drafted, until it is fixed; the rest still draft", async () => {
  const f = fakes([ref(P1, "approved"), ref(P1, "ready")], [ctx(P1, { contract_link: null, brief_token: "tok" })]);
  await f.connect();
  const g = google();
  const preview = await (await handler(post({ action: "creator_preview" }), { env, now: NOW, store: f.store, creator: f.creator, fetch: g.fetchFn, authorize })).json();
  const approved = preview.items.find((i: { stage_key: string }) => i.stage_key === "approved");
  assertEquals(approved.gaps, ["contract_link"]);
  assertEquals(approved.ready, false);
  const res = await (await handler(post({ action: "creator_create" }), { env, now: NOW, store: f.store, creator: f.creator, fetch: g.fetchFn, authorize })).json();
  assertEquals(res.created.map((c: { stage_key: string }) => c.stage_key), ["ready"]);
  assertEquals(res.held, 1);
  assertEquals(f.events.map((e) => e.stage_key), ["ready"]);
});

Deno.test("a product request with no client email is never drafted, even with gaps accepted", async () => {
  const f = fakes([ref(P1, "product_request")], [ctx(P1, { contact_email: null })]);
  await f.connect();
  const g = google();
  const res = await (await handler(post({ action: "creator_create", accept_gaps: true }), { env, now: NOW, store: f.store, creator: f.creator, fetch: g.fetchFn, authorize })).json();
  assertEquals(res.created, []);
  assertEquals(g.calls.length, 0);
});

Deno.test("already logged stages draft nothing, and create without a connection answers 409", async () => {
  const f = fakes([ref(P1, "approved")], [ctx(P1)], [ref(P1, "approved")]);
  const noConn = await handler(post({ action: "creator_create" }), { env, now: NOW, store: f.store, creator: f.creator, fetch: google().fetchFn, authorize });
  assertEquals(noConn.status, 409);
  await f.connect();
  const g = google();
  const res = await (await handler(post({ action: "creator_create" }), { env, now: NOW, store: f.store, creator: f.creator, fetch: g.fetchFn, authorize })).json();
  assertEquals(res.created, []);
  assertEquals(g.calls.length, 0);
});

Deno.test("creator actions need the Google secrets, like the other actions", async () => {
  const f = fakes([], []);
  const res = await handler(post({ action: "creator_preview" }), { env: () => undefined, now: NOW, store: f.store, creator: f.creator, authorize });
  assertEquals(res.status, 503);
});
