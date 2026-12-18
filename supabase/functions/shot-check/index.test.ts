import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handler, type SlackLike } from "./index.ts";
import { sha256Hex } from "../_shared/public-link.ts";

const TOKEN = "t".repeat(48);
const SHOT = "11111111-1111-4111-8111-111111111111";
const CHECK = "22222222-2222-4222-8222-222222222222";
const FAKE_BOT = "fake-bot-credential-for-tests";
const ENV = (name: string) => ({ SLACK_BOT_TOKEN: FAKE_BOT, SLACK_SHOT_CHECK_CHANNEL_ID: "C0123456789" } as Record<string, string>)[name];
// The smallest thing that starts like a JPEG.
const JPEG_B64 = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46));

interface Call { name: string; args: Record<string, unknown> }

function fakeDb(opts: {
  begin?: Record<string, unknown>;
  list?: Record<string, unknown>;
  switchOn?: boolean;
  record?: string;
  uploadFails?: boolean;
} = {}) {
  const calls: Call[] = [];
  const uploads: { path: string; size: number }[] = [];
  const db = {
    calls,
    uploads,
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      if (name === "public_link_rate_hit") return Promise.resolve({ data: true, error: null });
      if (name === "public_shot_check_begin") {
        return Promise.resolve({
          data: opts.begin ?? { status: "ok", check_id: CHECK, shot_text: "Wide of the kitchen", asset_name: "Asset A", client_name: "Acme", shoot_date: "2026-12-20" },
          error: null,
        });
      }
      if (name === "public_shot_check_list") return Promise.resolve({ data: opts.list ?? { status: "ok", checks: [] }, error: null });
      if (name === "shot_check_record_reply") return Promise.resolve({ data: opts.record ?? "ok", error: null });
      return Promise.resolve({ data: null, error: null });
    },
    from(table: string) {
      calls.push({ name: `from:${table}`, args: {} });
      return {
        select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { enabled: opts.switchOn !== false }, error: null }) }) }),
      };
    },
    storage: {
      from: () => ({
        upload: (path: string, bytes: Uint8Array) => {
          if (opts.uploadFails) return Promise.resolve({ error: { message: "down" } });
          uploads.push({ path, size: bytes.length });
          return Promise.resolve({ error: null });
        },
        createSignedUrl: (path: string) => Promise.resolve({ data: { signedUrl: `https://signed.example/${path}?sig=1` }, error: null }),
      }),
    },
  };
  return db;
}

function fakeSlack(opts: { post?: { kind: string; body?: Record<string, unknown> }; replies?: { kind: string; body?: Record<string, unknown> } } = {}) {
  const posted: { channel: string; text: string }[] = [];
  const read: { channel: string; ts: string }[] = [];
  const slack: SlackLike & { posted: typeof posted; read: typeof read } = {
    posted,
    read,
    postMessage(channel, text) {
      posted.push({ channel, text });
      return Promise.resolve(opts.post ?? { kind: "ok", body: { ts: "1700000000.000100", channel } });
    },
    replies(channel, ts) {
      read.push({ channel, ts });
      return Promise.resolve(opts.replies ?? { kind: "ok", body: { messages: [] } });
    },
  };
  return slack;
}

