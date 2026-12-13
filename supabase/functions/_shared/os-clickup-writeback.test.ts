// Tests for the OS-017 ClickUp write-back (os-clickup-writeback.ts), with an in-memory Supabase
// and a fake ClickUp. No test reaches the real ClickUp API: every request goes to fakeCu below.
//
// Covered: write-back off -> held and no ClickUp call; list not allowed -> held; the staging guard
// also has to allow the list; status, due date, people field, comment (both threads) and decision
// writes; ClickUp already matching -> no write; clash where ClickUp is later (ClickUp kept, app row
// updated, logged) and where the app is later (written, logged); our own earlier write is not a
// ClickUp change; retry schedule then failed; 429 waits without using an attempt and stops the
// run; 404 fails at once; read-only tasks are skipped; a sent comment is not posted twice; echo
// detection and pending app values for the webhook; the sync skips our own comments.
//
//   deno test -A supabase/functions/_shared/os-clickup-writeback.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fakeDb } from "./testing/os-sync-fakes.ts";
import { CLICKUP_TEAM_ID, FIELDS } from "./os-task-map.ts";
import { type CommentRow, upsertComments } from "./os-clickup-sync.ts";
import {
  afterFailure,
  dateToMs,
  decideConflict,
  HELD_GUARD,
  HELD_LIST,
  HELD_OFF,
  isEchoOfOwnWrite,
  keepPendingAppValues,
  MAX_ATTEMPTS,
  runWriteback,
} from "./os-clickup-writeback.ts";

const NOW = "2026-11-30T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const BEFORE = (min: number) => new Date(NOW_MS - min * 60_000).toISOString();
const LIST = "901400000001";
const OTHER_LIST = "901400000002";
const STAGING_URL = "https://mnvcksbhbvypuiwozvct.supabase.co";
const PROD_URL = "https://example.supabase.co";

type Row = Record<string, unknown>;

function envOf(values: Record<string, string>) {
  const all: Record<string, string> = { SUPABASE_URL: PROD_URL, CLICKUP_API_TOKEN: "fake-token", ...values };
  return (name: string) => all[name];
}
const ON = { CLICKUP_WRITEBACK_ENABLED: "true", CLICKUP_WRITEBACK_LIST_IDS: LIST };

interface Call {
  method: string;
  path: string;
  body: Row | null;
}

/** A ClickUp stand-in that keeps task state and records every call. */
function fakeCu(tasks: Record<string, Row>, opts: { fail?: Record<string, { status: number; headers?: Record<string, string> }> } = {}) {
  const calls: Call[] = [];
  let clock = NOW_MS + 1000;
  let commentN = 0;
  const members = [
    { user: { id: 11, email: "sam@goodo.test" } },
    { user: { id: 12, email: "ava@goodo.test" } },
  ];
  const fetchFn = (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = url.replace("https://api.clickup.com/api/v2", "").split("?")[0];
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path, body });
    const fail = opts.fail?.[`${method} ${path}`];
    if (fail) return Promise.resolve(new Response("nope", { status: fail.status, headers: fail.headers }));
    const ok = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200 }));
    if (method === "GET" && path === "/team") return ok({ teams: [{ id: CLICKUP_TEAM_ID, members }] });
    const m = path.match(/^\/task\/([^/]+)(\/comment|\/field\/([^/]+))?$/);
    const task = m ? tasks[decodeURIComponent(m[1])] : undefined;
    if (!m || !task) return Promise.resolve(new Response("not found", { status: 404 }));
    if (method === "GET" && !m[2]) return ok(task);
    if (method === "PUT" && !m[2]) {
      if (body && "status" in body) task.status = { status: body.status };
      if (body && "due_date" in body) task.due_date = body.due_date === null ? null : String(body.due_date);
      if (body && "start_date" in body) task.start_date = body.start_date === null ? null : String(body.start_date);
      if (body && "markdown_description" in body) {
        task.markdown_description = body.markdown_description;
        task.text_content = body.markdown_description;
      }
      if (body && "priority" in body) {
        task.priority = body.priority === null ? null : { priority: ["", "urgent", "high", "normal", "low"][Number(body.priority)] };
      }
      task.date_updated = String(clock += 1000);
      return ok(task);
    }
    if (method === "POST" && m[2] === "/comment") {
      task.date_updated = String(clock += 1000);
      return ok({ id: `cu-comment-${++commentN}`, date: clock });
    }
    if (method === "DELETE" && m[3]) {
      const field = (task.custom_fields as Row[]).find((f) => f.id === m[3]);
      if (field) field.value = null;
      task.date_updated = String(clock += 1000);
      return ok({});
    }
    const isPeopleWrite = !!body?.value && typeof body.value === "object" && ("add" in body.value || "rem" in body.value);
    if (method === "POST" && m[3] && !isPeopleWrite) {
      const field = (task.custom_fields as Row[]).find((f) => f.id === m[3]);
      if (field) field.value = body?.value;
      task.date_updated = String(clock += 1000);
      return ok({});
    }
    if (method === "POST" && m[3]) {
      const field = (task.custom_fields as Row[]).find((f) => f.id === m[3]);
      const value = (body?.value ?? {}) as { add?: string[]; rem?: string[] };
      const kept = ((field?.value as Row[]) ?? []).filter((u) => !(value.rem ?? []).includes(String(u.id)));
      const added = members.filter((x) => (value.add ?? []).includes(String(x.user.id))).map((x) => x.user);
      if (field) field.value = [...kept, ...added];
      task.date_updated = String(clock += 1000);
      return ok({});
    }
    return Promise.resolve(new Response("not found", { status: 404 }));
  };
  return { fetch: fetchFn, calls, writes: () => calls.filter((c) => c.method !== "GET") };
}

const cuTask = (id: string, over: Row = {}): Row => ({
  id,
  status: { status: "editing" },
  due_date: null,
  date_updated: String(Date.parse(BEFORE(60))),
  list: { id: LIST },
  custom_fields: [
    { id: FIELDS.strategist.id, name: "Strategist", value: [{ id: 12, email: "ava@goodo.test" }] },
    { id: FIELDS.producer.id, name: "Producer", value: [] },
    { id: FIELDS.editor.id, name: "Editor", value: [] },
  ],
  ...over,
});

