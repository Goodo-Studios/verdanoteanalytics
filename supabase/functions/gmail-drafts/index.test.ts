// US-054: the Gmail draft engine and the gmail-drafts function. Gmail is a mock; nothing reaches
// Google. Run: deno test --allow-all supabase/functions/gmail-drafts/
import { assert, assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildRawMessage,
  checkCreate,
  decryptToken,
  encryptToken,
  renderDraft,
  signState,
  templateFields,
  verifyState,
} from "../_shared/draft-engine.ts";
import type { DraftStore, LogRow } from "./index.ts";

Deno.env.set("GMAIL_DRAFTS_NO_SERVE", "1");
const { handler } = await import("./index.ts");

const A1 = "11111111-1111-4111-8111-111111111111";
const A2 = "22222222-2222-4222-8222-222222222222";
const TPL = "33333333-3333-4333-8333-333333333333";
const SHEET = "44444444-4444-4444-8444-444444444444";
const SHOOT = "55555555-5555-4555-8555-555555555555";
const USER = "66666666-6666-4666-8666-666666666666";
const KEY = "test-token-key";
const ENV: Record<string, string> = {
  GOOGLE_GMAIL_CLIENT_ID: "cid",
  GOOGLE_GMAIL_CLIENT_SECRET: "csecret",
  GMAIL_TOKEN_KEY: KEY,
  SUPABASE_URL: "https://proj.supabase.co",
};
const env = (n: string) => ENV[n];

const decodeRaw = (raw: string) => atob(raw.replace(/-/g, "+").replace(/_/g, "/"));

// --------------------------------------------------------------------------- engine

Deno.test("templateFields lists each merge field once", () => {
  assertEquals(templateFields({ subject: "{{client}} on {{ tentative_date }}", body: "Hi {{first_name}} {{client}}" }), ["client", "tentative_date", "first_name"]);
});

Deno.test("renderDraft fills fields, with a person's own value winning over shared", () => {
  const d = renderDraft(
    { subject: "{{client}} shoot", body: "Hi {{first_name}}, {{call_window}}" },
    { id: A1, name: "Ana Lee", email: "ana@example.com", fields: { first_name: "Ana", client: "Own Co" } },
    { client: "Shared Co", call_window: "9 to 5" },
  );
  assertEquals(d.subject, "Own Co shoot");
  assertEquals(d.body, "Hi Ana, 9 to 5");
  assertEquals(d.gaps, []);
  assertEquals(d.to, "ana@example.com");
});

Deno.test("a missing field shows a visible gap and is listed", () => {
  const d = renderDraft({ subject: "S", body: "Call {{call_window}} with {{filters}}" }, { id: A1, name: "Ana", email: "ana@example.com", fields: {} }, { filters: "  " });
  assert(d.body.includes("[[MISSING: call_window]]"));
  assert(d.body.includes("[[MISSING: filters]]"));
  assertEquals(d.gaps.sort(), ["call_window", "filters"]);
});

Deno.test("no usable email is a gap named email", () => {
  for (const email of [null, "", "not-an-email", "a@b", "x@y.com, z@y.com"]) {
    const d = renderDraft({ subject: "S", body: "B" }, { id: A1, name: "Ana", email, fields: {} });
    assertEquals(d.to, null, String(email));
    assertEquals(d.gaps, ["email"]);
  }
});

Deno.test("a field value cannot add header lines to the subject", () => {
  const d = renderDraft({ subject: "Hi {{client}}", body: "B" }, { id: A1, name: "Ana", email: "ana@example.com", fields: { client: "Evil\r\nBcc: x@y.com" } });
  assert(!d.subject.includes("\n"));
  const raw = decodeRaw(buildRawMessage(d.to!, d.subject, d.body));
  assert(!/^Bcc:/m.test(raw));
});

