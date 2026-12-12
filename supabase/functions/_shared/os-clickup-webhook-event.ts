// One ClickUp task event applied to the app (Goodo OS stories OS-007 and US-023).
//
// Used by the clickup-webhook function for each signed event, and by the every-minute
// clickup-writeback run to retry events that failed (refreshFailedWebhookTasks below), so a
// ClickUp change that hit a rate limit still reaches the app within a couple of minutes instead of
// waiting for the nightly copy.
//
// Task events: the task is read from ClickUp (GET), its folder resolved to a client, mapped and
// upserted into os_tasks; comment events also read its comments. taskDeleted removes the app row
// unless it is read-only history. Tasks outside the three Goodo spaces are ignored. Each handled
// event is recorded in os_sync_runs (kind webhook). ClickUp is never written to.
//
// Loop safety (OS-017 write-back): an event no newer than our own last write to the task (ClickUp's
// date_updated) is our echo and is ignored ("echo_ignored"). A field with an app change still
// waiting to be sent keeps the app value, so the writer can compare both sides. These writes use the
// service role, which the outbox triggers never queue, so applying a ClickUp change never starts a
// write-back.

import { type CuTask, firstListStatus, mapTask, OS_SPACE_IDS } from "./os-task-map.ts";
import {
  type ClickUpReader,
  ClickUpNotFound,
  ensureStatuses,
  fetchComments,
  finishRun,
  folderOwner,
  loadClientContext,
  loadExistingTask,
  resolvePeople,
  startRun,
  type SupabaseLike,
  upsertComments,
  upsertTasks,
  withPeople,
} from "./os-clickup-sync.ts";
import { isEchoOfOwnWrite, keepPendingAppValues } from "./os-clickup-writeback.ts";

export const TASK_EVENTS = new Set([
  "taskCreated",
  "taskUpdated",
  "taskStatusUpdated",
  "taskAssigneeUpdated",
  "taskDueDateUpdated",
  "taskMoved",
  "taskCommentPosted",
  "taskCommentUpdated",
]);
export const COMMENT_EVENTS = new Set(["taskCommentPosted", "taskCommentUpdated"]);
export const DELETE_EVENT = "taskDeleted";
export const WEBHOOK_EVENTS = [...TASK_EVENTS, DELETE_EVENT];

export interface WebhookEvent {
  event?: string;
  task_id?: string;
  webhook_id?: string;
}

export interface ProcessResult {
  outcome: "upserted" | "deleted" | "kept_read_only" | "ignored" | "echo_ignored" | "skipped_folder" | "not_found" | "failed";
  detail?: Record<string, unknown>;
  /** The failure message, when outcome is failed. */
  error?: string;
}

