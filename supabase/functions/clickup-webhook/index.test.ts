// Tests for clickup-webhook (OS-007), with an in-memory Supabase and a recorded ClickUp.
//
// Covered: signature (good, bad, missing header, missing secret, constant-time helper); task
// events upsert the task with its client; comment events store comments; stuck keeps the app
// status; taskDeleted removes the row unless it is read-only; tasks outside the three spaces
// and unknown events are ignored; every handled event is recorded as a webhook run; ClickUp
// only receives GET.
//
//   deno test -A supabase/functions/clickup-webhook/index.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.env.set("CLICKUP_WEBHOOK_NO_SERVE", "1");
Deno.env.set("CLICKUP_API_TOKEN", "fake-clickup-token");
Deno.env.set("CLICKUP_WEBHOOK_SECRET", "test-webhook-secret");
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fake-service-role");

import { fakeClickUp, fakeDb } from "../_shared/testing/os-sync-fakes.ts";

const mod = await import("./index.ts");

const CLIENT_SPACE = "90146671303";
const OLD = "2026-11-01T00:00:00.000Z";

function seed() {
  return {
    clients: [{ slug: "bearaby", name: "Bearaby", active: true }, { slug: "royo", name: "Royo", active: false }],
    client_ad_accounts: [],
    ad_accounts: [],
    source_mappings: [],
    os_task_statuses: [
      { status: "assigned", position: 10, stage: "Preparing Content" },
      { status: "editing", position: 90, stage: "Editing" },
      { status: "internal review", position: 100, stage: "Editing" },
    ],
    os_tasks: [
      { id: "app-t2", clickup_task_id: "t2", title: "November Asset 2", status: "internal review", client_slug: "bearaby", read_only: false, last_synced_at: OLD },
      { id: "app-r1", clickup_task_id: "r1", title: "September Asset 1", status: "editing", client_slug: "royo", read_only: true, last_synced_at: OLD },
    ] as Record<string, unknown>[],
  };
}

const bearabyTask = (id: string, status: string) => ({
  id,
  name: `November Asset ${id}`,
  status: { status },
  space: { id: CLIENT_SPACE },
  folder: { id: "f-bearaby", name: "Bearaby", hidden: false },
  list: { id: "l-bpv", name: "Bearaby Project View" },
  custom_fields: [],
});

const ROUTES = {
  "/task/t1": bearabyTask("t1", "editing"),
  "/task/t2": bearabyTask("t2", "stuck"),
  "/task/t9": bearabyTask("t9", "stuck"),
  "/list/l-bpv": { statuses: [{ status: "brief creation", orderindex: 0 }] },
  "/task/x1": { ...bearabyTask("x1", "editing"), space: { id: "999" } },
  "/task/t1/comment": { comments: [{ id: "cm1", comment_text: "Ship it", user: { id: 1, username: "Sam", email: "sam@goodo.test" }, date: "1762900000000" }] },
};

async function sign(body: string, secret = "test-webhook-secret") {
  return await mod.hmacHex(secret, body);
}

async function post(payload: unknown, opts: { signature?: string | null; raw?: string } = {}) {
  const db = fakeDb({ tables: seed() });
  const cu = fakeClickUp(ROUTES);
  const body = opts.raw ?? JSON.stringify(payload);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const sig = opts.signature === undefined ? await sign(body) : opts.signature;
  if (sig !== null) headers["X-Signature"] = sig;
  const res = await mod.handler(new Request("https://fn.local/clickup-webhook", { method: "POST", headers, body }), {
    supabase: db.supabase,
    fetch: cu.fetch,
    background: false,
  });
  const json = await res.json();
  const tasks = new Map(db.table("os_tasks").map((r) => [String(r.clickup_task_id), r]));
  return { res, json, db, cu, tasks };
}

Deno.test("hmac and constant-time compare", async () => {
  assertEquals(await mod.hmacHex("key", "The quick brown fox jumps over the lazy dog"),
    "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  assert(mod.safeEqual("abc", "abc"));
  assert(!mod.safeEqual("abc", "abd"));
  assert(!mod.safeEqual("abc", "abcd"));
  assert(!(await mod.verifySignature(undefined, "x", "y")));
  assert(!(await mod.verifySignature("s", "x", null)));
});

Deno.test("a bad signature is refused before anything is read", async () => {
  const { res, db, cu } = await post({ event: "taskUpdated", task_id: "t1" }, { signature: "deadbeef" });
  assertEquals(res.status, 401);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.log.length, 0);
});

