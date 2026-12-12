// Tests for ad-studio-generate (Ad Studio US-004): Gemini calls with the company key, staff only,
// every call logged.
//
// No database and no network: the caller, account check, log and fetch are stubbed. Covered:
//   * the gate: the resolver's 401 passes through; a client, a login with no role and the service
//     role get 403 with nothing sent to Gemini and nothing logged
//   * input checks (method, JSON, kind, model allow-list, aspect, contents, unknown account)
//   * success: the body goes to the chosen model with the key in the header only, the reply comes
//     back unchanged, one success row is logged
//   * failure: a Gemini 400 comes back as a readable 400, a 500 as 502, a network error as 502,
//     each logged as a failure; no key means 503 and a logged failure
//   * the key never appears in a response body or a log row, even when Gemini echoes it
//
//   deno test -A supabase/functions/ad-studio-generate/index.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { Caller } from "../_shared/internal-auth.ts";

Deno.env.set("AD_STUDIO_GENERATE_NO_SERVE", "1");
const { handler, IMAGE_MODEL, GEMINI_BASE } = await import("./index.ts");
type GenerationLog = import("./index.ts").GenerationLog;
type Deps = import("./index.ts").Deps;

const STAFF: Caller = { kind: "user", isStaff: true, userId: "u-staff", roles: ["employee"] };
const CLIENT: Caller = { kind: "user", isStaff: false, userId: "u-client", roles: ["client"] };
const NO_ROLE: Caller = { kind: "user", isStaff: false, userId: "u-none", roles: [] };
const SERVICE: Caller = { kind: "service", isStaff: true, userId: null };
const KEY = "AIzaTEST-not-a-real-key-123";

const GOOD = {
  account_id: "act_staging_bearaby",
  kind: "generate",
  model: IMAGE_MODEL,
  aspect_ratio: "4:5",
  request: {
    contents: [{ role: "user", parts: [{ text: "Create a polished 4:5 ad" }, { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }] }],
    generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "4:5" } },
  },
};

const IMAGE_REPLY = {
  candidates: [{ content: { parts: [{ text: "Ad" }, { inlineData: { mimeType: "image/png", data: "AAAA" } }] } }],
};

async function run(
  body: unknown,
  opts: { caller?: Caller | Response; key?: string; reply?: () => Response | Promise<Response>; raw?: string; account?: boolean; canUseBrief?: Deps["canUseBrief"] } = {},
) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const logs: GenerationLog[] = [];
  const env: Record<string, string> = opts.key === undefined ? { GEMINI_API_KEY: KEY } : opts.key ? { GEMINI_API_KEY: opts.key } : {};
  const res = await handler(
    new Request("https://fn.test/ad-studio-generate", { method: "POST", body: opts.raw ?? JSON.stringify(body) }),
    {
      resolveCaller: () => Promise.resolve(opts.caller ?? STAFF),
      env: (n) => env[n],
      accountExists: () => Promise.resolve(opts.account ?? true),
      canUseBrief: opts.canUseBrief,
      log: (row) => (logs.push(row), Promise.resolve()),
      fetch: (url, init) => {
        sent.push({ url, init });
        return Promise.resolve(opts.reply ? opts.reply() : new Response(JSON.stringify(IMAGE_REPLY), { status: 200 }));
      },
    },
  );
  const text = await res.text();
  return { res, text, sent, logs };
}

const runWith = (body: unknown) => run(body);

Deno.test("generation provenance requires a brief visible to the caller for the selected client", async () => {
  const briefId = "decafbad-0000-4000-8000-000000000001";
  const request = { ...GOOD, brief_id: briefId };
  assertEquals((await run({ ...request, brief_id: "bad-id" })).res.status, 400);
  const denied = await run(request, { canUseBrief: () => Promise.resolve(false) });
  assertEquals(denied.res.status, 400);
  assertEquals(denied.sent.length, 0);
  const allowed = await run(request, {
    canUseBrief: (_authorization, id, account) => Promise.resolve(id === briefId && account === GOOD.account_id),
  });
  assertEquals(allowed.res.status, 200);
  assertEquals(allowed.logs[0].brief_id, briefId);
});

Deno.test("a staff rewrite needs a client and uses the configured text model", async () => {
  const request = { contents: [{ role: "user", parts: [{ text: "Adapt this hook for our client" }] }] };
  const body = { kind: "rewrite", account_id: GOOD.account_id, request };
  const denied = await run(body, { caller: CLIENT });
  assertEquals(denied.res.status, 403);
  assertEquals(denied.sent.length, 0);
  assertEquals((await run({ ...body, account_id: null })).res.status, 400);
  const ok = await run(body);
  assertEquals(ok.res.status, 200);
  assert(ok.sent[0].url.endsWith("/gemini-3.5-flash-lite:generateContent"));
  assertEquals(ok.logs[0].kind, "rewrite");
});