/** Handles one verified event. Never throws; failures are recorded on the run row. */
export async function processEvent(
  db: SupabaseLike,
  reader: ClickUpReader,
  evt: WebhookEvent,
  nowIso: string,
  /**
   * retry: this is the every-minute retry of a failed event (US-023), recorded on the run.
   * rateLimitWaits: waits the reader made for ClickUp's rate limit, filled while the event runs.
   */
  opts: { retry?: boolean; rateLimitWaits?: number[] } = {},
): Promise<ProcessResult> {
  const rateLimitWaits = opts.rateLimitWaits ?? [];
  const event = evt.event ?? "";
  const taskId = evt.task_id ? String(evt.task_id) : "";
  if (!taskId || (!TASK_EVENTS.has(event) && event !== DELETE_EVENT)) return { outcome: "ignored" };

  const runId = await startRun(db, "webhook", nowIso);
  const counts: Record<string, unknown> = { event, task: taskId };
  if (opts.retry) counts.retry = true;
  const done = async (result: ProcessResult, ok = true, error: string | null = null) => {
    if (rateLimitWaits.length > 0) {
      counts.rate_limit_waits = rateLimitWaits.length;
      counts.rate_limit_wait_ms = rateLimitWaits.reduce((a, b) => a + b, 0);
    }
    await finishRun(db, runId, { ok, counts: { ...counts, outcome: result.outcome, ...(result.detail ?? {}) }, error });
    return result;
  };

  const syncComments = async (appId: string) => {
    const rows = await fetchComments(reader, taskId, appId, nowIso);
    const res = await upsertComments(db, rows);
    if (res.failed) throw new Error("os_task_comments upsert failed");
    return res.written;
  };

  try {
    if (event === DELETE_EVENT) {
      const { data, error } = await db.from("os_tasks").delete({ count: "exact" }).eq("clickup_task_id", taskId)
        .eq("read_only", false).select("id");
      if (error) throw new Error(`os_tasks delete failed: ${error.message}`);
      if ((data ?? []).length > 0) return await done({ outcome: "deleted" });
      const kept = await loadExistingTask(db, taskId);
      return await done({ outcome: kept ? "kept_read_only" : "ignored" });
    }

    let task: CuTask;
    try {
      task = (await reader.get(`/task/${encodeURIComponent(taskId)}?include_markdown_description=true`)) as unknown as CuTask;
    } catch (err) {
      if (err instanceof ClickUpNotFound) return await done({ outcome: "not_found" });
      throw err;
    }
    const spaceId = String(task.space?.id ?? "");
    if (!OS_SPACE_IDS.includes(spaceId)) return await done({ outcome: "ignored", detail: { reason: "outside_spaces" } });
    const listId = String(task.list?.id ?? "");
    if (!listId) throw new Error("task has no list");
    if (await isEchoOfOwnWrite(db, taskId, task.date_updated, Date.parse(nowIso))) {
      // A task echo may still have new comments. Deduplicate those by ID.
      if (!COMMENT_EVENTS.has(event)) return await done({ outcome: "echo_ignored" });
      const existing = await loadExistingTask(db, taskId);
      if (existing?.id) {
        const comments = await syncComments(String(existing.id));
        return await done({ outcome: "echo_ignored", detail: { comments } });
      }
    }

    const folder = task.folder && task.folder.id && !task.folder.hidden
      ? { id: String(task.folder.id), name: String(task.folder.name ?? "") }
      : null;
    const ctx = await loadClientContext(db);
    const owner = folderOwner(spaceId, folder, ctx);
    if (owner.kind === "skip") {
      return await done({ outcome: "skipped_folder", detail: { folder: folder?.name, reason: owner.reason } });
    }

    const prev = await loadExistingTask(db, taskId);
    let listFirst: string | null = null;
    if (!prev && (task.status?.status ?? "").trim().toLowerCase() === "stuck") {
      const list = await reader.get(`/list/${encodeURIComponent(listId)}`);
      listFirst = firstListStatus(list.statuses as { status?: string; orderindex?: number }[] | undefined);
    }
    const mapped = mapTask(task, {
      clientSlug: owner.clientSlug,
      spaceId,
      list: { id: listId, name: String(task.list?.name ?? "") },
      readOnly: owner.readOnly,
      previousStatus: prev ? String(prev.status) : null,
      listFirstStatus: listFirst,
      nowIso,
    });

    await ensureStatuses(db, [mapped.row.status]);
    const people = await resolvePeople(db, [mapped.people.strategist, mapped.people.producer, mapped.people.editor]);
    const row = prev ? await keepPendingAppValues(db, withPeople(mapped, people)) : withPeople(mapped, people);
    const written = await upsertTasks(db, [row]);
    if (written.failed) throw new Error("os_tasks upsert failed");

    const appId = written.ids.get(taskId);
    const comments = COMMENT_EVENTS.has(event) && appId ? await syncComments(appId) : 0;
    return await done({ outcome: "upserted", detail: { comments, stuck: mapped.row.is_stuck, read_only: mapped.row.read_only } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error(`clickup-webhook ${event} ${taskId}:`, msg);
    return await done({ outcome: "failed", error: msg }, false, msg);
  }
}


// ------------------------------------------------------------------ retrying failed events (US-023)

/** How far back a failed event is still retried. Older ones wait for the nightly copy. */
export const RETRY_WINDOW_MS = 6 * 60 * 60_000;
/** A task whose event failed this many times in a row since its last good run is left to the nightly copy. */
export const RETRY_MAX_FAILURES = 6;
/** Tasks refreshed per run, so the retry never uses much of ClickUp's per-minute allowance. */
export const RETRY_BATCH = 10;
/** How many recent webhook runs are read to find the failed ones. */
export const RETRY_SCAN = 1000;

export interface RetryCandidate {
  task: string;
  event: string;
  failures: number;
  lastFailedAt: string;
}

/**
 * Tasks whose latest webhook run failed (a ClickUp read that hit the rate limit, say) and has not
 * been followed by a good run: the app may still show the old value. Newest failure first. A run
 * still in progress (ok null) counts as neither, and a task with one in progress waits.
 */
export function retryCandidates(
  runs: { started_at?: unknown; ok?: unknown; counts?: unknown }[],
  nowMs: number,
  opts: { windowMs?: number; maxFailures?: number } = {},
): RetryCandidate[] {
  const windowMs = opts.windowMs ?? RETRY_WINDOW_MS;
  const maxFailures = opts.maxFailures ?? RETRY_MAX_FAILURES;
  const byTask = new Map<string, { at: number; iso: string; ok: boolean | null; event: string }[]>();
  for (const r of runs) {
    const counts = (r.counts ?? {}) as Record<string, unknown>;
    const task = typeof counts.task === "string" ? counts.task : "";
    const event = typeof counts.event === "string" ? counts.event : "";
    const iso = typeof r.started_at === "string" ? r.started_at : "";
    const at = Date.parse(iso);
    if (!task || !Number.isFinite(at)) continue;
    const list = byTask.get(task) ?? [];
    list.push({ at, iso, ok: r.ok === true ? true : r.ok === false ? false : null, event });
    byTask.set(task, list);
  }
  const out: RetryCandidate[] = [];
  for (const [task, list] of byTask) {
    const done = list.filter((x) => x.ok !== null).sort((a, b) => b.at - a.at);
    // Task-only successes never read comments. A later comment read or a
    // successful deletion is required to clear a missed comment.
    const comments = done.filter((x) => COMMENT_EVENTS.has(x.event) || x.event === DELETE_EVENT);
    const needsComments = comments[0]?.ok === false && COMMENT_EVENTS.has(comments[0].event)
      && nowMs - comments[0].at <= windowMs;
    const attempts = needsComments ? comments : done;
    const latest = attempts[0];
    if (!latest || latest.ok !== false) continue;
    if (nowMs - latest.at > windowMs) continue;
    if (list.some((x) => x.ok === null && x.at >= latest.at)) continue;
    let failures = 0;
    for (const x of attempts) {
      if (x.ok) break;
      failures++;
    }
    if (failures >= maxFailures) continue;
    const event = TASK_EVENTS.has(latest.event) ? latest.event : "taskUpdated";
    out.push({ task, event, failures, lastFailedAt: latest.iso });
  }
  return out.sort((a, b) => Date.parse(b.lastFailedAt) - Date.parse(a.lastFailedAt));
}

export interface RetryCounts {
  candidates: number;
  refreshed: number;
  failed: number;
  rateLimited: boolean;
}

/**
 * Re-applies the ClickUp tasks whose last webhook event failed (see retryCandidates), up to
 * RETRY_BATCH per call. Reads ClickUp only. Stops at the first rate limit; the rest are tried on
 * the next run.
 */
export async function refreshFailedWebhookTasks(
  db: SupabaseLike,
  reader: ClickUpReader,
  nowIso: string,
  opts: { batch?: number } = {},
): Promise<RetryCounts> {
  const counts: RetryCounts = { candidates: 0, refreshed: 0, failed: 0, rateLimited: false };
  const { data, error } = await db.from("os_sync_runs").select("started_at, ok, counts").eq("kind", "webhook")
    .order("started_at", { ascending: false }).limit(RETRY_SCAN);
  if (error) throw new Error(`os_sync_runs read failed: ${error.message}`);
  const todo = retryCandidates(data ?? [], Date.parse(nowIso));
  counts.candidates = todo.length;
  for (const c of todo.slice(0, opts.batch ?? RETRY_BATCH)) {
    const res = await processEvent(db, reader, { event: c.event, task_id: c.task }, nowIso, { retry: true });
    if (res.outcome === "failed") {
      counts.failed++;
      if ((res.error ?? "").includes("[429]")) {
        counts.rateLimited = true;
        break;
      }
    } else {
      counts.refreshed++;
    }
  }
  return counts;
}