let nextId = 1;
const outbox = (over: Row): Row => ({
  id: nextId++,
  task_id: "app-t1",
  clickup_task_id: "t1",
  clickup_list_id: LIST,
  kind: "status",
  field: "status",
  payload: { from: "editing", to: "client review" },
  app_changed_at: BEFORE(5),
  state: "queued",
  attempts: 0,
  next_attempt_at: BEFORE(1),
  clickup_ref: null,
  ...over,
});

function setup(rows: Row[], extra: { tasks?: Row[]; outboxSent?: Row[] } = {}) {
  return fakeDb({
    tables: {
      os_clickup_outbox: [...rows, ...(extra.outboxSent ?? [])],
      os_tasks: extra.tasks ?? [
        { id: "app-t1", clickup_task_id: "t1", clickup_list_id: LIST, read_only: false, status: "client review" },
        { id: "app-t2", clickup_task_id: "t2", clickup_list_id: OTHER_LIST, read_only: false, status: "editing" },
      ],
      os_task_statuses: [{ status: "editing" }, { status: "client review" }, { status: "internal review" }],
    },
    users: { "sam@goodo.test": "u-sam", "ava@goodo.test": "u-ava", "nomember@goodo.test": "u-nomember" },
  });
}

const one = (db: ReturnType<typeof setup>, id: unknown) => db.table("os_clickup_outbox").find((r) => r.id === id)!;

Deno.test("writeback attributes each actor's changes and keeps unconnected client comments on the shared account", async () => {
  const db = setup([
    outbox({ changed_by: "u-ava" }),
    outbox({ changed_by: "u-sam", kind: "comment", field: "comment", payload: { thread: "client", author: "Sam", body: "Approved" } }),
    outbox({ changed_by: "u-nomember", kind: "comment", field: "comment", payload: { thread: "client", author: "Guest", body: "Looks good" } }),
    outbox({ changed_by: null, kind: "comment", field: "comment", payload: { thread: "internal", author: "Staff", body: "Ready" } }),
    outbox({ changed_by: "u-ava", kind: "decision", field: "decision", payload: { author: "Ava", decision: "approved" } }),
  ]);
  const lookups: unknown[] = [];
  db.supabase.rpc = (fn, args) => {
    assertEquals(fn, "os_clickup_token_for_actor");
    const actor = args.p_user_id;
    lookups.push(actor);
    const data = actor === "u-ava" || actor === "u-sam" ? [{ token: `fixture-${actor}` }] : [];
    return Promise.resolve({ data, error: null });
  };
  const cu = fakeCu({ t1: cuTask("t1") });
  const mutations: Array<[string, string | null]> = [];
  const counts = await runWriteback(db.supabase, envOf({ ...ON, CLICKUP_API_TOKEN: "fixture-shared" }), (url, init) => {
    if (init?.method !== "GET") mutations.push([init?.method ?? "", new Headers(init?.headers).get("authorization")]);
    return cu.fetch(url, init);
  }, NOW);
  assertEquals(counts.sent, 5);
  assertEquals(lookups, ["u-ava", "u-sam", "u-nomember"]);
  assertEquals(mutations, [
    ["PUT", "fixture-u-ava"],
    ["POST", "fixture-u-sam"],
    ["POST", "fixture-shared"],
    ["POST", "fixture-shared"],
    ["POST", "fixture-u-ava"],
  ]);
  assert(String(cu.writes()[2].body?.comment_text).includes("Looks good"));
});

for (const status of [401, 403]) {
  Deno.test(`a personal token ClickUp refuses (${status}) is retried once on the shared account, then skipped for the run`, async () => {
    const first = outbox({ changed_by: "u-ava" });
    const second = outbox({ changed_by: "u-ava", kind: "due_date", field: "due_date", payload: { from: null, to: "2026-12-20" } });
    const db = setup([first, second]);
    const lookups: unknown[] = [];
    db.supabase.rpc = (_fn, args) => {
      lookups.push(args.p_user_id);
      return Promise.resolve({ data: [{ token: "fixture-u-ava" }], error: null });
    };
    const cu = fakeCu({ t1: cuTask("t1") });
    const used: Array<string | null> = [];
    const counts = await runWriteback(db.supabase, envOf({ ...ON, CLICKUP_API_TOKEN: "fixture-shared" }), (url, init) => {
      const auth = new Headers(init?.headers).get("authorization");
      used.push(auth);
      if (auth === "fixture-u-ava") return Promise.resolve(new Response("revoked", { status }));
      return cu.fetch(url, init);
    }, NOW);
    assertEquals(counts.sent, 2);
    assertEquals(counts.retrying, 0);
    assertEquals([one(db, first.id).state, one(db, second.id).state], ["sent", "sent"]);
    // One refused personal call, then everything (both rows) goes through the shared account.
    assertEquals(used.filter((a) => a === "fixture-u-ava").length, 1);
    assertEquals(used[0], "fixture-u-ava");
    assert(used.slice(1).every((a) => a === "fixture-shared"));
    assertEquals(lookups, ["u-ava"], "the refused connection is not looked up again this run");
  });
}

Deno.test("an unreadable connection never falls back to the shared account", async () => {
  const row = outbox({ changed_by: "u-ava" });
  const db = setup([row]);
  db.supabase.rpc = () => Promise.resolve({ data: null, error: { message: "fixture database error" } });
  const cu = fakeCu({ t1: cuTask("t1") });
  const counts = await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(counts.retrying, 1);
  assertEquals(cu.calls.length, 0);
  assertEquals(one(db, row.id).last_error, "Could not load the actor's ClickUp connection");
});

Deno.test("an ambiguous personal comment failure sends no duplicate or shared-account attempt", async () => {
  const row = outbox({ changed_by: "u-ava", kind: "comment", payload: { thread: "client", body: "Looks good" } });
  const db = setup([row]);
  db.supabase.rpc = () => Promise.resolve({ data: [{ token: "fixture-personal" }], error: null });
  const attempts: Array<string | null> = [];
  const fetchFailed = (_url: string, init?: RequestInit) => {
    attempts.push(new Headers(init?.headers).get("authorization"));
    // ClickUp may already have accepted the comment before a gateway fails.
    return Promise.resolve(new Response("fixture upstream failure", { status: 502 }));
  };
  const counts = await runWriteback(db.supabase, envOf(ON), fetchFailed, NOW);
  await runWriteback(db.supabase, envOf(ON), fetchFailed, new Date(NOW_MS + 60 * 60_000).toISOString());
  assertEquals(counts.failed, 1);
  assertEquals(attempts, ["fixture-personal"]);
  assertEquals(one(db, row.id).state, "failed");
});

