// Tests for clickup-os-sync (OS-007), with an in-memory Supabase and a recorded ClickUp.
//
// Covered:
//   * Walks the three spaces (folders, their lists, folderless lists), paginates, reads with
//     include_closed, subtasks and not archived, and only ever sends GET to ClickUp.
//   * Client folders resolve to a client; ending-client folders are read-only (resolved among
//     inactive clients too); production and social tasks have no client; an unresolved client
//     folder is skipped, never read, and its rows are kept.
//   * Unknown statuses are added with stage Other after the rest, before the tasks.
//   * A list sent without statuses (folderless lists) has them read from /list/{id}, retried on 429.
//   * Stuck keeps the app status (or the list's first status for a new task).
//   * People map by email to login ids; unmatched emails leave the id empty.
//   * full: comments of asset tasks. nightly: discrepancies recorded before the overwrite, and
//     comments only for tasks ClickUp updated since the last good run.
//   * Rows whose ClickUp task is gone are deleted only after a clean walk; demo seed rows, app
//     rows and rows of skipped folders are kept.
//   * Each run is recorded in os_sync_runs. No token: 503 and no ClickUp call. Only the service
//     role gets in.
//
//   deno test -A supabase/functions/clickup-os-sync/index.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.env.set("CLICKUP_OS_SYNC_NO_SERVE", "1");
Deno.env.set("CLICKUP_API_TOKEN", "fake-clickup-token");
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fake-service-role");

import { fakeClickUp, fakeDb } from "../_shared/testing/os-sync-fakes.ts";
import { COMPARED_FIELDS, FIELDS } from "../_shared/os-task-map.ts";
import { EXISTING_COLUMNS } from "../_shared/os-clickup-sync.ts";

const mod = await import("./index.ts");

const CLIENT_SPACE = "90146671303";
const PROD_SPACE = "90147169333";
const SOCIAL_SPACE = "90149054875";
const NOW = Date.parse("2026-11-12T08:00:00Z");
const OLD = "2026-11-01T00:00:00.000Z";
const ms = (iso: string) => String(Date.parse(iso));

const KNOWN_STATUSES = [
  "assigned", "brief creation", "client brief review", "editing", "internal review", "client review", "complete",
].map((status, i) => ({ status, position: (i + 1) * 10, stage: "Editing" }));

function seed() {
  return {
    clients: [
      { slug: "bearaby", name: "Bearaby", active: true },
      { slug: "royo", name: "Royo", active: false },
    ],
    client_ad_accounts: [],
    ad_accounts: [],
    source_mappings: [],
    os_task_statuses: KNOWN_STATUSES,
    os_sync_runs: [{ id: "run-prev", kind: "nightly", ok: true, started_at: "2026-11-11T08:00:00.000Z", finished_at: "2026-11-11T08:05:00.000Z" }] as {
      id: string;
      kind: string;
      ok: boolean | null;
      started_at: string;
      finished_at: string | null;
    }[],
    os_tasks: [
      { id: "app-t2", clickup_task_id: "t2", title: "November Asset 2", status: "internal review", client_slug: "bearaby", clickup_list_id: "l-bpv", last_synced_at: OLD, read_only: false },
      { id: "app-t1", clickup_task_id: "t1", title: "November Asset 1", status: "complete", client_slug: "bearaby", clickup_list_id: "l-bpv", last_synced_at: OLD, read_only: false, raw_status: "editing" },
      { id: "app-gone", clickup_task_id: "gone-1", title: "Deleted in ClickUp", status: "editing", client_slug: "bearaby", clickup_list_id: "l-bpv", last_synced_at: OLD, read_only: false },
      { id: "app-demo", clickup_task_id: "demo-seed-1", title: "Demo", status: "editing", client_slug: "bearaby", clickup_list_id: "l-bpv", last_synced_at: OLD, read_only: false },
      { id: "app-mystery", clickup_task_id: "m1", title: "Mystery task", status: "editing", client_slug: null, clickup_list_id: "l-mpv", last_synced_at: OLD, read_only: false },
      { id: "app-native", clickup_task_id: null, title: "Made in the app", status: "assigned", client_slug: "bearaby", last_synced_at: null, read_only: false },
    ],
  };
}

const user = (id: number, email: string) => ({ id, username: email.split("@")[0], email });

