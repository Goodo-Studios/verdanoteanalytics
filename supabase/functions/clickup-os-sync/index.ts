import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireServiceRole } from "../_shared/internal-auth.ts";
import { keepPendingAppValues, PENDING_STATES } from "../_shared/os-clickup-writeback.ts";
import { CLICKUP_NO_TOKEN_STATE } from "../_shared/clickup-pipeline.ts";
import { type CuTask, diffTask, type Discrepancy, firstListStatus, type MappedTask, mapTask, OS_SPACE_IDS } from "../_shared/os-task-map.ts";
import {
  type ClickUpReader,
  clickupReader,
  type CommentRow,
  type CuListStatus,
  closeStaleRuns,
  ensureStatuses,
  type FetchLike,
  fetchComments,
  finishRun,
  folderOwner,
  loadClientContext,
  loadExistingTasks,
  resolvePeople,
  startRun,
  storeListStatuses,
  type SupabaseLike,
  upsertComments,
  upsertTasks,
  withPeople,
} from "../_shared/os-clickup-sync.ts";

// ClickUp -> os_tasks, every task of the three Goodo spaces (Goodo OS story OS-007).
//
// Service role only. Body: {"mode": "full" | "nightly"} (default nightly).
//   * Walks Client Operations, Production Team and Social Media Plan: folders and their lists,
//     then lists with no folder. Tasks are read with include_closed, subtasks, not archived, in
//     pages. ClickUp is only read (GET).
//   * Client folders resolve to a client like sync-clickup-tasks does. Ending clients' folders
//     are read-only history. Production and social tasks have no client.
//   * Every walked list's statuses are stored in os_clickup_list_statuses (the statuses an app user
//     may set on that list's tasks). Statuses the app did not know are added to os_task_statuses
//     first (stage from the list's order, see storeListStatuses), then any task status still
//     unknown (stage Other), before tasks are written; tasks are upserted by clickup_task_id.
//   * nightly: before writing, every compared field where the app differs from ClickUp is
//     recorded in os_sync_discrepancies. Comments are read for tasks ClickUp updated since the
//     last good run. full: comments for every asset task. Both capped (MAX_COMMENT_TASKS).
//   * App rows whose ClickUp task is gone are deleted only after a clean walk: every space and
//     list read, every write chunk saved, at least one task seen. Same rule as the board sync.
//   * Every run is recorded in os_sync_runs, and always finished: an error, an unexpected exit or a
//     time budget all write an ending. A run the edge runtime stopped before it could write one is
//     closed as failed by the next run (closeStaleRuns).
//   * Every ClickUp read is retried with a growing wait on 429 (rate limited).
//   * Time budget: the walk stops starting new lists after WALK_SHARE of the budget, and comments
//     stop at the budget. The run is then recorded as partial (ok false, counts.partial true, with
//     counts.nextListId), the rows already read are written, and nothing is deleted. The next run
//     resumes after nextListId (or the body's startAfterListId), so a big workspace is covered over
//     several runs. Only a run that walked every list from the start may delete.

const MAX_PAGES_PER_LIST = 100; // 100 tasks per page
export const MAX_COMMENT_TASKS = 400;
export const DEMO_SEED_ID_PATTERN = "demo-seed-%";

interface CuList {
  id: string;
  name: string;
  statuses?: CuListStatus[];
}
interface CuFolder {
  id: string;
  name: string;
  lists?: CuList[];
}

/** Time budget for one run, in ms. The edge runtime stops a function at its wall limit (150 s on the free plan). */
export const DEFAULT_BUDGET_MS = 110_000;
/** The walk stops starting new lists after this share of the budget; the rest is for writes and comments. */
export const WALK_SHARE = 0.6;
/** A run with no ending that started this long ago was stopped by the runtime. */
export const STALE_RUN_MS = 30 * 60_000;

async function fetchListTasks(reader: ClickUpReader, listId: string): Promise<CuTask[]> {
  const tasks: CuTask[] = [];
  for (let page = 0; page < MAX_PAGES_PER_LIST; page++) {
    const data = await reader.get(
      `/list/${listId}/task?page=${page}&include_closed=true&subtasks=true&archived=false&include_markdown_description=true`,
    );
    const batch = (data.tasks as CuTask[] | undefined) ?? [];
    tasks.push(...batch);
    if (data.last_page === true || batch.length === 0) return tasks;
  }
  // Hitting the page cap means the list was cut short. Returning the partial list would make every
  // task past the cap look deleted, so the caller records the list as failed and skips the delete.
  throw new Error(`List ${listId} has more than ${MAX_PAGES_PER_LIST} pages; read incomplete`);
}