// ------------------------------------------------------------------ pure rules

Deno.test("decideConflict covers every case", () => {
  const base = { appChangedMs: 1000, lastOwnWriteMs: null };
  assertEquals(decideConflict({ ...base, from: "a", to: "b", current: "b", clickupChangedMs: 5000 }), { action: "noop" });
  assertEquals(decideConflict({ ...base, from: "a", to: "b", current: "a", clickupChangedMs: 5000 }), { action: "write", clash: false });
  assertEquals(decideConflict({ ...base, from: "a", to: "b", current: "c", clickupChangedMs: 5000 }), { action: "clash" });
  assertEquals(decideConflict({ ...base, from: "a", to: "b", current: "c", clickupChangedMs: 500 }), { action: "write", clash: true });
  assertEquals(decideConflict({ ...base, from: "a", to: "b", current: "c", clickupChangedMs: 5000, lastOwnWriteMs: 5000 }), { action: "write", clash: true });
  assertEquals(decideConflict({ ...base, from: "a", to: "b", current: "c", clickupChangedMs: null }), { action: "write", clash: true });
});

Deno.test("retry schedule is 1, 5, 15 and 60 minutes, then failed", () => {
  const waits = [1, 2, 3, 4].map((n) => {
    const r = afterFailure(n, 0);
    return r.state === "queued" ? Date.parse(r.nextAttemptAt) / 60_000 : -1;
  });
  assertEquals(waits, [1, 5, 15, 60]);
  assertEquals(afterFailure(MAX_ATTEMPTS, 0), { state: "failed" });
  assertEquals(MAX_ATTEMPTS, 5);
});

Deno.test("dates go to ClickUp as noon UTC", () => {
  assertEquals(dateToMs("2026-12-05"), Date.parse("2026-12-05T12:00:00Z"));
  assertEquals(dateToMs(null), null);
});

// ------------------------------------------------------------------ the switches

Deno.test("write-back off (the default): every row is held and ClickUp is never called", async () => {
  const db = setup([outbox({}), outbox({ kind: "comment", field: "comment", payload: { thread: "internal", body: "Hi", author: "Sam" } })]);
  const cu = fakeCu({ t1: cuTask("t1") });
  const counts = await runWriteback(db.supabase, envOf({ CLICKUP_WRITEBACK_LIST_IDS: LIST }), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(counts.held, 2);
  assert(db.table("os_clickup_outbox").every((r) => r.state === "held" && r.last_error === HELD_OFF));
  const state = db.table("os_clickup_writeback_state")[0];
  assertEquals([state.enabled, state.blocked_reason], [false, "off"]);
});

Deno.test("any value other than true keeps it off", async () => {
  const db = setup([outbox({})]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf({ CLICKUP_WRITEBACK_ENABLED: "yes", CLICKUP_WRITEBACK_LIST_IDS: LIST }), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].state, "held");
});

Deno.test("write-back on: a task on a list that is not allowed is held, never written", async () => {
  const db = setup([outbox({ task_id: "app-t2", clickup_task_id: "t2", clickup_list_id: OTHER_LIST })]);
  const cu = fakeCu({ t2: cuTask("t2", { list: { id: OTHER_LIST } }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals([db.table("os_clickup_outbox")[0].state, db.table("os_clickup_outbox")[0].last_error], ["held", HELD_LIST]);
});

Deno.test("write-back on with an empty allow-list holds everything", async () => {
  const db = setup([outbox({})]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf({ CLICKUP_WRITEBACK_ENABLED: "true" }), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].last_error, HELD_LIST);
  assertEquals(db.table("os_clickup_writeback_state")[0].blocked_reason, "no lists allowed");
});

Deno.test("the current list of the task decides, not the list at the time of the change", async () => {
  const db = setup([outbox({ clickup_list_id: LIST })], {
    tasks: [{ id: "app-t1", clickup_task_id: "t1", clickup_list_id: OTHER_LIST, read_only: false }],
  });
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].state, "held");
});

Deno.test("staging writes only to the one test list the write guard also allows", async () => {
  const blocked = setup([outbox({})]);
  const cu1 = fakeCu({ t1: cuTask("t1") });
  await runWriteback(blocked.supabase, envOf({ ...ON, SUPABASE_URL: STAGING_URL }), cu1.fetch, NOW);
  assertEquals(cu1.calls.length, 0);
  assertEquals(blocked.table("os_clickup_outbox")[0].last_error, HELD_GUARD);

  const allowed = setup([outbox({}), outbox({ task_id: "app-t2", clickup_task_id: "t2", clickup_list_id: OTHER_LIST })]);
  const cu2 = fakeCu({ t1: cuTask("t1"), t2: cuTask("t2", { list: { id: OTHER_LIST } }) });
  await runWriteback(
    allowed.supabase,
    envOf({ ...ON, SUPABASE_URL: STAGING_URL, CLICKUP_WRITE_ALLOWED_LIST_IDS: `${LIST},${OTHER_LIST}` }),
    cu2.fetch,
    NOW,
  );
  assertEquals(cu2.writes().map((c) => c.path), ["/task/t1"]);
  assertEquals(allowed.table("os_clickup_outbox").map((r) => r.state), ["sent", "held"]);
});

// ------------------------------------------------------------------ each kind

Deno.test("status: PUT with the new status, marked sent with ClickUp's update time", async () => {
  const row = outbox({});
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1") });
  const counts = await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes(), [{ method: "PUT", path: "/task/t1", body: { status: "client review" } }]);
  const r = one(db, row.id);
  assertEquals([r.state, r.attempts, r.sent_at], ["sent", 1, NOW]);
  assert(typeof r.clickup_updated_at === "string");
  assertEquals(counts.sent, 1);
  assertEquals(db.table("os_clickup_writeback_state")[0].enabled, true);
});

Deno.test("status: PUT with ClickUp's exact name of the list status", async () => {
  const row = outbox({ payload: { from: "editing", to: "filming" } });
  const db = setup([row]);
  db.table("os_clickup_list_statuses").push(
    { list_id: LIST, status: "filming", name: "Filming", order_index: 10 },
    { list_id: OTHER_LIST, status: "filming", name: "FILMING", order_index: 10 },
  );
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes(), [{ method: "PUT", path: "/task/t1", body: { status: "Filming" } }]);
  assertEquals(one(db, row.id).state, "sent");
});