function routes(overrides: Record<string, unknown> = {}) {
  return {
    [`/space/${CLIENT_SPACE}/folder`]: {
      folders: [
        {
          id: "f-bearaby",
          name: "Bearaby",
          lists: [
            { id: "l-bpv", name: "Bearaby Project View", statuses: [{ status: "brief creation", orderindex: 0 }, { status: "stuck", orderindex: 5 }] },
            { id: "l-bcalls", name: "Meeting Calls" },
          ],
        },
        { id: "901411490908", name: "Royo - Ending October", lists: [{ id: "l-rpv", name: "Royo Project View" }] },
        { id: "f-mystery", name: "Mystery Co", lists: [{ id: "l-mpv", name: "Mystery Co Project View" }] },
      ],
    },
    [`/space/${CLIENT_SPACE}/list`]: { lists: [] },
    [`/space/${PROD_SPACE}/folder`]: { folders: [{ id: "f-ugc", name: "UGC Creators", lists: [{ id: "901419234642", name: "Creator Management" }] }] },
    [`/space/${PROD_SPACE}/list`]: { lists: [] },
    [`/space/${SOCIAL_SPACE}/folder`]: { folders: [] },
    [`/space/${SOCIAL_SPACE}/list`]: { lists: [{ id: "901422029399", name: "Social Media Calendar" }, { id: "901422314788", name: "Goodo Media day" }] },
    "/list/l-bpv/task": (path: string) =>
      path.includes("page=0")
        ? {
          last_page: false,
          tasks: [
            {
              id: "t1",
              name: "November Asset 1",
              status: { status: "editing" },
              date_updated: ms("2026-11-11T12:00:00Z"),
              custom_fields: [
                { id: FIELDS.strategist.id, name: "Strategist", value: [user(1, "sam@goodo.test")] },
                { id: FIELDS.editor.id, name: "Editor", value: [user(2, "freelancer@elsewhere.test")] },
              ],
            },
            { id: "t2", name: "November Asset 2", status: { status: "stuck" }, date_updated: ms("2026-11-01T12:00:00Z") },
          ],
        }
        : { last_page: true, tasks: [{ id: "t3", name: "November Asset 3", status: { status: "stuck" }, date_updated: ms("2026-11-01T12:00:00Z") }] },
    "/list/l-bcalls/task": { last_page: true, tasks: [{ id: "t4", name: "Kickoff call", status: { status: "complete" } }] },
    "/list/l-rpv/task": { last_page: true, tasks: [{ id: "t5", name: "September Asset 2", status: { status: "complete" } }] },
    "/list/901419234642/task": { last_page: true, tasks: [{ id: "c1", name: "Creator Jane", status: { status: "Active Creator" } }] },
    "/list/901422029399/task": {
      last_page: true,
      tasks: [
        { id: "s1", name: "Post 1", status: { status: "scheduled" } },
        { id: "s2", name: "Post 1 caption", status: { status: "scheduled" }, parent: "s1" },
      ],
    },
    "/list/901422314788/task": { last_page: true, tasks: [] },
    "/task/t1/comment": { comments: [{ id: "cm1", comment_text: "Looks good", user: user(1, "Sam@goodo.test"), date: ms("2026-11-11T13:00:00Z") }] },
    "/task/t2/comment": { comments: [] },
    "/task/t3/comment": { comments: [] },
    "/task/t5/comment": { comments: [{ id: "cm5", comment_text: "Final", user: user(3, "x@goodo.test"), date: ms("2026-09-01T13:00:00Z") }] },
    ...overrides,
  };
}

async function run(mode: "full" | "nightly", opts: { overrides?: Record<string, unknown>; failing?: Record<string, number>; fail?: string[] } = {}) {
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" }, fail: opts.fail });
  const cu = fakeClickUp(routes(opts.overrides), opts.failing);
  const res = await mod.handler(
    new Request("https://fn.local/clickup-os-sync", { method: "POST", body: JSON.stringify({ mode }) }),
    { supabase: db.supabase, fetch: cu.fetch, now: () => NOW },
  );
  const body = await res.json();
  const tasks = new Map(db.table("os_tasks").map((r) => [String(r.clickup_task_id), r]));
  return { res, body, db, cu, tasks };
}