const RATE_LIMIT_RETRIES = 3;
export const rateLimitWait = { ms: 2000 };

/** reader.get, retried with a growing wait when ClickUp answers 429 (rate limited). */
export async function getRateLimited(reader: ClickUpReader, path: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await reader.get(path);
    } catch (err) {
      if (attempt >= RATE_LIMIT_RETRIES || !String(err).includes("[429]")) throw err;
      await new Promise((r) => setTimeout(r, rateLimitWait.ms * (attempt + 1)));
    }
  }
}

/**
 * Folderless lists from /space/{id}/list come without their statuses. Such a list's statuses are
 * read from /list/{id}. If that read fails the list is walked as before, without stored statuses.
 */
async function withStatuses(reader: ClickUpReader, list: CuList): Promise<CuList> {
  if (Array.isArray(list.statuses) && list.statuses.length > 0) return list;
  try {
    const full = await reader.get(`/list/${list.id}`);
    const statuses = full.statuses as CuListStatus[] | undefined;
    return Array.isArray(statuses) && statuses.length > 0 ? { ...list, statuses } : list;
  } catch (err) {
    console.error(`Statuses of list ${list.name} could not be read:`, err);
    return list;
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export interface Deps {
  supabase?: SupabaseLike;
  fetch?: FetchLike;
  now?: () => number;
  /** A clock for the time budget only (default Date.now). */
  clock?: () => number;
  /** Time budget for the run in ms (default CLICKUP_OS_SYNC_BUDGET_MS or DEFAULT_BUDGET_MS). */
  budgetMs?: number;
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // verify_jwt = false: this check is the only gate. Skipped only when a test injects a client.
  if (!deps.supabase) {
    const authFailure = await requireServiceRole(req);
    if (authFailure) return authFailure;
  }
  if (req.method !== "POST") return json({ success: false, error: "POST only" }, 405);

  let mode: "full" | "nightly" = "nightly";
  let startAfterListId: string | null = null;
  try {
    const body = await req.json();
    if (body?.mode === "full" || body?.mode === "nightly") mode = body.mode;
    else if (body?.mode !== undefined) return json({ success: false, error: "mode must be full or nightly" }, 400);
    if (typeof body?.startAfterListId === "string" && body.startAfterListId) startAfterListId = body.startAfterListId;
  } catch {
    // empty body: nightly
  }

  const token = Deno.env.get("CLICKUP_API_TOKEN");
  if (!token) {
    console.error(`${CLICKUP_NO_TOKEN_STATE}: CLICKUP_API_TOKEN is not set. clickup-os-sync did not run.`);
    return json({ success: false, state: CLICKUP_NO_TOKEN_STATE, error: "ClickUp is not connected. No row was changed." }, 503);
  }

  const db: SupabaseLike = deps.supabase ??
    (createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!) as unknown as SupabaseLike);
  const rawReader = clickupReader(token, deps.fetch ?? fetch);
  // Every ClickUp read goes through the 429 retry.
  const reader: ClickUpReader = { get: (path) => getRateLimited(rawReader, path) };
  const nowMs = (deps.now ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();
  const clock = deps.clock ?? Date.now;
  const budgetMs = deps.budgetMs ?? (Number(Deno.env.get("CLICKUP_OS_SYNC_BUDGET_MS")) || DEFAULT_BUDGET_MS);
  const startedClock = clock();
  const elapsed = () => clock() - startedClock;

  // Runs the runtime stopped before they could write an ending are closed first.
  const closedStale = await closeStaleRuns(db, new Date(nowMs - STALE_RUN_MS).toISOString(), nowIso);

  const runId = await startRun(db, mode, nowIso);
  const counts: Record<string, unknown> = { mode };
  if (closedStale > 0) counts.closedStaleRuns = closedStale;
  let recorded = false;
  const record = async (result: Parameters<typeof finishRun>[2]) => {
    recorded = true;
    try {
      await finishRun(db, runId, result);
    } catch (err) {
      console.error("os_sync_runs could not be finished:", err);
    }
  };
  try {
    // When the last good walk started: tasks ClickUp updated after it get their comments read.
    const lastRuns = await db.from("os_sync_runs").select("started_at").in("kind", ["full", "nightly"]).eq("ok", true)
      .order("started_at", { ascending: false }).limit(1);
    if (lastRuns.error) throw new Error(`os_sync_runs read failed: ${lastRuns.error.message}`);
    const lastOkMs = lastRuns.data?.[0]?.started_at ? Date.parse(String(lastRuns.data[0].started_at)) : 0;

    // Resume after the last list a time-limited run reached, unless the caller named a list.
    let resumeAfter = startAfterListId;
    let previousReads = new Set<string>();
    let backlog: string[] = [];
    if (!resumeAfter) {
      // This run's own row is already there (startRun), so look at the two latest and skip it.
      const prev = await db.from("os_sync_runs").select("id, counts").in("kind", ["full", "nightly"]).order("started_at", { ascending: false }).limit(2);
      const prevRow = (prev.data ?? []).find((r) => String(r.id) !== runId);
      const prevCounts = prevRow?.counts as Record<string, unknown> | null | undefined;
      if (prevCounts?.mode === mode && prevCounts.commentBaseline === lastOkMs && Array.isArray(prevCounts.savedReads)) {
        previousReads = new Set(prevCounts.savedReads.filter((key): key is string => typeof key === "string"));
        if (Array.isArray(prevCounts.pendingIds)) backlog = prevCounts.pendingIds.filter((id): id is string => typeof id === "string");
      }
      if (prevCounts?.partial === true && typeof prevCounts.nextListId === "string" && prevCounts.nextListId) resumeAfter = prevCounts.nextListId;
    }
    const resumed = resumeAfter !== null;
    let skippingToResume = resumed;
    let partialWalk = false;
    let nextListId: string | null = null;
    let lastWalkedListId: string | null = null;

    const ctx = await loadClientContext(db);
    const existing = await loadExistingTasks(db);

    const failedSpaces: string[] = [];
    const failedLists: string[] = [];
    const skippedFolders: { name: string; reason: string }[] = [];
    // Lists of skipped folders: their rows are kept, not deleted, until the folder resolves again.
    const skippedListIds: string[] = [];
    const tasks = new Map<string, { task: CuTask; mapped: MappedTask }>();
    const walkedLists: CuList[] = [];
    let lists = 0;

    walk: for (const spaceId of OS_SPACE_IDS) {
      let folders: CuFolder[];
      let loose: CuList[];
      try {
        folders = ((await reader.get(`/space/${spaceId}/folder?archived=false`)).folders as CuFolder[] | undefined) ?? [];
        loose = ((await reader.get(`/space/${spaceId}/list?archived=false`)).lists as CuList[] | undefined) ?? [];
      } catch (err) {
        console.error(`Space ${spaceId} could not be read:`, err);
        failedSpaces.push(spaceId);
        continue;
      }
      const groups: { folder: CuFolder | null; lists: CuList[] }[] = [
        ...folders.map((f) => ({ folder: f, lists: f.lists ?? [] })),
        { folder: null, lists: loose },
      ];
      for (const group of groups) {
        const owner = folderOwner(spaceId, group.folder, ctx);
        if (owner.kind === "skip") {
          skippedFolders.push({ name: group.folder!.name, reason: owner.reason });
          for (const l of group.lists) skippedListIds.push(String(l.id));
          continue;
        }
        for (const groupList of group.lists) {
          if (skippingToResume) {
            if (String(groupList.id) === resumeAfter) skippingToResume = false;
            continue;
          }
          // At least one list per run, so a run always moves the resume point forward.
          if (lastWalkedListId !== null && elapsed() > budgetMs * WALK_SHARE) {
            partialWalk = true;
            nextListId = lastWalkedListId ?? resumeAfter;
            break walk;
          }
          const list = await withStatuses(reader, groupList);
          lists++;
          walkedLists.push(list);
          lastWalkedListId = String(list.id);
          let listTasks: CuTask[];
          try {
            listTasks = await fetchListTasks(reader, list.id);
          } catch (err) {
            console.error(`List ${list.name} could not be read:`, err);
            failedLists.push(list.name);
            continue;
          }
          const listFirst = firstListStatus(list.statuses);
          for (const task of listTasks) {
            const id = String(task.id);
            if (tasks.has(id)) continue; // a task in several lists: its first list wins
            const prev = existing.get(id);
            const mapped = mapTask(task, {
              clientSlug: owner.clientSlug,
              spaceId,
              list: { id: list.id, name: list.name },
              readOnly: owner.readOnly,
              previousStatus: prev ? String(prev.status) : null,
              listFirstStatus: listFirst,
              nowIso,
            });
            tasks.set(id, { task, mapped });
          }
        }
      }
    }

    // A resume point that no longer exists (the list was deleted or moved): nothing was walked, so
    // the next run starts from the beginning.
    const resumeLost = skippingToResume;
    if (resumeLost) partialWalk = true;

    // Nightly: what the app holds that ClickUp does not, recorded before it is overwritten.
    const discrepancies: Discrepancy[] = [];
    if (mode === "nightly") {
      for (const [id, { mapped }] of tasks) {
        const prev = existing.get(id);
        if (prev) discrepancies.push(...diffTask(prev, mapped.row));
      }
    }

    let listStatuses: { lists: number; added: string[] } = { lists: 0, added: [] };
    let listStatusesFailed = false;
    try {
      listStatuses = await storeListStatuses(db, walkedLists, nowIso);
    } catch (err) {
      listStatusesFailed = true;
      console.error("List statuses could not be stored:", err);
    }
    const statusesAdded = await ensureStatuses(db, [...tasks.values()].map((t) => t.mapped.row.status));
    const people = await resolvePeople(
      db,
      [...tasks.values()].flatMap((t) => [t.mapped.people.strategist, t.mapped.people.producer, t.mapped.people.editor]),
    );
    const unmatchedPeople = new Set<string>();
    for (const t of tasks.values()) {
      for (const e of [t.mapped.people.strategist, t.mapped.people.producer, t.mapped.people.editor]) {
        if (e && !people.has(e)) unmatchedPeople.add(e);
      }
    }

    // Same protection as the webhook: a field with an app change still waiting to be sent keeps
    // the app's value, so the sync cannot undo it before the writer sends it. Held rows are never
    // sent, so they do not protect a field (see PENDING_STATES).
    const { data: queuedRows, error: queuedErr } = await db.from("os_clickup_outbox").select("clickup_task_id").in("state", [...PENDING_STATES]);
    if (queuedErr) throw new Error(`os_clickup_outbox read failed: ${queuedErr.message}`);
    const queuedTaskIds = new Set((queuedRows ?? []).map((r: Record<string, unknown>) => String(r.clickup_task_id)));
    const rowsToWrite = [];
    for (const t of tasks.values()) {
      const row = withPeople(t.mapped, people);
      rowsToWrite.push(queuedTaskIds.has(String(row.clickup_task_id)) ? await keepPendingAppValues(db, row) : row);
    }
    const written = await upsertTasks(db, rowsToWrite);

    if (runId && discrepancies.length > 0) {
      for (let i = 0; i < discrepancies.length; i += 500) {
        const chunk = discrepancies.slice(i, i + 500).map((d) => ({ ...d, run_id: runId }));
        const { error } = await db.from("os_sync_discrepancies").insert(chunk);
        if (error) console.error(`os_sync_discrepancies insert failed: ${error.message}`);
      }
    }

    // Comments.
    // Only reuse reads persisted for the exact task revision in this unfinished walk.
    const readKey = (task: CuTask) => JSON.stringify([task.id, task.date_updated]);
    const savedReads = new Set<string>();
    const commentTargets = [...tasks.values()].filter(({ task, mapped }) => {
      if (!(mode === "full" ? mapped.row.is_asset : Number(task.date_updated ?? 0) > lastOkMs)) return false;
      const key = readKey(task);
      if (!previousReads.has(key)) return true;
      savedReads.add(key);
      return false;
    }).map(({ task }) => String(task.id));
    // A list cursor can advance even when comments from earlier lists still need fetching.
    if (resumed) {
      commentTargets.push(...backlog.filter((id) => !tasks.has(id) && existing.has(id)));
    }
    const pendingIds = new Set(commentTargets);
    const capped = Math.max(0, commentTargets.length - MAX_COMMENT_TASKS);
    const commentRows: CommentRow[] = [];
    let commentReadFailures = 0;
    let commentsDeferred = 0;
    const commentWork = commentTargets.slice(0, MAX_COMMENT_TASKS);
    for (let i = 0; i < commentWork.length; i++) {
      if (elapsed() > budgetMs) {
        commentsDeferred = commentWork.length - i;
        break;
      }
      const id = commentWork[i];
      const task = tasks.get(id)?.task;
      const appId = task ? written.ids.get(id) : existing.get(id)?.id;
      if (!appId) continue;
      try {
        commentRows.push(...await fetchComments(reader, id, String(appId), nowIso));
        pendingIds.delete(id);
        if (task) savedReads.add(readKey(task));
      } catch (err) {
        commentReadFailures++;
        console.error(`Comments of task ${id} could not be read:`, err);
      }
    }
    const comments = await upsertComments(db, commentRows);

    // Authoritative delete, only after a clean walk.
    // Never after a partial run: a walk that stopped early, resumed from a list, or left comments
    // unread has not seen every task.
    const pendingComments = pendingIds.size > 0 || comments.failed;
    const partial = partialWalk || pendingComments;
    if (pendingComments && !partialWalk) nextListId = resumeAfter;
    const clean = failedSpaces.length === 0 && failedLists.length === 0 && !written.failed && tasks.size > 0 &&
      !partial && !resumed;
    let deleted = 0;
    if (clean) {
      let del = db.from("os_tasks").delete({ count: "exact" })
        .not("clickup_task_id", "is", null)
        .lt("last_synced_at", nowIso)
        .not("clickup_task_id", "like", DEMO_SEED_ID_PATTERN);
      if (skippedListIds.length > 0) {
        del = del.not("clickup_list_id", "in", `(${skippedListIds.map((id) => `"${id}"`).join(",")})`);
      }
      const { error, count } = await del;
      if (error) console.error(`os_tasks delete failed: ${error.message}`);
      else deleted = count ?? 0;
    } else {
      console.warn("clickup-os-sync: delete skipped, this walk was not clean.");
    }

    Object.assign(counts, {
      lists,
      seen: tasks.size,
      upserted: written.upserted,
      statusesAdded,
      listStatusLists: listStatuses.lists,
      listStatusesAdded: listStatuses.added,
      listStatusesFailed,
      skippedFolders,
      failedSpaces,
      failedLists,
      commentTasks: Math.min(commentTargets.length, MAX_COMMENT_TASKS),
      commentsCapped: capped,
      commentReadFailures,
      partial,
      ...(partial ? {
        partialReason: partialWalk || commentsDeferred ? "time budget" : capped ? "comment limit" : "comment error",
        nextListId, commentsDeferred, resumeLost,
      } : {}),
      resumedAfterListId: resumeAfter,
      comments: comments.written,
      deleted,
      deleteSkipped: !clean,
      unmatchedPeople: unmatchedPeople.size,
      readOnly: [...tasks.values()].filter((t) => t.mapped.row.read_only).length,
      noClient: [...tasks.values()].filter((t) => t.mapped.row.client_slug === null).length,
    });
    const ok = failedSpaces.length === 0 && failedLists.length === 0 && !written.failed && !comments.failed && !listStatusesFailed &&
      !partial;
    const progress = pendingComments
      ? { commentBaseline: lastOkMs, savedReads: comments.failed ? [] : [...savedReads],
        pendingIds: comments.failed ? commentTargets : [...pendingIds] }
      : {};
    await record({ ok, counts: { ...counts, ...progress }, discrepancyCount: discrepancies.length });
    return json({ success: ok, runId, discrepancies: discrepancies.length, ...counts });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("clickup-os-sync error:", msg);
    await record({ ok: false, counts, error: msg });
    return json({ success: false, runId, error: msg }, 500);
  } finally {
    // Whatever happened above, the run row gets an ending.
    if (!recorded) await record({ ok: false, counts, error: "The run ended before it recorded a result." });
  }
}

if (!Deno.env.get("CLICKUP_OS_SYNC_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