Deno.test("due date: PUT noon UTC, and null clears it", async () => {
  const set = outbox({ kind: "due_date", field: "due_date", payload: { from: null, to: "2026-12-05" } });
  const db = setup([set]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes()[0].body, { due_date: Date.parse("2026-12-05T12:00:00Z"), due_date_time: false });

  const clear = outbox({ kind: "due_date", field: "due_date", payload: { from: "2026-12-05", to: null } });
  const db2 = setup([clear]);
  const cu2 = fakeCu({ t1: cuTask("t1", { due_date: String(Date.parse("2026-12-05T12:00:00Z")) }) });
  await runWriteback(db2.supabase, envOf(ON), cu2.fetch, NOW);
  assertEquals(cu2.writes()[0].body, { due_date: null, due_date_time: false });
  assertEquals(one(db2, clear.id).state, "sent");
});

Deno.test("people: the role's field gets the new ClickUp member and loses the old one", async () => {
  const row = outbox({ kind: "assignees", field: "strategist", payload: { from: "u-ava", to: "u-sam" } });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes(), [{ method: "POST", path: `/task/t1/field/${FIELDS.strategist.id}`, body: { value: { add: ["11"], rem: ["12"] } } }]);
  assertEquals(one(db, row.id).state, "sent");
});

Deno.test("people: clearing a role removes the person; an unknown member fails without retry", async () => {
  const clear = outbox({ kind: "assignees", field: "strategist", payload: { from: "u-ava", to: null } });
  const db = setup([clear]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes()[0].body, { value: { add: [], rem: ["12"] } });

  const unknown = outbox({ kind: "assignees", field: "producer", payload: { from: null, to: "u-nomember" } });
  const db2 = setup([unknown]);
  const cu2 = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db2.supabase, envOf(ON), cu2.fetch, NOW);
  assertEquals(cu2.writes().length, 0);
  const r = one(db2, unknown.id);
  assertEquals(r.state, "failed");
  assert(String(r.last_error).includes("nomember@goodo.test"));
});

Deno.test("comments: posted once with author and thread, ClickUp id kept", async () => {
  const internal = outbox({ kind: "comment", field: "comment", payload: { thread: "internal", body: "Cut looks good", author: "Sam" } });
  const client = outbox({ kind: "comment", field: "comment", payload: { thread: "client", body: "Can we swap the hook?", author: "Alex" } });
  const db = setup([internal, client]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  const posts = cu.writes();
  assertEquals(posts.map((c) => c.path), ["/task/t1/comment", "/task/t1/comment"]);
  assertEquals(posts[0].body, { comment_text: "Sam commented in Goodo OS (internal thread):\nCut looks good", notify_all: false });
  assertEquals(posts[1].body?.comment_text, "Alex commented in Goodo OS (client thread, the client sees this in Goodo OS):\nCan we swap the hook?");
  assertEquals([one(db, internal.id).clickup_ref, one(db, client.id).clickup_ref], ["cu-comment-1", "cu-comment-2"]);

  // A row whose comment was already posted (ClickUp id kept) is not posted again.
  const again = setup([outbox({ kind: "comment", field: "comment", payload: { body: "x" }, clickup_ref: "cu-comment-9" })]);
  const cu2 = fakeCu({ t1: cuTask("t1") });
  await runWriteback(again.supabase, envOf(ON), cu2.fetch, NOW);
  assertEquals(cu2.calls.length, 0);
  assertEquals(again.table("os_clickup_outbox")[0].state, "sent");
});

Deno.test("comments: a failed follow-up read still stamps the row sent with the ClickUp id, and a second run does not post again", async () => {
  const row = outbox({ kind: "comment", field: "comment", payload: { thread: "internal", body: "Once only", author: "Sam" } });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1") }, { fail: { "GET /task/t1": { status: 500 } } });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 1);
  const stored = one(db, row.id);
  assertEquals([stored.state, stored.clickup_ref], ["sent", "cu-comment-1"]);
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 1);
});

Deno.test("decisions: a comment saying who decided, with the note; no status move", async () => {
  const ok = outbox({ kind: "decision", field: "decision", payload: { decision: "approved", note: null, author: "Alex" } });
  const change = outbox({ kind: "decision", field: "decision", payload: { decision: "changes_requested", note: "Shorter intro", author: "Alex" } });
  const db = setup([ok, change]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().map((c) => [c.method, c.path, c.body?.comment_text]), [
    ["POST", "/task/t1/comment", "Client decision in Goodo OS: approved by Alex."],
    ["POST", "/task/t1/comment", "Client decision in Goodo OS: changes requested by Alex.\nNote: Shorter intro"],
  ]);
  assertEquals(cu.writes().filter((c) => c.method === "PUT").length, 0);
});

Deno.test("review deliveries post once with the approved cut and keep the client note private", async () => {
  const review = (decision: string, version: number | null) => outbox({
    kind: "decision", field: "decision", payload: { review: true, decision, version, author: "Private", note: "Confidential" },
  });
  const db = setup([review("approved", 3), review("changes_requested", null)]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await Promise.all([runWriteback(db.supabase, envOf(ON), cu.fetch, NOW), runWriteback(db.supabase, envOf(ON), cu.fetch, NOW)]);
  assertEquals(cu.writes().map((call) => call.body), [
    { comment_text: "The client approved version 3 in Verdanote.", notify_all: false },
    { comment_text: "The client requested changes. See the review in Verdanote.", notify_all: false },
  ]);
});

Deno.test("a decision on a task with no app row (no list) is held", async () => {
  const db = setup([outbox({ task_id: null, clickup_list_id: null, kind: "decision", field: "decision", payload: { decision: "approved" } })]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].state, "held");
});

// ------------------------------------------------------------------ clashes

Deno.test("ClickUp already has the new value: nothing written, marked sent", async () => {
  const db = setup([outbox({})]);
  const cu = fakeCu({ t1: cuTask("t1", { status: { status: "Client Review" } }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].state, "sent");
  assertEquals(db.table("os_clickup_clashes").length, 0);
});

Deno.test("clash, ClickUp later: ClickUp's value is kept, the app row takes it, both values logged", async () => {
  const row = outbox({ app_changed_at: BEFORE(5) });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1", { status: { status: "internal review" }, date_updated: String(Date.parse(BEFORE(2))) }) });
  const counts = await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 0);
  assertEquals(one(db, row.id).state, "clash");
  assertEquals(counts.clash, 1);
  const c = db.table("os_clickup_clashes")[0];
  assertEquals([c.winner, c.app_value, c.clickup_value, c.field], ["clickup", "client review", "internal review", "status"]);
  assertEquals(c.clickup_changed_at, BEFORE(2));
  assertEquals(db.table("os_tasks").find((t) => t.id === "app-t1")!.status, "internal review");
});