Deno.test("a 401 from the resolver passes through", async () => {
  const { res, sent, logs } = await run(GOOD, { caller: new Response("no", { status: 401 }) });
  assertEquals(res.status, 401);
  assertEquals(sent.length + logs.length, 0);
});

for (const [name, caller] of [["a client", CLIENT], ["a login with no role", NO_ROLE], ["the service role", SERVICE]] as const) {
  Deno.test(`${name} is refused and nothing goes to Gemini`, async () => {
    const { res, sent, logs } = await run(GOOD, { caller });
    assertEquals(res.status, 403);
    assertEquals(sent.length, 0);
    assertEquals(logs.length, 0);
  });
}

Deno.test("input checks", async () => {
  assertEquals((await run(null, { raw: "{" })).res.status, 400);
  assertEquals((await run({ ...GOOD, kind: "video" })).res.status, 400);
  assertEquals((await run({ ...GOOD, model: "gemini-ultra-unknown" })).res.status, 400);
  assertEquals((await run({ ...GOOD, aspect_ratio: "2:3" })).res.status, 400);
  assertEquals((await run({ ...GOOD, request: { contents: [] } })).res.status, 400);
  const unknown = await run(GOOD, { account: false });
  assertEquals(unknown.res.status, 400);
  assertEquals(unknown.sent.length, 0);
  const get = await handler(new Request("https://fn.test/x", { method: "GET" }), { resolveCaller: () => Promise.resolve(STAFF) });
  assertEquals(get.status, 405);
});

Deno.test("a staff call goes to the chosen model with the key in the header only, and is logged", async () => {
  const { res, text, sent, logs } = await run(GOOD);
  assertEquals(res.status, 200);
  assertEquals(JSON.parse(text), IMAGE_REPLY);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].url, `${GEMINI_BASE}/${IMAGE_MODEL}:generateContent`);
  assertEquals((sent[0].init.headers as Record<string, string>)["x-goog-api-key"], KEY);
  assert(!sent[0].url.includes(KEY));
  assertEquals(JSON.parse(String(sent[0].init.body)), GOOD.request);
  assertEquals(logs.length, 1);
  assertEquals(logs[0].success, true);
  assertEquals(logs[0].account_id, "act_staging_bearaby");
  assertEquals(logs[0].user_id, "u-staff");
  assertEquals(logs[0].model, IMAGE_MODEL);
  assertEquals(logs[0].aspect_ratio, "4:5");
});

Deno.test("the run id of a Generate click is logged; anything not a uuid is dropped", async () => {
  const run = "0b6c3f1e-6a0b-4c55-9f43-2a7d1c9e8f10";
  assertEquals((await (async () => { const r = await runWith({ ...GOOD, run_id: run }); return r.logs[0].run_id; })()), run);
  assertEquals((await runWith({ ...GOOD, run_id: "not-a-uuid" })).logs[0].run_id, null);
  assertEquals((await runWith(GOOD)).logs[0].run_id, null);
});

Deno.test("a Gemini 400 comes back readable, logged as a failure", async () => {
  const { res, text, logs } = await run(GOOD, {
    reply: () => new Response(JSON.stringify({ error: { message: "imageConfig.task is not a valid field" } }), { status: 400 }),
  });
  assertEquals(res.status, 400);
  assertEquals(JSON.parse(text).error, "imageConfig.task is not a valid field");
  assertEquals(logs[0].success, false);
  assert(logs[0].error?.includes("imageConfig.task"));
});

Deno.test("a Gemini 500 and a network error are 502, logged", async () => {
  const five = await run(GOOD, { reply: () => new Response("boom", { status: 500 }) });
  assertEquals(five.res.status, 502);
  assertEquals(five.logs[0].success, false);
  const net = await run(GOOD, { reply: () => Promise.reject(new Error("connection reset")) });
  assertEquals(net.res.status, 502);
  assertEquals(net.logs[0].success, false);
});

Deno.test("no key: 503, logged, nothing sent", async () => {
  const { res, sent, logs } = await run(GOOD, { key: "" });
  assertEquals(res.status, 503);
  assertEquals(sent.length, 0);
  assertEquals(logs[0].success, false);
});

Deno.test("the key never leaves in a response or a log row, even if Gemini echoes it", async () => {
  const echo = await run(GOOD, {
    reply: () => new Response(JSON.stringify({ error: { message: `API key ${KEY} is invalid` } }), { status: 400 }),
  });
  assert(!echo.text.includes(KEY));
  assert(!JSON.stringify(echo.logs).includes(KEY));
  const ok = await run(GOOD, { reply: () => new Response(JSON.stringify({ note: KEY, ...IMAGE_REPLY }), { status: 200 }) });
  assert(!ok.text.includes(KEY));
});