Deno.test("checkCreate blocks gaps until accepted, and never without an address", () => {
  const ok = renderDraft({ subject: "S", body: "B" }, { id: A1, name: "A", email: "a@example.com", fields: {} });
  const gap = renderDraft({ subject: "S", body: "{{x}}" }, { id: A2, name: "B", email: "b@example.com", fields: {} });
  const noMail = renderDraft({ subject: "S", body: "B" }, { id: A2, name: "B", email: null, fields: {} });
  assertEquals(checkCreate([ok], false).ok, true);
  assertEquals(checkCreate([ok, gap], false).ok, false);
  assertEquals(checkCreate([ok, gap], true).ok, true);
  assertEquals(checkCreate([ok, noMail], true).ok, false);
  assertEquals(checkCreate([], true).ok, false);
});

Deno.test("buildRawMessage is a draft body with To, Subject and UTF-8 text, and no From", () => {
  const raw = decodeRaw(buildRawMessage("ana@example.com", "Café shoot", "Line one\nLine two"));
  assert(raw.startsWith("To: ana@example.com\r\n"));
  assert(/^Subject: =\?UTF-8\?B\?/m.test(raw));
  assert(!/^From:/m.test(raw));
  assert(raw.includes("Line one\r\nLine two"));
});

Deno.test("token encryption round trips, uses a fresh IV and rejects the wrong key", async () => {
  const a = await encryptToken("refresh-token-value", KEY);
  const b = await encryptToken("refresh-token-value", KEY);
  assertNotEquals(a, b);
  assert(!a.includes("refresh-token-value"));
  assertEquals(await decryptToken(a, KEY), "refresh-token-value");
  let failed = false;
  try {
    await decryptToken(a, "other-key");
  } catch {
    failed = true;
  }
  assert(failed);
});

Deno.test("signed state survives only unmodified and unexpired, and only returns local paths", async () => {
  const s = await signState(USER, KEY, 1000, "/dashboard/production/actors");
  assertEquals(await verifyState(s, KEY, 2000), { userId: USER, returnPath: "/dashboard/production/actors" });
  assertEquals(await verifyState(s, KEY, 1000 + 11 * 60_000), null);
  assertEquals(await verifyState(s, "other", 2000), null);
  assertEquals(await verifyState(s.replace(USER, A1), KEY, 2000), null);
  const evil = await signState(USER, KEY, 1000, "//evil.example");
  assertEquals((await verifyState(evil, KEY, 2000))?.returnPath, "/");
});

// --------------------------------------------------------------------------- function

function fakeStore(over: Partial<DraftStore> = {}) {
  const logs: LogRow[] = [];
  const asks: { actor_id: string }[] = [];
  const saved: { userId: string; email: string; enc: string }[] = [];
  let connection: { email: string; refresh_token_enc: string } | null = null;
  const store: DraftStore = {
    loadTemplate: (id) => Promise.resolve(id === TPL ? { id: TPL, kind: "availability", subject: "{{client}} on {{tentative_date}}", body: "Hi {{first_name}}, window {{call_window}}. {{sender_name}}" } : null),
    loadActors: (ids) => Promise.resolve([{ id: A1, name: "Ana Lee", email: "ana@example.com" }, { id: A2, name: "Bo Kim", email: "bo@example.com" }].filter((a) => ids.includes(a.id))),
    loadSheetTalent: (id) =>
      Promise.resolve(id === SHEET ? { shootId: SHOOT, clientSlug: "bearaby", shared: { client: "Bearaby", shoot_date: "2026-12-20" }, people: [{ id: A1, name: "Ana Lee", email: "ana@example.com", fields: { call_time: "07:30" } }] } : null),
    senderName: () => Promise.resolve("Chloe"),
    getConnection: () => Promise.resolve(connection),
    saveConnection: (userId, email, enc) => {
      saved.push({ userId, email, enc });
      connection = { email, refresh_token_enc: enc };
      return Promise.resolve();
    },
    deleteConnection: () => {
      connection = null;
      return Promise.resolve();
    },
    logDraft: (row) => {
      logs.push(row);
      return Promise.resolve(`log-${logs.length}`);
    },
    logAsk: (row) => {
      asks.push(row);
      return Promise.resolve();
    },
    ...over,
  };
  return { store, logs, asks, saved, connect: async () => (connection = { email: "chloe@goodo.test", refresh_token_enc: await encryptToken("rt", KEY) }) };
}