Deno.test("a missing signature is refused", async () => {
  const { res, cu } = await post({ event: "taskUpdated", task_id: "t1" }, { signature: null });
  assertEquals(res.status, 401);
  assertEquals(cu.calls.length, 0);
});

Deno.test("a missing secret refuses every request", async () => {
  Deno.env.delete("CLICKUP_WEBHOOK_SECRET");
  try {
    // Even a signature made with the old secret is refused once the secret is unset.
    const { res, cu } = await post({ event: "taskUpdated", task_id: "t1" });
    assertEquals(res.status, 401);
    assertEquals(cu.calls.length, 0);
  } finally {
    Deno.env.set("CLICKUP_WEBHOOK_SECRET", "test-webhook-secret");
  }
});

Deno.test("an unsigned GET gets 401; a signed GET gets 405", async () => {
  const unsigned = await mod.handler(new Request("https://fn.local/clickup-webhook", { method: "GET" }), { background: false });
  assertEquals(unsigned.status, 401);
  const signed = await mod.handler(
    new Request("https://fn.local/clickup-webhook", { method: "GET", headers: { "X-Signature": await sign("") } }),
    { background: false },
  );
  assertEquals(signed.status, 405);
});

Deno.test("taskUpdated reads the task and upserts it with its client", async () => {
  const { res, json, tasks, cu, db } = await post({ event: "taskUpdated", task_id: "t1", webhook_id: "w" });
  assertEquals(res.status, 200);
  assertEquals(json.outcome, "upserted");
  const t1 = tasks.get("t1")!;
  assertEquals([t1.client_slug, t1.status, t1.is_asset, t1.read_only], ["bearaby", "editing", true, false]);
  assertEquals(cu.calls.filter((c) => c.method !== "GET"), []);
  const runs = db.table("os_sync_runs");
  assertEquals(runs.length, 1);
  assertEquals([runs[0].kind, runs[0].ok], ["webhook", true]);
  assertEquals((runs[0].counts as Record<string, unknown>).event, "taskUpdated");
});

Deno.test("taskCommentPosted stores the comments", async () => {
  const { json, db } = await post({ event: "taskCommentPosted", task_id: "t1" });
  assertEquals(json.outcome, "upserted");
  const comments = db.table("os_task_comments");
  assertEquals(comments.length, 1);
  assertEquals([comments[0].clickup_comment_id, comments[0].body], ["cm1", "Ship it"]);
  assertEquals(comments[0].thread, "internal", "ClickUp comments land in the internal thread");
});

Deno.test("stuck keeps the app status and sets the flag", async () => {
  const { tasks } = await post({ event: "taskStatusUpdated", task_id: "t2" });
  const t2 = tasks.get("t2")!;
  assertEquals([t2.status, t2.raw_status, t2.is_stuck, t2.stuck_reason], ["internal review", "stuck", true, "Stuck in ClickUp"]);
});

Deno.test("a new stuck task takes its list's first status, which is added as Other", async () => {
  const { tasks, db, cu } = await post({ event: "taskCreated", task_id: "t9" });
  assertEquals(tasks.get("t9")!.status, "brief creation");
  assert(cu.calls.some((c) => c.url.endsWith("/list/l-bpv")));
  assertEquals(db.table("os_task_statuses").find((s) => s.status === "brief creation")!.stage, "Other");
});

Deno.test("taskDeleted removes the app row", async () => {
  const { json, tasks, cu } = await post({ event: "taskDeleted", task_id: "t2" });
  assertEquals(json.outcome, "deleted");
  assertEquals(tasks.has("t2"), false);
  assertEquals(cu.calls.length, 0, "a delete needs no ClickUp read");
});

Deno.test("taskDeleted keeps a read-only row", async () => {
  const { json, tasks } = await post({ event: "taskDeleted", task_id: "r1" });
  assertEquals(json.outcome, "kept_read_only");
  assertEquals(tasks.has("r1"), true);
});