Deno.test("full: walks the three spaces with GET only and paginates", async () => {
  const { res, body, cu } = await run("full");
  assertEquals(res.status, 200);
  assertEquals(body.success, true);
  assertEquals(cu.calls.filter((c) => c.method !== "GET"), []);
  const urls = cu.calls.map((c) => c.url);
  for (const space of [CLIENT_SPACE, PROD_SPACE, SOCIAL_SPACE]) {
    assert(urls.some((u) => u.includes(`/space/${space}/folder?archived=false`)), `folders of ${space}`);
    assert(urls.some((u) => u.includes(`/space/${space}/list?archived=false`)), `folderless lists of ${space}`);
  }
  const bpv = urls.filter((u) => u.includes("/list/l-bpv/task"));
  assertEquals(bpv.length, 2, "two pages");
  assert(bpv.every((u) => u.includes("include_closed=true") && u.includes("subtasks=true") && u.includes("archived=false")));
  assert(bpv.every((u) => u.includes("include_markdown_description=true")), "the markdown description is requested");
  assertEquals(urls.filter((u) => u.includes("l-mpv")), [], "a skipped folder is never read");
  assertEquals(body.seen, 8);
  assertEquals(body.skippedFolders, [{ name: "Mystery Co", reason: "unmatched" }]);
});

Deno.test("full: clients, internal tasks, read-only history, is_asset, subtasks", async () => {
  const { tasks } = await run("full");
  assertEquals(tasks.get("t1")!.client_slug, "bearaby");
  assertEquals(tasks.get("t1")!.is_asset, true);
  assertEquals(tasks.get("t4")!.client_slug, "bearaby");
  assertEquals(tasks.get("t4")!.is_asset, false, "meeting calls are not assets");
  assertEquals(tasks.get("t5")!.client_slug, "royo", "an ending client resolves even when inactive");
  assertEquals(tasks.get("t5")!.read_only, true);
  assertEquals(tasks.get("t1")!.read_only, false);
  assertEquals(tasks.get("c1")!.client_slug, null);
  assertEquals(tasks.get("s1")!.client_slug, null);
  assertEquals(tasks.get("s2")!.clickup_parent_id, "s1");
  assertEquals(tasks.get("c1")!.clickup_space_id, PROD_SPACE);
});

Deno.test("full: unknown statuses are added as Other after the rest, before the task upsert", async () => {
  const { db, body } = await run("full");
  const added = db.table("os_task_statuses").filter((s) => s.stage === "Other");
  assertEquals(added.map((s) => s.status).sort(), ["active creator", "scheduled"]);
  assert(added.every((s) => Number(s.position) > 70));
  assertEquals(body.statusesAdded, ["active creator", "scheduled"]);
  const order = db.log.map((l) => `${l.table}:${l.op}`);
  assert(order.indexOf("os_task_statuses:upsert") < order.indexOf("os_tasks:upsert"));
});

Deno.test("every walked list's ClickUp statuses are stored, replacing the old ones, before the tasks", async () => {
  const folders = routes()[`/space/${CLIENT_SPACE}/folder`] as { folders: Record<string, unknown>[] };
  const bearaby = {
    ...folders.folders[0],
    lists: [
      {
        id: "l-bpv",
        name: "Bearaby Project View",
        statuses: [
          { status: "Complete", orderindex: 3, color: "#00ff00", type: "closed" },
          { status: "brief creation", orderindex: 0, color: "#aaaaaa", type: "open" },
          { status: "stuck", orderindex: 2, color: "#ff0000", type: "custom" },
          { status: "Filming", orderindex: 1, color: "#123456", type: "custom" },
        ],
      },
      { id: "l-bcalls", name: "Meeting Calls" },
    ],
  };
  const db = fakeDb({
    tables: {
      ...seed(),
      os_clickup_list_statuses: [
        { list_id: "l-bpv", status: "old status", name: "Old Status", order_index: 10 },
        { list_id: "l-mpv", status: "editing", name: "Editing", order_index: 10 },
      ],
    },
    users: { "sam@goodo.test": "u-sam" },
  });
  const cu = fakeClickUp(routes({
    [`/space/${CLIENT_SPACE}/folder`]: { folders: [bearaby, ...folders.folders.slice(1)] },
    [`/space/${SOCIAL_SPACE}/list`]: {
      lists: [
        { id: "901422029399", name: "Social Media Calendar", statuses: [{ status: "Idea", orderindex: 0, type: "open" }, { status: "Posted", orderindex: 1, type: "closed" }] },
        { id: "901422314788", name: "Goodo Media day" },
      ],
    },
  }));
  const res = await mod.handler(
    new Request("https://fn.local/clickup-os-sync", { method: "POST", body: JSON.stringify({ mode: "full" }) }),
    { supabase: db.supabase, fetch: cu.fetch, now: () => NOW },
  );
  const body = await res.json();
  assertEquals(body.success, true);

  const rows = db.table("os_clickup_list_statuses");
  const of = (list: string) =>
    rows.filter((r) => r.list_id === list).sort((a, b) => Number(a.order_index) - Number(b.order_index))
      .map((r) => [r.status, r.name, r.color, r.type]);
  assertEquals(of("l-bpv"), [
    ["brief creation", "brief creation", "#aaaaaa", "open"],
    ["filming", "Filming", "#123456", "custom"],
    ["complete", "Complete", "#00ff00", "closed"],
  ], "ClickUp order and exact names; stuck is a flag, not stored; the old row is gone");
  assertEquals(of("901422029399").map((r) => r[0]), ["idea", "posted"]);
  assertEquals(of("l-mpv").map((r) => r[0]), ["editing"], "a list that was not walked keeps its rows");

  const statuses = new Map(db.table("os_task_statuses").map((s) => [String(s.status), s]));
  assertEquals(statuses.get("filming")!.stage, "Editing", "a new status takes the stage of the earlier known one on its list");
  assertEquals(statuses.get("idea")!.stage, "Other");
  assertEquals(statuses.get("posted")!.stage, "Ready to Launch", "a closed status with no known earlier one");
  assertEquals(statuses.has("stuck"), false);
  assertEquals(body.listStatusesAdded, ["filming", "idea", "posted"]);
  assertEquals(cu.calls.filter((c) => c.method !== "GET"), []);

  const order = db.log.map((l) => `${l.table}:${l.op}`);
  assert(order.indexOf("os_clickup_list_statuses:insert") < order.indexOf("os_tasks:upsert"));
});