Deno.test("clash, app later: the app value is written and the clash logged", async () => {
  const row = outbox({ kind: "due_date", field: "due_date", payload: { from: "2026-12-01", to: "2026-12-05" }, app_changed_at: BEFORE(2) });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1", { due_date: String(Date.parse("2026-12-03T12:00:00Z")), date_updated: String(Date.parse(BEFORE(5))) }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 1);
  assertEquals(one(db, row.id).state, "sent");
  const c = db.table("os_clickup_clashes")[0];
  assertEquals([c.winner, c.app_value, c.clickup_value], ["app", "2026-12-05", "2026-12-03"]);
});

Deno.test("clash on a people field, ClickUp later: the app role takes ClickUp's person", async () => {
  const row = outbox({ kind: "assignees", field: "strategist", payload: { from: null, to: "u-sam" }, app_changed_at: BEFORE(5) });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1", { date_updated: String(Date.parse(BEFORE(1))) }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 0);
  assertEquals(db.table("os_tasks").find((t) => t.id === "app-t1")!.strategist_id, "u-ava");
  assertEquals(db.table("os_clickup_clashes")[0].clickup_value, "ava@goodo.test");
});

Deno.test("our own earlier write is not counted as a ClickUp change", async () => {
  // Someone set the due date in ClickUp ten minutes ago; then the app changed status and the due
  // date. Writing the status bumps ClickUp's date_updated past the app's due date change. That is
  // our own write, so the app's due date (the later change) still wins.
  const status = outbox({ app_changed_at: BEFORE(6) });
  const due = outbox({ kind: "due_date", field: "due_date", payload: { from: "2026-12-01", to: "2026-12-05" }, app_changed_at: BEFORE(5) });
  const db = setup([status, due]);
  const cu = fakeCu({ t1: cuTask("t1", { due_date: String(Date.parse("2026-12-03T12:00:00Z")), date_updated: String(Date.parse(BEFORE(10))) }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals([one(db, status.id).state, one(db, due.id).state], ["sent", "sent"]);
  assertEquals(cu.writes().length, 2);
  assertEquals(db.table("os_clickup_clashes").map((c) => c.winner), ["app"]);
});

// ------------------------------------------------------------------ failures

Deno.test("a failed write retries on schedule and shows the error, then fails after five attempts", async () => {
  const row = outbox({});
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1") }, { fail: { "PUT /task/t1": { status: 500 } } });
  const expected = [1, 5, 15, 60];
  for (let i = 0; i < 4; i++) {
    one(db, row.id).next_attempt_at = BEFORE(1);
    await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
    const r = one(db, row.id);
    assertEquals([r.state, r.attempts], ["queued", i + 1]);
    assertEquals(r.last_error, "ClickUp API error [500] for PUT /task/t1");
    assertEquals((Date.parse(String(r.next_attempt_at)) - NOW_MS) / 60_000, expected[i]);
  }
  one(db, row.id).next_attempt_at = BEFORE(1);
  const counts = await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals([one(db, row.id).state, one(db, row.id).attempts], ["failed", 5]);
  assertEquals(counts.failed, 1);
});

Deno.test("a row not yet due is left alone", async () => {
  const db = setup([outbox({ next_attempt_at: new Date(NOW_MS + 60_000).toISOString() })]);
  const cu = fakeCu({ t1: cuTask("t1") });
  const counts = await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals([counts.due, cu.calls.length], [0, 0]);
});

Deno.test("429: waits for ClickUp's reset time, no attempt used, and the run stops", async () => {
  const reset = Math.floor((NOW_MS + 90_000) / 1000);
  const first = outbox({});
  const second = outbox({ kind: "due_date", field: "due_date", payload: { from: null, to: "2026-12-05" } });
  const db = setup([first, second]);
  const cu = fakeCu({ t1: cuTask("t1") }, { fail: { "GET /task/t1": { status: 429, headers: { "X-RateLimit-Reset": String(reset) } } } });
  const counts = await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.calls.length, 1);
  const r = one(db, first.id);
  assertEquals([r.state, r.attempts, r.next_attempt_at], ["queued", 0, new Date(reset * 1000).toISOString()]);
  assertEquals(one(db, second.id).attempts, 0);
  assertEquals(counts.rateLimited, true);
});

Deno.test("a task gone from ClickUp fails at once", async () => {
  const db = setup([outbox({})]);
  const cu = fakeCu({});
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(db.table("os_clickup_outbox")[0].state, "failed");
  assertEquals(db.table("os_clickup_outbox")[0].last_error, "the task is not in ClickUp any more");
});

Deno.test("no ClickUp token: counted as a failed attempt, no request", async () => {
  const db = setup([outbox({})]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, (n) => envOf(ON)(n === "CLICKUP_API_TOKEN" ? "missing" : n), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].last_error, "CLICKUP_API_TOKEN is not set");
});

Deno.test("a read-only task is skipped, never written", async () => {
  const db = setup([outbox({})], { tasks: [{ id: "app-t1", clickup_task_id: "t1", clickup_list_id: LIST, read_only: true }] });
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].state, "skipped");
});

// ------------------------------------------------------------------ echo suppression

Deno.test("echo: an event no newer than our last write is ours; a newer one is not", async () => {
  const own = Date.parse(BEFORE(1));
  const db = setup([], { outboxSent: [outbox({ state: "sent", sent_at: BEFORE(1), clickup_updated_at: new Date(own).toISOString() })] });
  assertEquals(await isEchoOfOwnWrite(db.supabase, "t1", String(own), NOW_MS), true);
  assertEquals(await isEchoOfOwnWrite(db.supabase, "t1", String(own + 5000), NOW_MS), false);
  assertEquals(await isEchoOfOwnWrite(db.supabase, "t2", String(own), NOW_MS), false);
  // Long after the write, an old event is not treated as our echo.
  assertEquals(await isEchoOfOwnWrite(db.supabase, "t1", String(own), NOW_MS + 60 * 60_000), false);
});