interface Call {
  url: string;
  method: string;
  body: string;
  auth: string | null;
}

function mockGoogle(opts: { failDraftOn?: number; tokenStatus?: number } = {}) {
  const calls: Call[] = [];
  let drafts = 0;
  const fetchFn = (input: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    calls.push({ url: input, method: init.method ?? "GET", body: String(init.body ?? ""), auth: headers.get("Authorization") });
    if (input === "https://oauth2.googleapis.com/token") {
      if (opts.tokenStatus) return Promise.resolve(new Response("{}", { status: opts.tokenStatus }));
      const isCode = String(init.body).includes("authorization_code");
      return Promise.resolve(new Response(JSON.stringify(isCode ? { access_token: "at", refresh_token: "rt-new" } : { access_token: "at" })));
    }
    if (input.endsWith("/profile")) return Promise.resolve(new Response(JSON.stringify({ emailAddress: "chloe@goodo.test" })));
    if (input.endsWith("/drafts")) {
      drafts++;
      if (opts.failDraftOn === drafts) return Promise.resolve(new Response("{}", { status: 503 }));
      return Promise.resolve(new Response(JSON.stringify({ id: `d${drafts}`, message: { threadId: `t${drafts}` } })));
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  return { fetchFn, calls };
}

const post = (body: unknown) => new Request("https://x/functions/v1/gmail-drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const authorize = () => Promise.resolve({ userId: USER });
const base = { kind: "availability", template_id: TPL, actor_ids: [A1, A2], shared: { client: "Bearaby", tentative_date: "2026-12-20", call_window: "9am to 5pm" } };

Deno.test("preview renders every actor and creates nothing", async () => {
  const f = fakeStore();
  const g = mockGoogle();
  const res = await handler(post({ action: "preview", ...base }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(res.status, 200);
  const j = await res.json();
  assertEquals(j.drafts.length, 2);
  assertEquals(j.drafts[0].subject, "Bearaby on 2026-12-20");
  assert(j.drafts[0].body.includes("Hi Ana, window 9am to 5pm. Chloe"));
  assertEquals(j.blocked_by_gaps, false);
  assertEquals(g.calls.length, 0);
  assertEquals(f.logs.length, 0);
});

Deno.test("create makes one draft per actor, logs each and logs availability asked for the shoot", async () => {
  const f = fakeStore();
  await f.connect();
  const g = mockGoogle();
  const res = await handler(post({ action: "create", ...base, shoot_id: SHOOT, client_slug: "bearaby" }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(res.status, 200);
  const j = await res.json();
  assertEquals(j.created.map((c: { draft_id: string }) => c.draft_id), ["d1", "d2"]);
  const draftCalls = g.calls.filter((c) => c.url.endsWith("/drafts"));
  assertEquals(draftCalls.length, 2);
  assert(draftCalls.every((c) => c.method === "POST" && c.auth === "Bearer at"));
  assertEquals(f.logs.map((l) => [l.person_id, l.shoot_id, l.gmail_thread_id]), [[A1, SHOOT, "t1"], [A2, SHOOT, "t2"]]);
  assertEquals(f.asks.map((a) => a.actor_id), [A1, A2]);
});

Deno.test("verdanote never sends: no call goes to a send endpoint", async () => {
  const f = fakeStore();
  await f.connect();
  const g = mockGoogle();
  await handler(post({ action: "create", ...base }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assert(g.calls.every((c) => !/send/i.test(c.url)));
  const src = await Deno.readTextFile(new URL("../_shared/gmail-client.ts", import.meta.url));
  assert(!/messages\/send|drafts\/send|\.send\(/.test(src));
});

Deno.test("a missing merge field blocks create (422) until accept_gaps, and the gap stays visible in the draft", async () => {
  const f = fakeStore();
  await f.connect();
  const g = mockGoogle();
  const gappy = { ...base, shared: { client: "Bearaby", tentative_date: "2026-12-20" } };
  const preview = await (await handler(post({ action: "preview", ...gappy }), { env, store: f.store, fetch: g.fetchFn, authorize })).json();
  assertEquals(preview.blocked_by_gaps, true);
  assertEquals(preview.can_accept_gaps, true);
  assert(preview.drafts[0].body.includes("[[MISSING: call_window]]"));

  const blocked = await handler(post({ action: "create", ...gappy }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(blocked.status, 422);
  assertEquals((await blocked.json()).gapped.length, 2);
  assertEquals(g.calls.filter((c) => c.url.endsWith("/drafts")).length, 0);

  const accepted = await handler(post({ action: "create", ...gappy, accept_gaps: true }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(accepted.status, 200);
});

Deno.test("an actor with no email never gets a draft, even with gaps accepted", async () => {
  const f = fakeStore({ loadActors: () => Promise.resolve([{ id: A1, name: "Ana", email: null }]) });
  await f.connect();
  const g = mockGoogle();
  const res = await handler(post({ action: "create", ...base, actor_ids: [A1], accept_gaps: true }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(res.status, 422);
  assertEquals(g.calls.length, 0);
});

Deno.test("create without a connection answers 409 not_connected", async () => {
  const f = fakeStore();
  const res = await handler(post({ action: "create", ...base }), { env, store: f.store, fetch: mockGoogle().fetchFn, authorize });
  assertEquals(res.status, 409);
  assertEquals((await res.json()).error, "not_connected");
});

Deno.test("a Gmail failure stops at the failing person, keeps and reports the drafts already made", async () => {
  const f = fakeStore();
  await f.connect();
  const g = mockGoogle({ failDraftOn: 2 });
  const res = await handler(post({ action: "create", ...base }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(res.status, 502);
  const j = await res.json();
  assertEquals(j.error, "google_error");
  assertEquals(j.google_status, 503);
  assertEquals(j.failed_person_id, A2);
  assertEquals(j.created.length, 1);
  assertEquals(f.logs.length, 1);
  assertEquals(f.asks.length, 1);
});

Deno.test("a rejected Google sign-in is a visible error, not a crash", async () => {
  const f = fakeStore();
  await f.connect();
  const res = await handler(post({ action: "create", ...base }), { env, store: f.store, fetch: mockGoogle({ tokenStatus: 400 }).fetchFn, authorize });
  assertEquals(res.status, 502);
  assertEquals((await res.json()).step, "sign-in");
});

Deno.test("talent call sheet drafts: one per talent person on the sheet, logged against the shoot, no availability ask", async () => {
  const f = fakeStore({
    loadTemplate: () => Promise.resolve({ id: TPL, kind: "talent_call_sheet", subject: "Booked {{shoot_date}}", body: "Hi {{first_name}}, call {{call_time}}: {{talent_link}}" }),
  });
  await f.connect();
  const g = mockGoogle();
  const gapRes = await handler(post({ action: "create", kind: "talent_call_sheet", template_id: TPL, call_sheet_id: SHEET }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(gapRes.status, 422);
  const res = await handler(post({ action: "create", kind: "talent_call_sheet", template_id: TPL, call_sheet_id: SHEET, shared: { talent_link: "https://www.verdanote.com/t/abc" } }), { env, store: f.store, fetch: g.fetchFn, authorize });
  assertEquals(res.status, 200);
  assertEquals(f.logs.length, 1);
  assertEquals(f.logs[0].shoot_id, SHOOT);
  assertEquals(f.logs[0].person_type, "talent");
  assertEquals(f.asks.length, 0);
});

Deno.test("the one edit before creating replaces the template text", async () => {
  const f = fakeStore();
  const res = await handler(post({ action: "preview", ...base, template: { subject: "Custom {{client}}", body: "Hello {{first_name}}" } }), { env, store: f.store, fetch: mockGoogle().fetchFn, authorize });
  const j = await res.json();
  assertEquals(j.drafts[0].subject, "Custom Bearaby");
  assertEquals(j.drafts[0].body, "Hello Ana");
});

Deno.test("status, auth_url and not_configured", async () => {
  const f = fakeStore();
  const s1 = await (await handler(post({ action: "status" }), { env, store: f.store, authorize })).json();
  assertEquals(s1, { configured: true, connected: false, email: null });
  await f.connect();
  assertEquals((await (await handler(post({ action: "status" }), { env, store: f.store, authorize })).json()).email, "chloe@goodo.test");

  const url = new URL((await (await handler(post({ action: "auth_url", return_path: "/dashboard/production/actors" }), { env, store: f.store, authorize, now: () => 1000 })).json()).url);
  assertEquals(url.searchParams.get("scope"), "https://www.googleapis.com/auth/gmail.compose");
  assertEquals(url.searchParams.get("redirect_uri"), "https://proj.supabase.co/functions/v1/gmail-drafts");
  assertEquals((await verifyState(url.searchParams.get("state")!, KEY, 2000))?.userId, USER);

  const none = (n: string) => (n === "SUPABASE_URL" ? ENV.SUPABASE_URL : undefined);
  const nc = await (await handler(post({ action: "status" }), { env: none, store: f.store, authorize })).json();
  assertEquals(nc.configured, false);
  assertEquals(nc.missing.length, 3);
  assertEquals((await handler(post({ action: "create", ...base }), { env: none, store: f.store, authorize })).status, 503);
});

Deno.test("the OAuth callback stores the refresh token encrypted and sends the browser back", async () => {
  const f = fakeStore();
  const g = mockGoogle();
  const state = await signState(USER, KEY, 1000, "/dashboard/production/actors");
  const res = await handler(new Request(`https://x/functions/v1/gmail-drafts?code=abc&state=${state}`), { env, store: f.store, fetch: g.fetchFn, now: () => 2000 });
  assertEquals(res.status, 302);
  assertEquals(res.headers.get("Location"), "https://www.verdanote.com/dashboard/production/actors?gmail=connected");
  assertEquals(f.saved.length, 1);
  assertEquals(f.saved[0].email, "chloe@goodo.test");
  assert(!f.saved[0].enc.includes("rt-new"));
  assertEquals(await decryptToken(f.saved[0].enc, KEY), "rt-new");

  const bad = await handler(new Request("https://x/functions/v1/gmail-drafts?code=abc&state=forged"), { env, store: f.store, fetch: g.fetchFn, now: () => 2000 });
  assert(bad.headers.get("Location")!.endsWith("gmail=error"));
  assertEquals(f.saved.length, 1);
});

Deno.test("tokens never appear in a response", async () => {
  const f = fakeStore();
  await f.connect();
  const g = mockGoogle();
  const texts: string[] = [];
  for (const action of ["status", "preview", "create"]) {
    texts.push(await (await handler(post({ action, ...base }), { env, store: f.store, fetch: g.fetchFn, authorize })).text());
  }
  for (const t of texts) assert(!/refresh|"at"|rt-new|v1\./.test(t));
});

Deno.test("only staff: a non-staff caller is refused before anything is read", async () => {
  const f = fakeStore();
  const res = await handler(post({ action: "status" }), { env, store: f.store, authorize: () => Promise.resolve(new Response("{}", { status: 403 })) });
  assertEquals(res.status, 403);
});