Deno.test("a folderless list sent without statuses has them read from /list/{id} and stored", async () => {
  mod.rateLimitWait.ms = 1;
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const cu = fakeClickUp(routes({
    // As ClickUp sends it: /space/{id}/list has no statuses on its lists.
    [`/space/${SOCIAL_SPACE}/list`]: { lists: [{ id: "901423283756", name: "Loose List" }] },
    "/list/901423283756": {
      id: "901423283756",
      name: "Loose List",
      statuses: [
        { status: "idea", orderindex: 0, type: "open" },
        { status: "filming", orderindex: 1, type: "custom" },
        { status: "editing", orderindex: 2, type: "custom" },
        { status: "posted", orderindex: 3, type: "closed" },
      ],
    },
    "/list/901423283756/task": { last_page: true, tasks: [{ id: "s9", name: "Loose post", status: { status: "idea" } }] },
  }));
  // The first /list/{id} read is rate limited; the sync waits and reads it again.
  const realFetch = cu.fetch;
  let limited = false;
  const fetchFn: typeof cu.fetch = (url, init) => {
    if (!limited && url.endsWith("/list/901423283756")) {
      limited = true;
      cu.calls.push({ method: init?.method ?? "GET", url });
      return Promise.resolve(new Response("rate limited", { status: 429 }));
    }
    return realFetch(url, init);
  };
  const res = await mod.handler(
    new Request("https://fn.local/clickup-os-sync", { method: "POST", body: JSON.stringify({ mode: "full" }) }),
    { supabase: db.supabase, fetch: fetchFn, now: () => NOW },
  );
  const body = await res.json();
  assertEquals(body.success, true);
  assertEquals(cu.calls.filter((c) => c.url.endsWith("/list/901423283756")).length, 2, "read again after the 429");
  const rows = db.table("os_clickup_list_statuses").filter((r) => r.list_id === "901423283756")
    .sort((a, b) => Number(a.order_index) - Number(b.order_index)).map((r) => r.status);
  assertEquals(rows, ["idea", "filming", "editing", "posted"]);
  assertEquals(cu.calls.filter((c) => c.method !== "GET"), []);
  // A list that came with its statuses is not read again.
  assertEquals(cu.calls.some((c) => c.url.endsWith("/list/l-bpv")), false);
});

Deno.test("stuck keeps the app status; a new stuck task takes its list's first status", async () => {
  const { tasks } = await run("full");
  const t2 = tasks.get("t2")!;
  assertEquals([t2.status, t2.raw_status, t2.is_stuck, t2.stuck_reason], ["internal review", "stuck", true, "Stuck in ClickUp"]);
  const t3 = tasks.get("t3")!;
  assertEquals([t3.status, t3.is_stuck], ["brief creation", true]);
});