Deno.test("echo: a field with a change still waiting keeps the app value", async () => {
  const db = setup([outbox({ field: "status" }), outbox({ kind: "assignees", field: "editor", payload: { to: "u-sam" } })], {
    tasks: [{ id: "app-t1", clickup_task_id: "t1", status: "client review", due_date: "2026-12-01", editor_id: "u-sam", strategist_id: null, producer_id: null }],
  });
  const incoming = { clickup_task_id: "t1", status: "editing", due_date: "2026-12-09", editor_id: null, strategist_id: "u-ava" } as never;
  const out = await keepPendingAppValues(db.supabase, incoming) as unknown as Row;
  assertEquals([out.status, out.editor_id, out.due_date, out.strategist_id], ["client review", "u-sam", "2026-12-09", "u-ava"]);
});

Deno.test("echo: a held change does not freeze the field, ClickUp's value is taken", async () => {
  // Nothing ever moves a held row back to queued, so if a held row kept the app value the field
  // would ignore ClickUp forever (write-back is off by default).
  const db = setup([outbox({ field: "status", state: "held" })], {
    tasks: [{ id: "app-t1", clickup_task_id: "t1", status: "client review", due_date: "2026-12-01", editor_id: null, strategist_id: null, producer_id: null }],
  });
  const incoming = { clickup_task_id: "t1", status: "editing", due_date: "2026-12-09" } as never;
  const out = await keepPendingAppValues(db.supabase, incoming) as unknown as Row;
  assertEquals([out.status, out.due_date], ["editing", "2026-12-09"]);
});

Deno.test("echo: the sync never imports a comment the app wrote to ClickUp", async () => {
  const db = setup([], { outboxSent: [outbox({ kind: "comment", field: "comment", state: "sent", clickup_ref: "cu-comment-1" })] });
  const row = (id: string): CommentRow => ({ task_id: "app-t1", clickup_comment_id: id, thread: "internal", author: {}, body: "x", created_at: null, synced_at: NOW });
  const res = await upsertComments(db.supabase, [row("cu-comment-1"), row("cu-comment-2")]);
  assertEquals(res.failed, false);
  assertEquals(db.table("os_task_comments").map((c) => c.clickup_comment_id), ["cu-comment-2"]);
});

// ------------------------------------------------------------------ brief, priority, start date, custom fields

const TYPE_ID = FIELDS.contentType.id;
const typeField = (value: unknown = 0): Row => ({
  id: TYPE_ID,
  name: "Type of Content",
  type: "drop_down",
  value,
  type_config: {
    options: [
      { id: "opt-hook", name: "Hook", orderindex: 0 },
      { id: "opt-ugc", name: "UGC", orderindex: 1 },
      { id: "opt-testimonial", name: "Testimonial", orderindex: 2 },
    ],
  },
});
const withFields = (...extra: Row[]) => cuTask("t1", { custom_fields: [...(cuTask("t1").custom_fields as Row[]), ...extra] });
const cfRow = (id: string, from: string | null, to: string | null, over: Row = {}) =>
  outbox({ kind: "custom_field", field: `cf:${id}`, payload: { from, to }, ...over });

Deno.test("description: PUT markdown_description, marked sent", async () => {
  const row = outbox({ kind: "description", field: "description", payload: { from: "Old brief", to: "New brief" } });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1", { markdown_description: "Old brief", text_content: "Old brief" }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes(), [{ method: "PUT", path: "/task/t1", body: { markdown_description: "New brief" } }]);
  assertEquals(one(db, row.id).state, "sent");
  assertEquals(db.table("os_clickup_clashes").length, 0);
});

Deno.test("description: a task copied before the markdown column existed (plain text only) is not a clash", async () => {
  const row = outbox({ kind: "description", field: "description", payload: { from: "Old brief", to: "New brief" } });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1", { markdown_description: "**Old** brief", text_content: "Old brief" }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 1);
  assertEquals(one(db, row.id).state, "sent");
  assertEquals(db.table("os_clickup_clashes").length, 0);
});

Deno.test("description: clearing the brief writes an empty description", async () => {
  const row = outbox({ kind: "description", field: "description", payload: { from: "Old brief", to: null } });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1", { markdown_description: "Old brief", text_content: "Old brief" }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes()[0].body, { markdown_description: "" });
});

Deno.test("description clash, ClickUp later: ClickUp's text is kept and copied into the app", async () => {
  const row = outbox({ kind: "description", field: "description", payload: { from: "Old brief", to: "My brief" }, app_changed_at: BEFORE(5) });
  const db = setup([row]);
  const cu = fakeCu({
    t1: cuTask("t1", { markdown_description: "Their brief", text_content: "Their brief", date_updated: String(Date.parse(BEFORE(2))) }),
  });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 0);
  assertEquals(one(db, row.id).state, "clash");
  const t = db.table("os_tasks").find((x) => x.id === "app-t1")!;
  assertEquals([t.description_markdown, t.description], ["Their brief", "Their brief"]);
  assertEquals(db.table("os_clickup_clashes")[0].field, "description");
});