const req = (body: unknown, method = "POST") =>
  new Request("https://x.test/shot-check", { method, headers: { "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined });

const ask = (extra: Record<string, unknown> = {}) => ({ token: TOKEN, action: "ask", shot_id: SHOT, check_id: CHECK, question: "Is this lens ok?", ...extra });

Deno.test("ask: posts shot, question and a signed photo address to the channel, then records the Slack thread", async () => {
  const db = fakeDb();
  const slack = fakeSlack();
  const res = await handler(req(ask({ photo: JPEG_B64 })), { db, slack, env: ENV });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true, check_id: CHECK, slack: "posted", photo: true });
  assertEquals(slack.posted.length, 1);
  assertEquals(slack.posted[0].channel, "C0123456789");
  const text = slack.posted[0].text;
  for (const want of ["Acme", "Asset A", "Wide of the kitchen", "Is this lens ok?", "https://signed.example/" + CHECK + ".jpg"]) assert(text.includes(want), want);
  assert(!text.includes(TOKEN), "the link token never goes to Slack");
  assertEquals(db.uploads, [{ path: `${CHECK}.jpg`, size: 8 }]);
  const begin = db.calls.find((c) => c.name === "public_shot_check_begin")!;
  assertEquals(begin.args.p_token_hash, await sha256Hex(TOKEN));
  const set = db.calls.filter((c) => c.name === "shot_check_set_slack").pop()!;
  assertEquals(set.args.p_state, "posted");
  assertEquals(set.args.p_ts, "1700000000.000100");
  assertEquals(set.args.p_photo_path, `${CHECK}.jpg`);
});

Deno.test("ask: with no token, channel or switch nothing goes to Slack and the check says so", async () => {
  for (const [label, db, env] of [
    ["no token", fakeDb(), (n: string) => (n === "SLACK_SHOT_CHECK_CHANNEL_ID" ? "C0123456789" : undefined)],
    ["no channel", fakeDb(), (n: string) => (n === "SLACK_BOT_TOKEN" ? FAKE_BOT : undefined)],
    ["switch off", fakeDb({ switchOn: false }), ENV],
  ] as const) {
    const slack = fakeSlack();
    const res = await handler(req(ask()), { db, slack, env });
    assertEquals(res.status, 200, label);
    assertEquals((await res.json()).slack, "not_configured", label);
    assertEquals(slack.posted.length, 0, label);
    assertEquals(db.calls.filter((c) => c.name === "shot_check_set_slack").pop()!.args.p_state, "not_configured", label);
  }
});

Deno.test("ask: Slack refusing or not answering leaves the check saved and marked failed, ready for a retry", async () => {
  for (const post of [{ kind: "rejected" }, { kind: "unknown" }, { kind: "rate_limited" }]) {
    const db = fakeDb();
    const res = await handler(req(ask()), { db, slack: fakeSlack({ post }), env: ENV });
    assertEquals(res.status, 200);
    assertEquals((await res.json()).slack, "failed");
    assertEquals(db.calls.filter((c) => c.name === "shot_check_set_slack").pop()!.args.p_state, "failed");
  }
});

Deno.test("ask: a repeat of a check that already reached Slack does not post again", async () => {
  const db = fakeDb({ begin: { status: "exists", slack_state: "posted", photo_path: null } });
  const slack = fakeSlack();
  const res = await handler(req(ask()), { db, slack, env: ENV });
  assertEquals(await res.json(), { ok: true, check_id: CHECK, slack: "posted" });
  assertEquals(slack.posted.length, 0);
});

Deno.test("ask: a repeat of a failed check posts it again with the same check id", async () => {
  const db = fakeDb({ begin: { status: "exists", slack_state: "failed", photo_path: null, shot_text: "S", asset_name: "A" } });
  const slack = fakeSlack();
  const res = await handler(req(ask()), { db, slack, env: ENV });
  assertEquals((await res.json()).slack, "posted");
  assertEquals(slack.posted.length, 1);
});

Deno.test("ask: a photo that will not upload does not stop the question", async () => {
  const db = fakeDb({ uploadFails: true });
  const slack = fakeSlack();
  const res = await handler(req(ask({ photo: JPEG_B64 })), { db, slack, env: ENV });
  assertEquals(await res.json(), { ok: true, check_id: CHECK, slack: "posted", photo: false });
  assertEquals(slack.posted.length, 1);
});

Deno.test("ask: bad input is 400 and never reaches the database or Slack", async () => {
  const bad = [
    ask({ question: "" }),
    ask({ question: "x".repeat(501) }),
    ask({ shot_id: "nope" }),
    ask({ check_id: "nope" }),
    ask({ photo: btoa("<script>alert(1)</script>") }),
    ask({ photo: "not base64!!" }),
    ask({ photo: btoa("x".repeat(400 * 1024)) }),
  ];
  for (const body of bad) {
    const db = fakeDb();
    const slack = fakeSlack();
    const res = await handler(req(body), { db, slack, env: ENV });
    assert(res.status === 400 || res.status === 413, `${res.status} ${JSON.stringify(body).slice(0, 60)}`);
    assert(!db.calls.some((c) => c.name === "public_shot_check_begin"));
    assertEquals(slack.posted.length, 0);
  }
});

Deno.test("tokens: bad, unknown and revoked answer like every other link", async () => {
  assertEquals((await handler(req(ask({ token: "short" })), { db: fakeDb(), slack: fakeSlack(), env: ENV })).status, 404);
  assertEquals((await handler(req(ask()), { db: fakeDb({ begin: { status: "not_found" } }), slack: fakeSlack(), env: ENV })).status, 404);
  assertEquals((await handler(req(ask()), { db: fakeDb({ begin: { status: "revoked" } }), slack: fakeSlack(), env: ENV })).status, 410);
  assertEquals((await handler(req(ask()), { db: fakeDb({ begin: { status: "invalid" } }), slack: fakeSlack(), env: ENV })).status, 400);
  assertEquals((await handler(req({ token: TOKEN, action: "status" }), { db: fakeDb({ list: { status: "not_found" } }), env: ENV })).status, 404);
});

Deno.test("requests: only POST, only known actions, body capped", async () => {
  assertEquals((await handler(req({}, "GET"), { db: fakeDb(), env: ENV })).status, 405);
  assertEquals((await handler(req({ token: TOKEN, action: "delete" }), { db: fakeDb(), env: ENV })).status, 400);
  const big = new Request("https://x.test/shot-check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(ask({ photo: "A".repeat(460 * 1024) })),
  });
  assertEquals((await handler(big, { db: fakeDb(), env: ENV })).status, 413);
});