Deno.test("a task outside the three spaces is ignored", async () => {
  const { json, tasks } = await post({ event: "taskUpdated", task_id: "x1" });
  assertEquals(json.outcome, "ignored");
  assertEquals(tasks.has("x1"), false);
});

Deno.test("an unknown event is ignored without a ClickUp read or a run row", async () => {
  const { json, cu, db } = await post({ event: "listCreated", list_id: "l1" });
  assertEquals(json.outcome, "ignored");
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_sync_runs").length, 0);
});

Deno.test("a task ClickUp no longer has is reported, not an error", async () => {
  const { json, db } = await post({ event: "taskUpdated", task_id: "missing" });
  assertEquals(json.outcome, "not_found");
  assertEquals(db.table("os_sync_runs")[0].ok, true);
});

Deno.test("a failed write is recorded on the run and still answers 200", async () => {
  const db = fakeDb({ tables: seed(), fail: ["os_tasks:upsert"] });
  const cu = fakeClickUp(ROUTES);
  const body = JSON.stringify({ event: "taskUpdated", task_id: "t1" });
  const res = await mod.handler(
    new Request("https://fn.local/clickup-webhook", { method: "POST", headers: { "X-Signature": await sign(body) }, body }),
    { supabase: db.supabase, fetch: cu.fetch, background: false },
  );
  assertEquals(res.status, 200);
  const runRow = db.table("os_sync_runs")[0];
  assertEquals(runRow.ok, false);
  assert(String(runRow.error).includes("upsert"));
});

Deno.test("the event list matches what the registration script subscribes to", () => {
  assertEquals(mod.WEBHOOK_EVENTS.sort(), [
    "taskAssigneeUpdated", "taskCommentPosted", "taskCommentUpdated", "taskCreated", "taskDeleted",
    "taskDueDateUpdated", "taskMoved", "taskStatusUpdated", "taskUpdated",
  ]);
});

// ------------------------------------------------------------------ OS-017 echo suppression

async function postWith(payload: unknown, extra: { outbox?: Record<string, unknown>[]; routes?: Record<string, unknown> }) {
  const tables = { ...seed(), os_clickup_outbox: extra.outbox ?? [] } as Record<string, Record<string, unknown>[]>;
  const db = fakeDb({ tables });
  const cu = fakeClickUp({ ...ROUTES, ...(extra.routes ?? {}) });
  const body = JSON.stringify(payload);
  const res = await mod.handler(
    new Request("https://fn.local/clickup-webhook", { method: "POST", headers: { "X-Signature": await sign(body) }, body }),
    { supabase: db.supabase, fetch: cu.fetch, background: false },
  );
  return { res, json: await res.json(), db, cu, t: (id: string) => db.table("os_tasks").find((r) => r.clickup_task_id === id)! };
}

const recent = () => new Date(Date.now() - 30_000);

Deno.test("OS-017: the echo of our own write is ignored and changes nothing", async () => {
  const own = recent();
  const { json, t, cu } = await postWith({ event: "taskStatusUpdated", task_id: "t2" }, {
    routes: { "/task/t2": { ...bearabyTask("t2", "assigned"), date_updated: String(own.getTime()) } },
    outbox: [{ id: 1, clickup_task_id: "t2", state: "sent", field: "status", sent_at: own.toISOString(), clickup_updated_at: own.toISOString() }],
  });
  assertEquals(json.outcome, "echo_ignored");
  assertEquals(t("t2").status, "internal review");
  assertEquals(cu.calls.filter((c) => c.method !== "GET"), []);
});

Deno.test("OS-017: a ClickUp change made after our write is applied", async () => {
  const own = recent();
  const { json, t } = await postWith({ event: "taskStatusUpdated", task_id: "t2" }, {
    routes: { "/task/t2": { ...bearabyTask("t2", "assigned"), date_updated: String(own.getTime() + 5000) } },
    outbox: [{ id: 1, clickup_task_id: "t2", state: "sent", field: "status", sent_at: own.toISOString(), clickup_updated_at: own.toISOString() }],
  });
  assertEquals(json.outcome, "upserted");
  assertEquals(t("t2").status, "assigned");
});