Deno.test("priority: PUT ClickUp's number for the name, and null clears it", async () => {
  const set = outbox({ kind: "priority", field: "priority", payload: { from: "normal", to: "urgent" } });
  const db = setup([set]);
  const cu = fakeCu({ t1: cuTask("t1", { priority: { priority: "normal" } }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes()[0].body, { priority: 1 });
  assertEquals(one(db, set.id).state, "sent");

  const clear = outbox({ kind: "priority", field: "priority", payload: { from: "low", to: null } });
  const db2 = setup([clear]);
  const cu2 = fakeCu({ t1: cuTask("t1", { priority: { priority: "low" } }) });
  await runWriteback(db2.supabase, envOf(ON), cu2.fetch, NOW);
  assertEquals(cu2.writes()[0].body, { priority: null });
});

Deno.test("start date: PUT noon UTC with no time, and null clears it", async () => {
  const set = outbox({ kind: "start_date", field: "start_date", payload: { from: null, to: "2026-12-03" } });
  const db = setup([set]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes()[0].body, { start_date: Date.parse("2026-12-03T12:00:00Z"), start_date_time: false });

  const clear = outbox({ kind: "start_date", field: "start_date", payload: { from: "2026-12-03", to: null } });
  const db2 = setup([clear]);
  const cu2 = fakeCu({ t1: cuTask("t1", { start_date: String(Date.parse("2026-12-03T12:00:00Z")) }) });
  await runWriteback(db2.supabase, envOf(ON), cu2.fetch, NOW);
  assertEquals(cu2.writes()[0].body, { start_date: null, start_date_time: false });
});

Deno.test("custom field drop-down: POST the option id found by name", async () => {
  const row = cfRow(TYPE_ID, "Hook", "UGC");
  const db = setup([row]);
  const cu = fakeCu({ t1: withFields(typeField(0)) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes(), [{ method: "POST", path: `/task/t1/field/${TYPE_ID}`, body: { value: "opt-ugc" } }]);
  assertEquals(one(db, row.id).state, "sent");
});

Deno.test("custom field date, number, checkbox and text: each written in ClickUp's form", async () => {
  const fields = [
    { id: FIELDS.briefDue.id, name: "Brief due", type: "date", value: null },
    { id: "cf-num", name: "Budget", type: "number", value: 5 },
    { id: "cf-chk", name: "Rush", type: "checkbox", value: false },
    { id: FIELDS.hook1.id, name: "Goodo Ad Name Hook 1", type: "short_text", value: "Old hook" },
  ];
  const rows = [
    cfRow(FIELDS.briefDue.id, null, "2026-12-12"),
    cfRow("cf-num", "5", "7.5"),
    cfRow("cf-chk", "false", "true"),
    cfRow(FIELDS.hook1.id, "Old hook", "New hook"),
  ];
  const db = setup(rows);
  const cu = fakeCu({ t1: withFields(...fields) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().map((w) => [w.method, w.path.split("/field/")[1], w.body]), [
    ["POST", FIELDS.briefDue.id, { value: Date.parse("2026-12-12T12:00:00Z"), value_options: { time: false } }],
    ["POST", "cf-num", { value: 7.5 }],
    ["POST", "cf-chk", { value: true }],
    ["POST", FIELDS.hook1.id, { value: "New hook" }],
  ]);
  assert(db.table("os_clickup_outbox").every((r) => r.state === "sent"));
});

Deno.test("custom field cleared in the app: DELETE the value in ClickUp", async () => {
  const row = cfRow(FIELDS.hook1.id, "Old hook", null);
  const db = setup([row]);
  const cu = fakeCu({ t1: withFields({ id: FIELDS.hook1.id, name: "Goodo Ad Name Hook 1", type: "short_text", value: "Old hook" }) });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes(), [{ method: "DELETE", path: `/task/t1/field/${FIELDS.hook1.id}`, body: null }]);
  assertEquals(one(db, row.id).state, "sent");
});

Deno.test("custom field: a choice ClickUp does not have, a field the task lacks and a field type the app cannot write all fail at once", async () => {
  const rows = [
    cfRow(TYPE_ID, "Hook", "Podcast"),
    cfRow("cf-gone", "a", "b"),
    cfRow(FIELDS.reviewedBy.id, null, "x@goodo.test"),
  ];
  const db = setup(rows);
  const cu = fakeCu({
    t1: withFields(typeField(0), { id: FIELDS.reviewedBy.id, name: "Reviewed By", type: "users", value: [] }),
  });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 0);
  const out = db.table("os_clickup_outbox");
  assert(out.every((r) => r.state === "failed" && r.attempts === 1));
  assertEquals(out.map((r) => r.last_error), [
    `"Podcast" is not a choice of this field in ClickUp`,
    "the field is not on this task in ClickUp",
    "a users field cannot be written from the app",
  ]);
});

Deno.test("custom field clash, ClickUp later: ClickUp's value is kept in the field entry and the mirrored column", async () => {
  const row = cfRow(TYPE_ID, "Hook", "UGC", { app_changed_at: BEFORE(5) });
  const db = setup([row], {
    tasks: [{
      id: "app-t1",
      clickup_task_id: "t1",
      clickup_list_id: LIST,
      read_only: false,
      content_type: "UGC",
      clickup_fields: [{ id: TYPE_ID, name: "Type of Content", type: "drop_down", display: "UGC" }],
    }],
  });
  const cu = fakeCu({ t1: { ...withFields(typeField(2)), date_updated: String(Date.parse(BEFORE(2))) } });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 0);
  assertEquals(one(db, row.id).state, "clash");
  const t = db.table("os_tasks").find((x) => x.id === "app-t1")!;
  assertEquals(t.content_type, "Testimonial");
  assertEquals((t.clickup_fields as Row[])[0].display, "Testimonial");
  const c = db.table("os_clickup_clashes")[0];
  assertEquals([c.winner, c.app_value, c.clickup_value], ["clickup", "UGC", "Testimonial"]);
});

Deno.test("write-back off: the new kinds are held too and ClickUp is never called", async () => {
  const db = setup([
    outbox({ kind: "description", field: "description", payload: { from: "a", to: "b" } }),
    outbox({ kind: "priority", field: "priority", payload: { from: null, to: "high" } }),
    outbox({ kind: "start_date", field: "start_date", payload: { from: null, to: "2026-12-03" } }),
    cfRow(TYPE_ID, "Hook", "UGC"),
  ]);
  const cu = fakeCu({ t1: withFields(typeField(0)) });
  const counts = await runWriteback(db.supabase, envOf({ CLICKUP_WRITEBACK_LIST_IDS: LIST }), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(counts.held, 4);
  assert(db.table("os_clickup_outbox").every((r) => r.state === "held" && r.last_error === HELD_OFF));
});

Deno.test("echo: description, priority, start date and a custom field with a change waiting keep the app value", async () => {
  const entry = (display: string) => ({ id: FIELDS.hook1.id, name: "Goodo Ad Name Hook 1", type: "short_text", display });
  const db = setup(
    [
      outbox({ kind: "description", field: "description", payload: { to: "My brief" } }),
      outbox({ kind: "priority", field: "priority", payload: { to: "high" } }),
      outbox({ kind: "start_date", field: "start_date", payload: { to: "2026-12-03" } }),
      cfRow(FIELDS.hook1.id, "Old", "My hook"),
    ],
    {
      tasks: [{
        id: "app-t1",
        clickup_task_id: "t1",
        status: "editing",
        description: "My brief",
        description_markdown: "My brief",
        priority: "high",
        start_date: "2026-12-03",
        clickup_fields: [entry("My hook")],
      }],
    },
  );
  const incoming = {
    clickup_task_id: "t1",
    description: "Theirs",
    description_markdown: "Theirs",
    priority: "low",
    start_date: null,
    hooks: ["Their hook", "Second"],
    clickup_fields: [entry("Their hook"), { id: FIELDS.hook2.id, name: "Goodo Ad Name Hook 2", type: "short_text", display: "Second" }, { id: "cf-other", name: "Other", type: "short_text", display: "kept" }],
  } as never;
  const out = await keepPendingAppValues(db.supabase, incoming) as unknown as Row;
  assertEquals([out.description, out.description_markdown, out.priority, out.start_date], ["My brief", "My brief", "high", "2026-12-03"]);
  const fields = out.clickup_fields as Row[];
  assertEquals(fields.map((f) => f.display), ["My hook", "Second", "kept"]);
  assertEquals(out.hooks, ["My hook", "Second"]);
});

// ------------------------------------------------------------------ US-023: the project-views rule

const CLIENT_SPACE = "90146671303";
const PV = { CLICKUP_WRITEBACK_ENABLED: "true", CLICKUP_WRITEBACK_LIST_IDS: "project-views" };
const pvTasks = (): Row[] => [
  { id: "app-t1", clickup_task_id: "t1", clickup_list_id: LIST, clickup_space_id: CLIENT_SPACE, clickup_list_name: "Bearaby Project View", read_only: false, status: "client review" },
  { id: "app-t2", clickup_task_id: "t2", clickup_list_id: OTHER_LIST, clickup_space_id: CLIENT_SPACE, clickup_list_name: "Bearaby Guidelines", read_only: false, status: "editing" },
];

Deno.test("project-views: a status change on a client Project View list is written to ClickUp", async () => {
  const db = setup([outbox({})], { tasks: pvTasks() });
  const cu = fakeCu({ t1: cuTask("t1") });
  const counts = await runWriteback(db.supabase, envOf(PV), cu.fetch, NOW);
  assertEquals(counts.sent, 1);
  assertEquals(cu.calls.filter((c) => c.method === "PUT").map((c) => c.body), [{ status: "client review" }]);
  const state = db.table("os_clickup_writeback_state")[0];
  assertEquals(state.allowed_list_ids, ["project-views"]);
  assertEquals(state.blocked_reason, null);
});

Deno.test("project-views: other lists in the same space (Guidelines, Meeting Calls) stay held", async () => {
  const db = setup([outbox({ task_id: "app-t2", clickup_task_id: "t2", clickup_list_id: OTHER_LIST })], { tasks: pvTasks() });
  const cu = fakeCu({ t2: cuTask("t2", { list: { id: OTHER_LIST } }) });
  await runWriteback(db.supabase, envOf(PV), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].last_error, HELD_LIST);
});

Deno.test("project-views: a Project View-named list outside the Client Operations space stays held", async () => {
  const tasks = pvTasks();
  tasks[0].clickup_space_id = "90149054875";
  const db = setup([outbox({})], { tasks });
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(PV), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].last_error, HELD_LIST);
});

