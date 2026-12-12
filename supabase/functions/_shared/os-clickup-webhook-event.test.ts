// Tests for retrying failed ClickUp webhook events (US-023), with an in-memory Supabase and a
// recorded ClickUp. No test reaches the real ClickUp API.
//
// Covered: which tasks are retried (latest run failed, inside the window, under the failure cap,
// no run in progress, a later good run clears it); newest failure first; the refresh applies
// ClickUp's current status to the app row, records a webhook run marked retry, reads ClickUp only;
// a 429 stops the refresh; the batch limit.
//
//   deno test -A supabase/functions/_shared/os-clickup-webhook-event.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fakeClickUp, fakeDb } from "./testing/os-sync-fakes.ts";
import { clickupReader } from "./os-clickup-sync.ts";
import { refreshFailedWebhookTasks, RETRY_MAX_FAILURES, retryCandidates } from "./os-clickup-webhook-event.ts";

const NOW = "2026-12-12T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const AGO = (min: number) => new Date(NOW_MS - min * 60_000).toISOString();
const CLIENT_SPACE = "90146671303";

const run = (task: string, ok: boolean | null, min: number, event = "taskStatusUpdated") => ({
  kind: "webhook",
  started_at: AGO(min),
  ok,
  counts: { event, task },
});

Deno.test("retryCandidates: only tasks whose latest finished run failed, newest first", () => {
  const out = retryCandidates([
    run("a", false, 5),
    run("b", false, 10),
    run("b", true, 2), // b recovered later
    run("c", false, 3),
    run("c", true, 20), // c failed after an older good run
    run("d", true, 1),
  ], NOW_MS);
  assertEquals(out.map((c) => c.task), ["c", "a"]);
  assertEquals(out[0].event, "taskStatusUpdated");
  assertEquals(out[0].failures, 1);
});

Deno.test("retryCandidates: old failures, capped tasks and tasks with a run in progress are left alone", () => {
  const capped = Array.from({ length: RETRY_MAX_FAILURES }, (_, i) => run("capped", false, i + 1));
  const out = retryCandidates([
    run("old", false, 7 * 60),
    ...capped,
    run("busy", false, 4),
    run("busy", null, 1),
    run("fresh", false, 4, "taskDeleted"),
  ], NOW_MS);
  // A failed delete is retried as a plain refresh of the task.
  assertEquals(out.map((c) => [c.task, c.event]), [["fresh", "taskUpdated"]]);
});

function seed(extraRuns: Record<string, unknown>[]) {
  return {
    clients: [{ slug: "bearaby", name: "Bearaby", active: true }],
    client_ad_accounts: [],
    ad_accounts: [],
    source_mappings: [],
    os_task_statuses: [
      { status: "shooting client", position: 60, stage: "Production" },
      { status: "editing", position: 90, stage: "Editing" },
    ],
    os_tasks: [
      { id: "app-t1", clickup_task_id: "t1", title: "December Asset 1", status: "shooting client", client_slug: "bearaby", read_only: false, last_synced_at: AGO(60) },
      { id: "app-t2", clickup_task_id: "t2", title: "December Asset 2", status: "shooting client", client_slug: "bearaby", read_only: false, last_synced_at: AGO(60) },
    ] as Record<string, unknown>[],
    os_clickup_outbox: [],
    os_sync_runs: extraRuns.map((r, i) => ({ id: `r${i}`, ...r })),
  };
}

const task = (id: string, status: string) => ({
  id,
  name: `December Asset ${id}`,
  status: { status },
  space: { id: CLIENT_SPACE },
  folder: { id: "f-bearaby", name: "Bearaby", hidden: false },
  list: { id: "l-bpv", name: "Bearaby Project View" },
  date_updated: String(NOW_MS - 30_000),
  custom_fields: [],
});

Deno.test("refresh: a task whose event hit the rate limit takes ClickUp's status on the next run", async () => {
  const db = fakeDb({ tables: seed([{ ...run("t1", false, 1) }]) });
  const cu = fakeClickUp({ "/task/t1": task("t1", "editing") });
  const counts = await refreshFailedWebhookTasks(db.supabase, clickupReader("tok", cu.fetch), NOW);
  assertEquals(counts, { candidates: 1, refreshed: 1, failed: 0, rateLimited: false });
  const row = db.table("os_tasks").find((r) => r.clickup_task_id === "t1")!;
  assertEquals(row.status, "editing");
  // ClickUp was only read.
  assert(cu.calls.every((c) => c.method === "GET"));
  // The retry is recorded as a good webhook run, marked retry, so it is not retried again.
  const runs = db.table("os_sync_runs").filter((r) => (r.counts as Record<string, unknown>)?.retry === true);
  assertEquals(runs.length, 1);
  assertEquals(runs[0].ok, true);
  // Applying a ClickUp change never queues a write back to ClickUp.
  assertEquals(db.table("os_clickup_outbox").length, 0);
  const again = retryCandidates(db.table("os_sync_runs"), NOW_MS + 60_000);
  assertEquals(again.length, 0);
});

Deno.test("refresh: a 429 stops the run and the task stays a candidate", async () => {
  const db = fakeDb({ tables: seed([run("t1", false, 1), run("t2", false, 2)]) });
  const cu = fakeClickUp({ "/task/t2": task("t2", "editing") }, { "/task/t1": 429 });
  const counts = await refreshFailedWebhookTasks(db.supabase, clickupReader("tok", cu.fetch), NOW);
  assertEquals(counts.rateLimited, true);
  assertEquals(counts.failed, 1);
  assertEquals(counts.refreshed, 0);
  // t2 was not tried after the rate limit.
  assertEquals(cu.calls.filter((c) => c.url.includes("/task/t2")).length, 0);
  assertEquals(db.table("os_tasks").find((r) => r.clickup_task_id === "t2")!.status, "shooting client");
});

Deno.test("refresh: at most the batch size per run", async () => {
  const db = fakeDb({ tables: seed([run("t1", false, 1), run("t2", false, 2)]) });
  const cu = fakeClickUp({ "/task/t1": task("t1", "editing"), "/task/t2": task("t2", "editing") });
  const counts = await refreshFailedWebhookTasks(db.supabase, clickupReader("tok", cu.fetch), NOW, { batch: 1 });
  assertEquals(counts, { candidates: 2, refreshed: 1, failed: 0, rateLimited: false });
  assertEquals(db.table("os_tasks").find((r) => r.clickup_task_id === "t1")!.status, "editing");
  assertEquals(db.table("os_tasks").find((r) => r.clickup_task_id === "t2")!.status, "shooting client");
});

Deno.test("a successful status read does not clear a failed comment read, even on a task echo", async () => {
  const tables = seed([run("t1", false, 5, "taskCommentPosted"), run("t1", true, 2)]);
  const db = fakeDb({ tables: { ...tables, os_clickup_outbox: [
    { clickup_task_id: "t1", state: "sent", clickup_updated_at: NOW, sent_at: NOW, clickup_ref: "mine" },
  ] } });
  const cu = fakeClickUp({
    "/task/t1": task("t1", "editing"),
    "/task/t1/comment": { comments: [{ id: "mine", comment_text: "Local" }, { id: "other", comment_text: "External" }] },
  });
  const counts = await refreshFailedWebhookTasks(db.supabase, clickupReader("tok", cu.fetch), NOW);
  assertEquals(counts.refreshed, 1);
  assertEquals(db.table("os_task_comments").map((c) => c.body), ["External"]);
  assertEquals(db.table("os_tasks")[0].status, "shooting client");
  assertEquals(retryCandidates(db.table("os_sync_runs"), NOW_MS + 60_000), []);
});