const OPEN = {
  id: CHECK, shot_id: SHOT, question: "Is this lens ok?", status: "open", reply: null, slack_state: "posted",
  slack_channel: "C0123456789", slack_ts: "1700000000.000100", polled_at: null, created_at: "2026-12-20T10:00:00Z",
};

Deno.test("status: a person's reply in the thread is saved and shown; the bot's own message is not an answer", async () => {
  const db = fakeDb({ list: { status: "ok", checks: [OPEN] } });
  const slack = fakeSlack({
    replies: {
      kind: "ok",
      body: { messages: [{ ts: "1700000000.000100", text: "Shot check from set" }, { ts: "1700000001.0", text: "auto", bot_id: "B1" }, { ts: "1700000002.0", text: "  Yes, go with the 35.  " }] },
    },
  });
  const res = await handler(req({ token: TOKEN, action: "status" }), { db, slack, env: ENV });
  const body = await res.json();
  assertEquals(body.checks[0].status, "answered");
  assertEquals(body.checks[0].reply, "Yes, go with the 35.");
  assertEquals(slack.read, [{ channel: "C0123456789", ts: "1700000000.000100" }]);
  const rec = db.calls.find((c) => c.name === "shot_check_record_reply")!;
  assertEquals(rec.args, { p_check_id: CHECK, p_reply: "Yes, go with the 35." });
});

Deno.test("status: no answer yet stays open and says so; keys are explicit (no Slack ids or paths)", async () => {
  const db = fakeDb({ list: { status: "ok", checks: [OPEN] } });
  const res = await handler(req({ token: TOKEN, action: "status" }), { db, slack: fakeSlack(), env: ENV });
  const text = await res.text();
  const body = JSON.parse(text);
  assertEquals(body.checks[0].status, "open");
  assertEquals(body.checks[0].reply, null);
  assertEquals(Object.keys(body.checks[0]).sort(), ["created_at", "id", "question", "reply", "shot_id", "slack", "status"]);
  for (const bad of ["C0123456789", "1700000000.000100", "slack_ts"]) assert(!text.includes(bad), bad);
  assert(!db.calls.some((c) => c.name === "shot_check_record_reply"));
});

Deno.test("status: a check polled a moment ago is not polled again, and answered ones are never polled", async () => {
  const now = Date.parse("2026-12-20T10:00:10Z");
  const recent = { ...OPEN, polled_at: "2026-12-20T10:00:05Z" };
  const done = { ...OPEN, id: "33333333-3333-4333-8333-333333333333", status: "answered", reply: "ok" };
  const slack = fakeSlack();
  await handler(req({ token: TOKEN, action: "status" }), { db: fakeDb({ list: { status: "ok", checks: [recent, done] } }), slack, env: ENV, now: () => now });
  assertEquals(slack.read.length, 0);
  const slack2 = fakeSlack();
  await handler(req({ token: TOKEN, action: "status" }), { db: fakeDb({ list: { status: "ok", checks: [{ ...OPEN, polled_at: "2026-12-20T09:59:00Z" }] } }), slack: slack2, env: ENV, now: () => now });
  assertEquals(slack2.read.length, 1);
});

Deno.test("status: Slack down or not configured still lists the checks", async () => {
  const down = await handler(req({ token: TOKEN, action: "status" }), { db: fakeDb({ list: { status: "ok", checks: [OPEN] } }), slack: fakeSlack({ replies: { kind: "unknown" } }), env: ENV });
  assertEquals((await down.json()).checks[0].status, "open");
  const none = await handler(req({ token: TOKEN, action: "status" }), { db: fakeDb({ list: { status: "ok", checks: [{ ...OPEN, slack_state: "not_configured" }] } }), env: () => undefined });
  const body = await none.json();
  assertEquals(body.checks[0].slack, "not_configured");
});