Deno.test("project-views plus a named test list: both are allowed, the state lists both", async () => {
  const tasks = pvTasks();
  tasks[1].clickup_list_name = "OS write-back test";
  tasks[1].clickup_space_id = "90149054875";
  const db = setup([outbox({}), outbox({ task_id: "app-t2", clickup_task_id: "t2", clickup_list_id: OTHER_LIST })], { tasks });
  const cu = fakeCu({ t1: cuTask("t1"), t2: cuTask("t2", { list: { id: OTHER_LIST } }) });
  const counts = await runWriteback(db.supabase, envOf({ ...PV, CLICKUP_WRITEBACK_LIST_IDS: `project-views, ${OTHER_LIST}` }), cu.fetch, NOW);
  assertEquals(counts.sent, 2);
  assertEquals(db.table("os_clickup_writeback_state")[0].allowed_list_ids, ["project-views", OTHER_LIST]);
});

Deno.test("project-views: the staging guard still holds the write", async () => {
  const db = setup([outbox({})], { tasks: pvTasks() });
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf({ ...PV, SUPABASE_URL: STAGING_URL }), cu.fetch, NOW);
  assertEquals(cu.calls.length, 0);
  assertEquals(db.table("os_clickup_outbox")[0].last_error, HELD_GUARD);
});

Deno.test("overlapping workers post a comment exactly once", async () => {
  const row = outbox({ kind: "comment", field: "comment", payload: { body: "Only once" } });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await Promise.all([runWriteback(db.supabase, envOf(ON), cu.fetch, NOW), runWriteback(db.supabase, envOf(ON), cu.fetch, NOW)]);
  assertEquals(cu.writes().length, 1);
  assertEquals(one(db, row.id).clickup_ref, "cu-comment-1");
});

Deno.test("a crashed comment delivery without a receipt needs review before another POST", async () => {
  const row = outbox({ kind: "comment", field: "comment", dispatching: true, payload: { body: "Uncertain" } });
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), cu.fetch, NOW);
  assertEquals(cu.writes().length, 0);
  assertEquals(one(db, row.id).state, "failed");
  assert(String(one(db, row.id).last_error).includes("Check the task"));
});

Deno.test("a later status edit stays queued when the first PUT finishes", async () => {
  const row = outbox({});
  const db = setup([row]);
  const cu = fakeCu({ t1: cuTask("t1") });
  await runWriteback(db.supabase, envOf(ON), (url, init) => {
    if (init?.method === "PUT") {
      Object.assign(one(db, row.id), {
        app_changed_at: NOW, payload: { from: "client review", to: "internal review" }, dispatching: false,
      });
    }
    return cu.fetch(url, init);
  }, NOW);
  assertEquals(one(db, row.id).state, "queued");
  await runWriteback(db.supabase, envOf(ON), cu.fetch, new Date(NOW_MS + 60_000).toISOString());
  assertEquals(cu.writes().map((call) => call.body?.status), ["client review", "internal review"]);
  assertEquals(one(db, row.id).state, "sent");
});

Deno.test("a missing ClickUp comment receipt requires review and never silently marks sent", async () => {
  const row = outbox({ kind: "comment", field: "comment", payload: { body: "Verify" } });
  const db = setup([row]);
  await runWriteback(db.supabase, envOf(ON), () => Promise.resolve(new Response("{}")), NOW);
  assertEquals(one(db, row.id).state, "failed");
  assert(String(one(db, row.id).last_error).includes("no comment ID"));
});

Deno.test("the comment sync retries a failed receipt lookup without importing echoes", async () => {
  const db = fakeDb({ fail: ["os_clickup_outbox:select"] });
  const result = await upsertComments(db.supabase, [{
    task_id: "app-t1", clickup_comment_id: "c1", thread: "internal", author: {}, body: "Once", created_at: null, synced_at: NOW,
  }]);
  assertEquals(result, { written: 0, failed: true });
  assertEquals(db.table("os_task_comments"), []);
});