Deno.test("people map by email; unmatched emails leave the id empty", async () => {
  const { tasks, body } = await run("full");
  assertEquals(tasks.get("t1")!.strategist_id, "u-sam");
  assertEquals(tasks.get("t1")!.editor_id, null);
  assertEquals(body.unmatchedPeople, 1);
});

Deno.test("full: comments for asset tasks only", async () => {
  const { db, cu, body } = await run("full");
  const commentUrls = cu.calls.map((c) => c.url).filter((u) => u.includes("/comment"));
  assertEquals(commentUrls.length, 4, "t1, t2, t3, t5");
  const comments = db.table("os_task_comments");
  assertEquals(comments.map((c) => c.clickup_comment_id).sort(), ["cm1", "cm5"]);
  const cm1 = comments.find((c) => c.clickup_comment_id === "cm1")!;
  assertEquals(cm1.task_id, "app-t1");
  assert(comments.every((c) => c.thread === "internal"), "ClickUp comments land in the internal thread");
  assertEquals((cm1.author as Record<string, unknown>).email, "sam@goodo.test");
  assertEquals(body.comments, 2);
});

Deno.test("clean walk deletes gone tasks; keeps demo, app-made and skipped-folder rows", async () => {
  const { tasks, db, body } = await run("full");
  assertEquals(tasks.has("gone-1"), false);
  assertEquals(tasks.has("demo-seed-1"), true);
  assertEquals(tasks.has("m1"), true);
  assert(db.table("os_tasks").some((r) => r.id === "app-native"));
  assertEquals(body.deleted, 1);
  assertEquals(body.deleteSkipped, false);
});

Deno.test("a list that cannot be read stops the delete and marks the run not ok", async () => {
  const { tasks, body, db } = await run("full", { failing: { "/list/l-rpv/task": 500 } });
  assertEquals(body.success, false);
  assertEquals(body.deleteSkipped, true);
  assertEquals(body.failedLists, ["Royo Project View"]);
  assertEquals(tasks.has("gone-1"), true);
  const runRow = db.table("os_sync_runs").find((r) => r.kind === "full")!;
  assertEquals(runRow.ok, false);
});

Deno.test("a list that hits the page cap without last_page counts as failed and blocks the delete", async () => {
  // ClickUp keeps saying there is another page: the read is cut short at the cap, so the tasks past
  // it were never seen and must not be deleted as gone.
  const { tasks, body } = await run("full", {
    overrides: { "/list/l-rpv/task": { last_page: false, tasks: [{ id: "t5", name: "September Asset 2", status: { status: "complete" } }] } },
  });
  assertEquals(body.success, false);
  assertEquals(body.failedLists, ["Royo Project View"]);
  assertEquals(body.deleteSkipped, true);
  assertEquals(tasks.has("gone-1"), true);
});

Deno.test("a failed task upsert stops the delete", async () => {
  const { body, db } = await run("full", { fail: ["os_tasks:upsert"] });
  assertEquals(body.success, false);
  assertEquals(body.deleteSkipped, true);
  assert(db.table("os_tasks").some((r) => r.clickup_task_id === "gone-1"));
});

Deno.test("nightly: discrepancies are recorded before the app row is overwritten", async () => {
  const { db, tasks, body } = await run("nightly");
  const runRow = db.table("os_sync_runs").find((r) => r.kind === "nightly" && r.id !== "run-prev")!;
  const diffs = db.table("os_sync_discrepancies");
  const status = diffs.find((d) => d.clickup_task_id === "t1" && d.field === "status")!;
  assertEquals([status.app_value, status.clickup_value, status.run_id], ["complete", "editing", runRow.id]);
  assertEquals(diffs.filter((d) => d.clickup_task_id === "t2" && d.field === "status"), [], "stuck is not a discrepancy");
  assertEquals(tasks.get("t1")!.status, "editing", "ClickUp wins after the record");
  assertEquals(runRow.discrepancy_count, diffs.length);
  assertEquals(body.discrepancies, diffs.length);
  const order = db.log.map((l) => `${l.table}:${l.op}`);
  assert(order.indexOf("os_sync_discrepancies:insert") > order.indexOf("os_tasks:select"));
});

// The fake database returns whole rows whatever columns are asked for, so the test above cannot
// see a compared field that the sync never loads. A missing one read as empty and was reported as
// a difference on every task with a value (892 briefs a night on production in December 2026).
Deno.test("nightly: the app row is read with every field the comparison uses", () => {
  const loaded = new Set(EXISTING_COLUMNS.split(",").map((c) => c.trim()));
  const missing = COMPARED_FIELDS.filter((f) => !loaded.has(f));
  assertEquals(missing, []);
  assert(loaded.has("id") && loaded.has("clickup_task_id"));
});