Deno.test("OS-017: a field with an app change waiting keeps the app value", async () => {
  const { json, t } = await postWith({ event: "taskStatusUpdated", task_id: "t2" }, {
    routes: { "/task/t2": bearabyTask("t2", "assigned") },
    outbox: [{ id: 1, clickup_task_id: "t2", state: "queued", field: "status" }],
  });
  assertEquals(json.outcome, "upserted");
  assertEquals(t("t2").status, "internal review");
  assertEquals(t("t2").raw_status, "assigned");
});

const richTask = (id: string, over: Record<string, unknown> = {}) => ({
  ...bearabyTask(id, "editing"),
  text_content: "Their brief",
  markdown_description: "**Their** brief",
  priority: { priority: "urgent" },
  start_date: String(Date.parse("2026-12-03T12:00:00Z")),
  tags: [{ name: "gifting" }],
  custom_fields: [{ id: "cf-num", name: "Budget", type: "number", value: 5 }],
  ...over,
});

Deno.test("the task read asks ClickUp for the markdown description, and the new fields are stored", async () => {
  const { json, t, cu } = await postWith({ event: "taskUpdated", task_id: "t2" }, { routes: { "/task/t2": richTask("t2") } });
  assertEquals(json.outcome, "upserted");
  assert(cu.calls.some((c) => c.url.includes("/task/t2?include_markdown_description=true")));
  const row = t("t2");
  assertEquals([row.description, row.description_markdown, row.priority, row.start_date], ["Their brief", "**Their** brief", "urgent", "2026-12-03"]);
  assertEquals(row.clickup_tags, ["gifting"]);
  assertEquals(row.clickup_fields, [{ id: "cf-num", name: "Budget", type: "number", display: "5" }]);
});

Deno.test("OS-017: a description, priority, start date or custom field with an app change waiting keeps the app value", async () => {
  const tables = seed();
  tables.os_tasks[0] = {
    ...tables.os_tasks[0],
    description: "My brief",
    description_markdown: "My brief",
    priority: "low",
    start_date: "2026-12-09",
    clickup_fields: [{ id: "cf-num", name: "Budget", type: "number", display: "99" }],
  };
  const outbox = ["description", "priority", "start_date", "cf:cf-num"].map((field, i) => ({ id: i + 1, clickup_task_id: "t2", state: "queued", field }));
  const db = fakeDb({ tables: { ...tables, os_clickup_outbox: outbox } as Record<string, Record<string, unknown>[]> });
  const cu = fakeClickUp({ ...ROUTES, "/task/t2": richTask("t2") });
  const body = JSON.stringify({ event: "taskUpdated", task_id: "t2" });
  const res = await mod.handler(
    new Request("https://fn.local/clickup-webhook", { method: "POST", headers: { "X-Signature": await sign(body) }, body }),
    { supabase: db.supabase, fetch: cu.fetch, background: false },
  );
  assertEquals((await res.json()).outcome, "upserted");
  const row = db.table("os_tasks").find((r) => r.clickup_task_id === "t2")!;
  assertEquals([row.description, row.description_markdown, row.priority, row.start_date], ["My brief", "My brief", "low", "2026-12-09"]);
  assertEquals((row.clickup_fields as Record<string, unknown>[])[0].display, "99");
  assertEquals(row.clickup_tags, ["gifting"]);
});

Deno.test("OS-017: a comment the app wrote to ClickUp is not imported again", async () => {
  const { json, db } = await postWith({ event: "taskCommentPosted", task_id: "t1" }, {
    outbox: [{ id: 1, clickup_task_id: "t1", state: "sent", kind: "comment", field: "comment", clickup_ref: "cm1" }],
  });
  assertEquals(json.outcome, "upserted");
  assertEquals(db.table("os_task_comments").length, 0);
});

// ------------------------------------------------------------------ rate limit (429)
// A burst of events (a bulk edit in ClickUp) used to hit ClickUp's rate limit: the read failed and
// the change was missed until the nightly run. The reader now waits for the limit to reset.

const NOW_MS = Date.parse("2026-12-11T20:00:00.000Z");