Deno.test("nightly: comments only for tasks ClickUp updated since the last good run", async () => {
  const { cu, body } = await run("nightly");
  const commentUrls = cu.calls.map((c) => c.url).filter((u) => u.includes("/comment"));
  assertEquals(commentUrls.length, 1);
  assert(commentUrls[0].includes("/task/t1/comment"));
  assertEquals(body.commentTasks, 1);
});

Deno.test("full mode records no discrepancies", async () => {
  const { db } = await run("full");
  assertEquals(db.table("os_sync_discrepancies").length, 0);
});

Deno.test("the run is recorded with counts", async () => {
  const { db } = await run("full");
  const runRow = db.table("os_sync_runs").find((r) => r.kind === "full")!;
  assertEquals(runRow.ok, true);
  assert(runRow.finished_at);
  assertEquals((runRow.counts as Record<string, unknown>).seen, 8);
});

Deno.test("a bad mode is refused", async () => {
  const db = fakeDb({ tables: seed() });
  const cu = fakeClickUp(routes());
  const res = await mod.handler(
    new Request("https://fn.local/x", { method: "POST", body: JSON.stringify({ mode: "everything" }) }),
    { supabase: db.supabase, fetch: cu.fetch },
  );
  assertEquals(res.status, 400);
  assertEquals(cu.calls.length, 0);
});

Deno.test("no ClickUp token: 503, no ClickUp call, nothing written", async () => {
  Deno.env.delete("CLICKUP_API_TOKEN");
  try {
    const db = fakeDb({ tables: seed() });
    const cu = fakeClickUp(routes());
    const res = await mod.handler(
      new Request("https://fn.local/x", { method: "POST", body: "{}" }),
      { supabase: db.supabase, fetch: cu.fetch },
    );
    assertEquals(res.status, 503);
    assertEquals(cu.calls.length, 0);
    assertEquals(db.log.filter((l) => l.op !== "select"), []);
  } finally {
    Deno.env.set("CLICKUP_API_TOKEN", "fake-clickup-token");
  }
});

Deno.test("a caller without the service-role key is refused", async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = ((input: string | URL | Request) => {
    urls.push(String(input instanceof Request ? input.url : input));
    return Promise.resolve(new Response("{}", { status: 401 }));
  }) as typeof fetch;
  try {
    const res = await mod.handler(
      new Request("https://fn.local/clickup-os-sync", { method: "POST", headers: { Authorization: "Bearer not-a-key" }, body: "{}" }),
    );
    assert(res.status === 401 || res.status === 403, `expected a refusal, got ${res.status}`);
    assertEquals(urls.filter((u) => u.includes("clickup.com")).length, 0);
  } finally {
    globalThis.fetch = original;
  }
});

// ------------------------------------------------------------------ resilience (data audit)

type Fetch = ReturnType<typeof fakeClickUp>["fetch"];

/** A run against a shared db, with its own time stamp, clock and budget. */
async function runOn(
  db: ReturnType<typeof fakeDb>,
  cu: ReturnType<typeof fakeClickUp>,
  o: { mode?: "full" | "nightly"; nowMs?: number; clock?: () => number; budgetMs?: number; fetch?: Fetch; body?: Record<string, unknown> } = {},
) {
  const res = await mod.handler(
    new Request("https://fn.local/clickup-os-sync", { method: "POST", body: JSON.stringify({ mode: o.mode ?? "full", ...o.body }) }),
    { supabase: db.supabase, fetch: o.fetch ?? cu.fetch, now: () => o.nowMs ?? NOW, clock: o.clock, budgetMs: o.budgetMs },
  );
  return { res, body: await res.json(), tasks: new Map(db.table("os_tasks").map((r) => [String(r.clickup_task_id), r])) };
}

/** A fetch that answers 429 `times` times for each path that matches, then answers normally. */
function limitedFetch(cu: ReturnType<typeof fakeClickUp>, match: (url: string) => boolean, times: number): Fetch {
  const seen = new Map<string, number>();
  return (url, init) => {
    if (match(url)) {
      const n = (seen.get(url) ?? 0) + 1;
      seen.set(url, n);
      if (n <= times) {
        cu.calls.push({ method: init?.method ?? "GET", url });
        return Promise.resolve(new Response("rate limited", { status: 429 }));
      }
    }
    return cu.fetch(url, init);
  };
}

Deno.test("a 429 on a list's tasks is retried, so the list is read and the run is clean", async () => {
  mod.rateLimitWait.ms = 1;
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const cu = fakeClickUp(routes());
  const { body, tasks } = await runOn(db, cu, { fetch: limitedFetch(cu, (u) => u.includes("/list/l-bcalls/task"), 2) });
  assertEquals(body.failedLists, []);
  assertEquals(body.success, true);
  assert(tasks.has("t4"), "the rate-limited list's task was written");
  assertEquals(cu.calls.filter((c) => c.url.includes("/list/l-bcalls/task")).length, 3, "two 429s, then the read");
});

Deno.test("a 429 on a comment read is retried", async () => {
  mod.rateLimitWait.ms = 1;
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const cu = fakeClickUp(routes());
  const { body } = await runOn(db, cu, { fetch: limitedFetch(cu, (u) => u.endsWith("/task/t1/comment"), 1) });
  assertEquals(body.commentReadFailures, 0);
  assertEquals(db.table("os_task_comments").some((c) => c.clickup_comment_id === "cm1"), true);
});

Deno.test("a list that stays rate limited fails the run and blocks the delete", async () => {
  mod.rateLimitWait.ms = 1;
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const cu = fakeClickUp(routes());
  const { body, tasks } = await runOn(db, cu, { fetch: limitedFetch(cu, (u) => u.includes("/list/l-bcalls/task"), 99) });
  assertEquals(body.failedLists, ["Meeting Calls"]);
  assertEquals(body.success, false);
  assertEquals(body.deleteSkipped, true);
  assertEquals(tasks.has("gone-1"), true, "nothing is deleted after a failed list");
});

Deno.test("time budget: the walk stops, is recorded as partial, deletes nothing, and the next run resumes", async () => {
  mod.rateLimitWait.ms = 1;
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const cu = fakeClickUp(routes());
  // Every ClickUp call costs 300 ms on the budget clock; the budget is 1000 ms (the walk gets 600).
  let t = 0;
  const slow: Fetch = (url, init) => {
    t += 300;
    return cu.fetch(url, init);
  };
  const first = await runOn(db, cu, { fetch: slow, clock: () => t, budgetMs: 1000 });
  assertEquals(first.body.success, false);
  assertEquals(first.body.partial, true);
  assertEquals(first.body.partialReason, "time budget");
  assertEquals(first.body.nextListId, "l-bpv", "the first list was read; the walk stopped before the second");
  assert(first.tasks.has("t1") && first.tasks.has("t3"), "the rows already read are written");
  assertEquals(first.tasks.has("t4"), false, "the list after the stop was not read");
  assertEquals(first.tasks.has("gone-1"), true, "nothing is deleted after a partial run");
  assertEquals(first.body.deleteSkipped, true);
  const row = db.table("os_sync_runs").find((r) => r.id === first.body.runId)!;
  assert(row.finished_at, "the run row is finished");
  assertEquals(row.ok, false);
  assertEquals((row.counts as Record<string, unknown>).partial, true);

  // The next run (no body cursor) resumes after l-bpv on its own and finishes the walk.
  const second = await runOn(db, cu, { nowMs: NOW + 3_600_000 });
  assertEquals(second.body.resumedAfterListId, "l-bpv");
  assert(db.table("os_task_comments").some((row) => row.clickup_comment_id === "cm1"), "earlier list comments also finish");
  assert(second.tasks.has("t4"), "the list the first run did not reach is read");
  assertEquals(second.body.partial, false);
  assertEquals(second.body.success, true);
  assertEquals(second.body.deleted, 0, "a resumed run did not see every list, so it deletes nothing");
  assertEquals(second.tasks.has("gone-1"), true);

  // The run after that starts from the beginning and, being complete, may delete.
  const third = await runOn(db, cu, { nowMs: NOW + 7_200_000 });
  assertEquals(third.body.resumedAfterListId, null);
  assertEquals(third.body.deleted, 1);
  assertEquals(third.tasks.has("gone-1"), false);
});