/** Answers 429 for the first `limited` reads of `path`, then hands every read to the fake ClickUp. */
function rateLimitedFetch(path: string, limited: number, headers: Record<string, string>) {
  const cu = fakeClickUp(ROUTES);
  let left = limited;
  const fetchFn = (url: string, init?: RequestInit) => {
    const bare = url.replace("https://api.clickup.com/api/v2", "").split("?")[0];
    if (bare === path && left > 0) {
      left--;
      cu.calls.push({ method: init?.method ?? "GET", url });
      return Promise.resolve(new Response("rate limited", { status: 429, headers }));
    }
    return cu.fetch(url, init);
  };
  return { fetch: fetchFn, calls: cu.calls };
}

async function postLimited(limited: number, headers: Record<string, string>) {
  const db = fakeDb({ tables: seed() });
  const cu = rateLimitedFetch("/task/t1", limited, headers);
  const sleeps: number[] = [];
  const body = JSON.stringify({ event: "taskUpdated", task_id: "t1", webhook_id: "w" });
  const res = await mod.handler(
    new Request("https://fn.local/clickup-webhook", { method: "POST", headers: { "X-Signature": await sign(body) }, body }),
    {
      supabase: db.supabase,
      fetch: cu.fetch,
      background: false,
      patient: { sleep: (ms: number) => (sleeps.push(ms), Promise.resolve()), nowMs: () => NOW_MS, random: () => 0.5 },
    },
  );
  const json = await res.json();
  const run = db.table("os_sync_runs")[0];
  return { json, db, cu, sleeps, run, tasks: new Map(db.table("os_tasks").map((r) => [String(r.clickup_task_id), r])) };
}

Deno.test("429: the read waits until ClickUp's limit resets, then the task is applied", async () => {
  // Resets 30 s from now; the wait is those 30 s plus half of the 20 s spread.
  const { json, sleeps, run, tasks, cu } = await postLimited(1, { "X-RateLimit-Reset": String((NOW_MS + 30_000) / 1000) });
  assertEquals(json.outcome, "upserted");
  assertEquals(sleeps, [40_000]);
  assertEquals(tasks.get("t1")!.status, "editing");
  assertEquals(run.ok, true);
  assertEquals([(run.counts as Record<string, unknown>).rate_limit_waits, (run.counts as Record<string, unknown>).rate_limit_wait_ms], [1, 40_000]);
  assertEquals(cu.calls.filter((c) => c.url.includes("/task/t1?")).length, 2);
  assertEquals(cu.calls.filter((c) => c.method !== "GET"), []);
});

Deno.test("429 with no reset time waits a minute plus the spread", async () => {
  const { json, sleeps } = await postLimited(1, {});
  assertEquals(json.outcome, "upserted");
  assertEquals(sleeps, [70_000]);
});

Deno.test("429: a reset in the past still waits at least a second, and Retry-After is used when there is no reset", async () => {
  const past = await postLimited(1, { "X-RateLimit-Reset": String((NOW_MS - 5_000) / 1000) });
  assertEquals(past.sleeps, [11_000]);
  const after = await postLimited(1, { "Retry-After": "5" });
  assertEquals(after.sleeps, [15_000]);
});

Deno.test("429 that lasts past the wait budget is recorded as failed, as before", async () => {
  // 40 s per wait: two waits fit in 100 s, the third does not.
  const { json, sleeps, run, tasks } = await postLimited(10, { "X-RateLimit-Reset": String((NOW_MS + 30_000) / 1000) });
  assertEquals(json.outcome, "failed");
  assertEquals(sleeps, [40_000, 40_000]);
  assertEquals(run.ok, false);
  assert(String(run.error).includes("[429]"));
  assertEquals(tasks.get("t1"), undefined);
});

Deno.test("other ClickUp errors are not retried", async () => {
  const db = fakeDb({ tables: seed() });
  const cu = fakeClickUp(ROUTES, { "/task/t1": 500 });
  const sleeps: number[] = [];
  const body = JSON.stringify({ event: "taskUpdated", task_id: "t1", webhook_id: "w" });
  const res = await mod.handler(
    new Request("https://fn.local/clickup-webhook", { method: "POST", headers: { "X-Signature": await sign(body) }, body }),
    { supabase: db.supabase, fetch: cu.fetch, background: false, patient: { sleep: (ms: number) => (sleeps.push(ms), Promise.resolve()) } },
  );
  assertEquals((await res.json()).outcome, "failed");
  assertEquals(sleeps, []);
  assertEquals(cu.calls.length, 1);
});