Deno.test("time budget: a resume point named in the body is used, and one that no longer exists restarts the walk", async () => {
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const cu = fakeClickUp(routes());
  const named = await runOn(db, cu, { body: { startAfterListId: "l-bcalls" } });
  assertEquals(named.body.resumedAfterListId, "l-bcalls");
  assertEquals(named.tasks.has("t3"), false, "lists up to and including the named one are skipped (t3 is in the first list)");
  assertEquals(named.tasks.has("t5"), true);
  assertEquals(named.body.deleteSkipped, true);

  const db2 = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const lost = await runOn(db2, fakeClickUp(routes()), { body: { startAfterListId: "no-such-list" } });
  assertEquals(lost.body.partial, true);
  assertEquals(lost.body.resumeLost, true);
  assertEquals(lost.body.nextListId, null, "the next run starts from the beginning");
  assertEquals(lost.body.deleteSkipped, true);
});

Deno.test("comment retries skip saved revisions until all four tasks finish", async () => {
  const db = fakeDb({ tables: seed() });
  const cu = fakeClickUp(routes());
  let t = 0;
  const slow: Fetch = (url, init) => {
    if (url.includes("/comment")) t += 10_000;
    return cu.fetch(url, init);
  };
  for (let i = 0; i < 4; i++) {
    const { body } = await runOn(db, cu, { nowMs: NOW + i * 60_000, clock: () => t, budgetMs: 5000, fetch: slow });
    assertEquals(body.success, i === 3);
    assertEquals(body.commentTasks, 4 - i);
  }
  assertEquals(new Set(cu.calls.filter((c) => c.url.includes("/comment")).map((c) => c.url)).size, 4);
});

Deno.test("failed comment reads block deletion and retry without repeating saved reads", async () => {
  const db = fakeDb({ tables: seed() });
  const cu = fakeClickUp(routes());
  const fetch: Fetch = (url, init) => url.includes("/task/t2/comment")
    ? Promise.resolve(new Response("error", { status: 500 }))
    : cu.fetch(url, init);
  const first = await runOn(db, cu, { fetch });
  assertEquals(first.body.success, false);
  assertEquals(first.body.deleted, 0);
  const retry = await runOn(db, cu, { nowMs: NOW + 60_000 });
  assertEquals(retry.body.commentTasks, 1);
  assertEquals(retry.body.success, true);
  assert(cu.calls.at(-1)?.url.includes("/task/t2/comment"));
});

Deno.test("time budget: comments stop at the budget, are recorded as deferred, and nothing is deleted", async () => {
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" } });
  const cu = fakeClickUp(routes());
  let t = 0;
  const slowComments: Fetch = (url, init) => {
    if (url.includes("/comment")) t += 10_000;
    return cu.fetch(url, init);
  };
  const { body, tasks } = await runOn(db, cu, { fetch: slowComments, clock: () => t, budgetMs: 5000 });
  assertEquals(cu.calls.filter((c) => c.url.includes("/comment")).length, 1, "one comment read, then the budget was over");
  assertEquals(body.commentsDeferred, 3);
  assertEquals(body.partial, true);
  assertEquals(body.success, false);
  assertEquals(body.deleteSkipped, true);
  assertEquals(tasks.has("gone-1"), true);
});

Deno.test("a run that throws still gets an ending in os_sync_runs", async () => {
  const db = fakeDb({ tables: seed(), users: { "sam@goodo.test": "u-sam" }, fail: ["os_clickup_outbox:select"] });
  const { res, body } = await runOn(db, fakeClickUp(routes()));
  assertEquals(res.status, 500);
  const row = db.table("os_sync_runs").find((r) => r.id === body.runId)!;
  assert(row.finished_at, "finished");
  assertEquals(row.ok, false);
  assert(String(row.error).includes("os_clickup_outbox"));
});

Deno.test("a run the runtime stopped before it could write an ending is closed by the next run", async () => {
  const tables = seed();
  tables.os_sync_runs.push(
    { id: "run-killed", kind: "nightly", ok: null, started_at: "2026-11-12T06:00:00.000Z", finished_at: null },
    { id: "run-live", kind: "nightly", ok: null, started_at: "2026-11-12T07:50:00.000Z", finished_at: null },
  );
  const db = fakeDb({ tables, users: { "sam@goodo.test": "u-sam" } });
  const { body } = await runOn(db, fakeClickUp(routes()));
  const killed = db.table("os_sync_runs").find((r) => r.id === "run-killed")!;
  assertEquals(killed.ok, false);
  assert(killed.finished_at, "closed");
  assert(String(killed.error).includes("never recorded a result"));
  assertEquals(db.table("os_sync_runs").find((r) => r.id === "run-live")!.finished_at ?? null, null, "a recent run is left alone");
  assertEquals(body.closedStaleRuns, 1);
});
