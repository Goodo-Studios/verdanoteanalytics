// Goodo OS story OS-017: write app changes back to ClickUp.
//
// The database queues changes in os_clickup_outbox (migration 20261130080001). runWriteback sends
// the due rows, used by the clickup-writeback function every minute in production.
//
// OFF BY DEFAULT. A row is written only when all of these hold; otherwise it is marked held and
// ClickUp is not called at all:
//   * CLICKUP_WRITEBACK_ENABLED is "true";
//   * the task's ClickUp list is allowed by CLICKUP_WRITEBACK_LIST_IDS (comma separated, empty by
//     default): a numeric list id, or the word project-views, which allows every "{Client} Project
//     View" list of the Client Operations space (the production lists where assets live, the same
//     rule as os_tasks.is_asset), so a new client's list is covered without changing the secret;
//   * clickup-write-guard.ts allows the list (on staging that also needs CLICKUP_WRITE_ALLOWED_LIST_IDS).
//
// What is written:
//   status      PUT /task/{id} {status}. The app status is the lower-cased ClickUp status name; the
//               exact ClickUp name comes from os_clickup_list_statuses for the task's list.
//   due_date    PUT /task/{id} {due_date, due_date_time: false}, noon UTC of the app date, or null.
//   assignees   the Strategist, Producer or Editor people field: POST /task/{id}/field/{field}
//               {value: {add, rem}}. Logins are matched to ClickUp members by email (GET /team).
//   comment     POST /task/{id}/comment, with the author and thread named in the text. ClickUp has
//               one comment stream, which only staff see, so client-thread comments are labelled
//               as such.
//   description PUT /task/{id} {markdown_description}: the brief text staff edit in the task modal.
//   priority    PUT /task/{id} {priority: 1..4 or null}.
//   start_date  PUT /task/{id} {start_date, start_date_time: false}, noon UTC, or null.
//   custom_field  any editable ClickUp custom field (text, url, email, phone, number, currency, date,
//               drop-down, checkbox): POST /task/{id}/field/{field id} {value}, or DELETE of the
//               value when the person cleared it. The field id is in the row's field ("cf:<id>").
//   decision    a comment saying who approved or asked for changes, with the note. The ClickUp
//               status is not moved: staff move it in the app, which queues its own status row.
//
// Clashes (status, due date and people fields only; comments and decisions only add):
//   The ClickUp value already equals the app's new value: nothing to write, marked sent.
//   ClickUp's value differs from the value the app changed from, so both places changed it:
//     ClickUp's date_updated is later than the app change (and is not our own earlier write):
//       ClickUp wins. Nothing is written, the app row takes ClickUp's value, state clash.
//     Otherwise the app change is later: it is written, state sent.
//   Both cases are logged in os_clickup_clashes with both values and times.
//
// Retries: a failed write waits 1, 5, 15 and 60 minutes, then the row is failed. A 429 waits for
// ClickUp's reset time (or a minute), does not count as an attempt, and stops the run.
//
// Echo: after each write the row keeps ClickUp's date_updated (clickup_updated_at) and, for
// comments, the ClickUp comment id (clickup_ref). The webhook ignores a task event no newer than
// our last write, and the sync never imports our own comments.

import { type ClickUpWritePolicy, clickUpWritePolicy, type Env, mayWriteToList } from "./clickup-write-guard.ts";
import {
  CLICKUP_TEAM_ID,
  columnsFromEntries,
  type CuField,
  type CuTask,
  type FieldEntry,
  fieldDisplay,
  fieldEntry,
  FIELD_COLUMNS,
  FIELDS,
  findField,
  isAssetList,
  isEditableFieldType,
  msToDate,
  msToIso,
  normaliseStatus,
  PRIORITY_IDS,
  priorityName,
  usersField,
} from "./os-task-map.ts";
import { CLICKUP_API, type FetchLike, type OsTaskWrite, resolvePeople, type SupabaseLike } from "./os-clickup-sync.ts";

export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
export const BATCH_SIZE = 50;
export const ECHO_WINDOW_MS = 10 * 60_000;
export const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

export const HELD_OFF = "held: write-back is off (CLICKUP_WRITEBACK_ENABLED is not true)";
export const HELD_LIST = "held: this ClickUp list is not in CLICKUP_WRITEBACK_LIST_IDS";
/** The CLICKUP_WRITEBACK_LIST_IDS word that allows every client Project View list. */
export const PROJECT_VIEWS = "project-views";
export const HELD_GUARD = "held: ClickUp writes are blocked in this environment for this list";

export type Kind = "status" | "assignees" | "due_date" | "description" | "priority" | "start_date" | "custom_field" | "comment" | "decision";
export type Role = "strategist" | "producer" | "editor";

export interface OutboxRow {
  id: number;
  task_id: string | null;
  clickup_task_id: string;
  clickup_list_id: string | null;
  kind: Kind;
  field: string;
  payload: Record<string, unknown>;
  app_changed_at: string;
  changed_by?: string | null;
  state: string;
  attempts: number;
  clickup_ref?: string | null;
  next_attempt_at: string;
  dispatching?: boolean;
}

// ------------------------------------------------------------------ config

export interface WritebackConfig {
  enabled: boolean;
  listIds: ReadonlySet<string>;
  /** CLICKUP_WRITEBACK_LIST_IDS has the word project-views: every client Project View list is allowed. */
  projectViews: boolean;
  guard: ClickUpWritePolicy;
  token: string | null;
}

export function writebackConfig(env: Env): WritebackConfig {
  const enabled = (env("CLICKUP_WRITEBACK_ENABLED") ?? "").trim().toLowerCase() === "true";
  const entries = (env("CLICKUP_WRITEBACK_LIST_IDS") ?? "").split(",").map((s) => s.trim().toLowerCase());
  const listIds = new Set(entries.filter((s) => /^\d+$/.test(s)));
  const projectViews = entries.includes(PROJECT_VIEWS);
  return { enabled, listIds, projectViews, guard: clickUpWritePolicy(env), token: env("CLICKUP_API_TOKEN") || null };
}

/** Where a task sits in ClickUp, from its os_tasks row: needed for the project-views rule. */
export interface ListPlace {
  spaceId?: string | null;
  listName?: string | null;
}

/** Why a row for this list must not be written, or null when it may be. */
export function holdReason(cfg: WritebackConfig, listId: string | null | undefined, place: ListPlace = {}): string | null {
  if (!cfg.enabled) return HELD_OFF;
  const named = !!listId && cfg.listIds.has(String(listId));
  const projectView = !!listId && cfg.projectViews && isAssetList(String(place.spaceId ?? ""), String(place.listName ?? ""));
  if (!named && !projectView) return HELD_LIST;
  if (!mayWriteToList(cfg.guard, listId)) return HELD_GUARD;
  return null;
}

// ------------------------------------------------------------------ retries and clashes

/** After a failed attempt (attempts counts it): wait and retry, or give up. */
export function afterFailure(attempts: number, nowMs: number): { state: "queued"; nextAttemptAt: string } | { state: "failed" } {
  if (attempts >= MAX_ATTEMPTS) return { state: "failed" };
  const wait = RETRY_DELAYS_MS[Math.max(0, attempts - 1)];
  return { state: "queued", nextAttemptAt: new Date(nowMs + wait).toISOString() };
}

export type ConflictDecision =
  | { action: "noop" }
  | { action: "write"; clash: boolean }
  | { action: "clash" };

/**
 * Field kinds only. `from`/`to` are the app's old and new values, `current` is ClickUp's value now.
 * Times are ms; lastOwnWriteMs is ClickUp's date_updated after our latest write to this task.
 */
export function decideConflict(input: {
  from: string | null;
  to: string | null;
  current: string | null;
  appChangedMs: number;
  clickupChangedMs: number | null;
  lastOwnWriteMs: number | null;
}): ConflictDecision {
  const { from, to, current, appChangedMs, clickupChangedMs, lastOwnWriteMs } = input;
  if (current === to) return { action: "noop" };
  if (current === from) return { action: "write", clash: false };
  const clickupLater = clickupChangedMs !== null && clickupChangedMs > appChangedMs &&
    (lastOwnWriteMs === null || clickupChangedMs > lastOwnWriteMs);
  return clickupLater ? { action: "clash" } : { action: "write", clash: true };
}

// ------------------------------------------------------------------ ClickUp client (writes)

export class ClickUpRateLimited extends Error {
  constructor(public retryAtMs: number) {
    super("ClickUp rate limit (429)");
  }
}
export class ClickUpHttpError extends Error {
  constructor(public status: number, where: string) {
    super(`ClickUp API error [${status}] for ${where}`);
  }
}

export interface ClickUpClient {
  request(method: "GET" | "PUT" | "POST" | "DELETE", path: string, body?: unknown): Promise<Record<string, unknown>>;
}

export function clickupClient(token: string, fetchFn: FetchLike, nowMs: () => number = Date.now): ClickUpClient {
  return {
    async request(method, path, body) {
      const where = `${method} ${path.split("?")[0]}`;
      let res: Response;
      try {
        res = await fetchFn(`${CLICKUP_API}${path}`, {
          method,
          headers: { Authorization: token, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "error",
        });
      } catch {
        throw new Error(`ClickUp transport failure for ${where}`);
      }
      if (res.status === 429) {
        await res.body?.cancel();
        const reset = Number(res.headers.get("x-ratelimit-reset"));
        const after = Number(res.headers.get("retry-after"));
        const at = Number.isFinite(reset) && reset > 0
          ? reset * 1000
          : Number.isFinite(after) && after > 0
          ? nowMs() + after * 1000
          : nowMs() + DEFAULT_RATE_LIMIT_WAIT_MS;
        throw new ClickUpRateLimited(at);
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new ClickUpHttpError(res.status, where);
      }
      try {
        const text = await res.text();
        return text ? JSON.parse(text) : {};
      } catch {
        throw new Error(`ClickUp response could not be read for ${where}`);
      }
    },
  };
}

// ------------------------------------------------------------------ texts

export function commentText(row: OutboxRow): string {
  const p = row.payload ?? {};
  const author = String(p.author ?? "Someone");
  if (row.kind === "decision") {
    if (p.review === true) {
      if (p.decision === "changes_requested") return "The client requested changes. See the review in Verdanote.";
      return p.version == null ? "The client approved this task in Verdanote."
        : `The client approved version ${p.version} in Verdanote.`;
    }
    if (p.decision === "approved") return `Client decision in Goodo OS: approved by ${author}.`;
    return `Client decision in Goodo OS: changes requested by ${author}.\nNote: ${String(p.note ?? "")}`;
  }
  const where = p.thread === "client" ? "client thread, the client sees this in Goodo OS" : "internal thread";
  return `${author} commented in Goodo OS (${where}):\n${String(p.body ?? "")}`;
}

/** Noon UTC of a YYYY-MM-DD date, so the date reads back the same in every US time zone. */
export function dateToMs(date: string | null): number | null {
  if (!date) return null;
  const ms = Date.parse(`${date}T12:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

// ------------------------------------------------------------------ helpers

const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : null;
};

// A later edit reuses the same row. Claim just this revision and due time.
async function update(db: SupabaseLike, row: OutboxRow, values: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await db.from("os_clickup_outbox").update({ dispatching: false, ...values })
    .eq("id", row.id).eq("state", "queued").eq("app_changed_at", row.app_changed_at)
    .eq("next_attempt_at", row.next_attempt_at).select("id");
  if (error) throw new Error(`os_clickup_outbox update failed: ${error.message}`);
  return !!data?.length;
}

/** ClickUp's date_updated after our latest sent write to this task, in ms. */
export async function lastOwnWrite(db: SupabaseLike, clickupTaskId: string): Promise<number | null> {
  const { data, error } = await db.from("os_clickup_outbox").select("clickup_updated_at, sent_at")
    .eq("clickup_task_id", clickupTaskId).eq("state", "sent");
  if (error) throw new Error(`os_clickup_outbox read failed: ${error.message}`);
  let max: number | null = null;
  for (const r of data ?? []) {
    const t = ms(str(r.clickup_updated_at));
    if (t !== null && (max === null || t > max)) max = t;
  }
  return max;
}

/**
 * True when a ClickUp event for this task is the echo of our own write: a row was sent in the
 * last ECHO_WINDOW_MS and ClickUp has not changed the task since (date_updated not newer).
 */
export async function isEchoOfOwnWrite(
  db: SupabaseLike,
  clickupTaskId: string,
  clickupUpdated: unknown,
  nowMs: number,
): Promise<boolean> {
  const updated = ms(msToIso(clickupUpdated));
  if (updated === null) return false;
  const { data, error } = await db.from("os_clickup_outbox").select("clickup_updated_at, sent_at")
    .eq("clickup_task_id", clickupTaskId).eq("state", "sent");
  if (error) {
    console.error(`os_clickup_outbox read failed: ${error.message}`);
    return false;
  }
  return (data ?? []).some((r) => {
    const own = ms(str(r.clickup_updated_at));
    const sent = ms(str(r.sent_at));
    return own !== null && sent !== null && nowMs - sent <= ECHO_WINDOW_MS && updated <= own;
  });
}

/**
 * Outbox states that still count as a change waiting to be sent. Only queued: the writer never
 * picks a held row up again (nothing moves held back to queued), so if held counted, one app edit
 * made while write-back is off, or on a list that is not allowed, would freeze that field against
 * ClickUp forever.
 */
export const PENDING_STATES = ["queued"] as const;

/**
 * The webhook and the nightly sync keep the app's value for a field that still has a change waiting
 * to be sent (queued), so a ClickUp event cannot undo it first. The writer then compares both
 * sides and logs any clash. A held row is not waiting for anything, so ClickUp's value wins.
 */
export async function keepPendingAppValues(db: SupabaseLike, row: OsTaskWrite): Promise<OsTaskWrite> {
  const { data: pending, error } = await db.from("os_clickup_outbox").select("field")
    .eq("clickup_task_id", row.clickup_task_id).in("state", [...PENDING_STATES]);
  if (error) throw new Error(`Could not verify pending ClickUp edits: ${error.message}`);
  if (!pending?.length) return row;
  const fields = new Set(pending.map((p) => String(p.field)));
  const { data: app, error: readError } = await db.from("os_tasks").select(
    "status, due_date, strategist_id, producer_id, editor_id, description, description_markdown, priority, start_date, clickup_fields",
  ).eq("clickup_task_id", row.clickup_task_id).limit(1);
  if (readError) throw new Error(`Could not read pending task values: ${readError.message}`);
  const cur = app?.[0];
  if (!cur) return row;
  const out = { ...row } as OsTaskWrite & Record<string, unknown>;
  if (fields.has("status")) out.status = String(cur.status);
  if (fields.has("due_date")) out.due_date = str(cur.due_date);
  for (const role of ["strategist", "producer", "editor"] as const) {
    if (fields.has(role)) out[`${role}_id`] = str(cur[`${role}_id`]);
  }
  if (fields.has("description")) {
    out.description = str(cur.description);
    out.description_markdown = str(cur.description_markdown);
  }
  if (fields.has("priority")) out.priority = str(cur.priority);
  if (fields.has("start_date")) out.start_date = str(cur.start_date);

  // Custom fields: keep the app's entry (and the columns that mirror it) for each field still waiting.
  const pendingIds = [...fields].filter((f) => f.startsWith(CF_PREFIX)).map((f) => f.slice(CF_PREFIX.length));
  if (pendingIds.length > 0) {
    const appEntries = Array.isArray(cur.clickup_fields) ? (cur.clickup_fields as FieldEntry[]) : [];
    const entries = [...(row.clickup_fields ?? [])];
    const kept: FieldEntry[] = [];
    for (const id of pendingIds) {
      const mine = appEntries.find((e) => e.id === id);
      if (!mine) continue;
      kept.push(mine);
      const at = entries.findIndex((e) => e.id === id);
      if (at >= 0) entries[at] = mine;
      else entries.push(mine);
    }
    out.clickup_fields = entries;
    // Only the mirrored columns of the kept fields; hooks come from both hook fields.
    const columns = columnsFromEntries(entries);
    const wanted = new Set(kept.flatMap((e) => FIELD_COLUMNS[e.id] ?? []));
    for (const col of wanted) if (col in columns) out[col] = columns[col];
  }
  return out;
}

export const CF_PREFIX = "cf:";

// ------------------------------------------------------------------ one row

interface RunContext {
  db: SupabaseLike;
  cu: ClickUpClient;
  nowMs: number;
  members: Map<string, string> | null;
  ownWrites: Map<string, number | null>;
}

async function teamMembers(ctx: RunContext): Promise<Map<string, string>> {
  if (ctx.members) return ctx.members;
  const team = await ctx.cu.request("GET", `/team`);
  const out = new Map<string, string>();
  for (const t of (team.teams as Record<string, unknown>[] | undefined) ?? []) {
    if (String(t.id) !== CLICKUP_TEAM_ID) continue;
    for (const m of (t.members as Record<string, unknown>[] | undefined) ?? []) {
      const u = (m.user as Record<string, unknown> | undefined) ?? {};
      if (typeof u.email === "string" && u.id !== undefined && u.id !== null) out.set(u.email.toLowerCase(), String(u.id));
    }
  }
  ctx.members = out;
  return out;
}

async function emailsOf(db: SupabaseLike, ids: (string | null)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((i): i is string => !!i))];
  const out = new Map<string, string>();
  if (list.length === 0) return out;
  const { data, error } = await db.rpc("os_user_emails_by_id", { p_ids: list });
  if (error) throw new Error(`os_user_emails_by_id failed: ${error.message}`);
  for (const r of data ?? []) out.set(String(r.user_id), String(r.email).toLowerCase());
  return out;
}

class Permanent extends Error {}

type Outcome = "sent" | "clash" | "noop";

async function logClash(ctx: RunContext, row: OutboxRow, appValue: string | null, clickupValue: string | null, winner: "app" | "clickup", clickupChangedMs: number | null) {
  const { error } = await ctx.db.from("os_clickup_clashes").insert({
    outbox_id: row.id,
    task_id: row.task_id,
    clickup_task_id: row.clickup_task_id,
    kind: row.kind,
    field: row.field,
    app_value: appValue,
    clickup_value: clickupValue,
    winner,
    app_changed_at: row.app_changed_at,
    clickup_changed_at: clickupChangedMs === null ? null : new Date(clickupChangedMs).toISOString(),
  });
  if (error) console.error(`os_clickup_clashes insert failed: ${error.message}`);
}

/** ClickUp won a clash: the app row takes ClickUp's value (service role, so nothing is queued). */
async function applyClickUpValue(ctx: RunContext, row: OutboxRow, current: string | null, live: CuField | null = null) {
  if (!row.task_id) return;
  const values: Record<string, unknown> = {};
  if (row.kind === "status") {
    if (!current || current === "stuck") return;
    const { data } = await ctx.db.from("os_task_statuses").select("status").eq("status", current).limit(1);
    if (!data || data.length === 0) return; // an unknown status arrives with the next sync
    values.status = current;
  } else if (row.kind === "due_date") {
    values.due_date = current;
  } else if (row.kind === "start_date") {
    values.start_date = current;
  } else if (row.kind === "priority") {
    values.priority = current;
  } else if (row.kind === "description") {
    values.description_markdown = current;
    values.description = current;
  } else if (row.kind === "custom_field") {
    if (!live) return;
    const entry = fieldEntry(live);
    if (!entry) return;
    const { data } = await ctx.db.from("os_tasks").select("clickup_fields").eq("id", row.task_id).limit(1);
    const stored = Array.isArray(data?.[0]?.clickup_fields) ? (data![0].clickup_fields as FieldEntry[]) : [];
    const entries = stored.some((e) => e.id === entry.id) ? stored.map((e) => (e.id === entry.id ? entry : e)) : [...stored, entry];
    values.clickup_fields = entries;
    const columns = columnsFromEntries(entries);
    for (const col of FIELD_COLUMNS[entry.id] ?? []) if (col in columns) values[col] = columns[col];
  } else {
    const people = await resolvePeople(ctx.db, [current]);
    values[`${row.field}_id`] = current ? people.get(current) ?? null : null;
  }
  let patch = ctx.db.from("os_tasks").update(values).eq("id", row.task_id);
  if (row.kind === "status") patch = patch.eq("status", row.payload.to);
  const { error } = await patch;
  if (error) throw new Error(`os_tasks update after clash failed: ${error.message}`);
}

/**
 * ClickUp's exact name of an app status on a list (os_clickup_list_statuses), e.g. "Filming" for
 * "filming". Falls back to the app value when the list's statuses are not stored.
 */
export async function clickUpStatusName(db: SupabaseLike, listId: string | null, status: string | null): Promise<string | null> {
  if (!status || !listId) return status;
  const { data, error } = await db.from("os_clickup_list_statuses").select("name")
    .eq("list_id", listId).eq("status", status).limit(1);
  if (error) {
    console.error(`os_clickup_list_statuses read failed: ${error.message}`);
    return status;
  }
  const name = str(data?.[0]?.name);
  return name ?? status;
}

const trimmed = (v: string | null): string | null => (v === null ? null : v.trim() || null);

/**
 * ClickUp's description as the write-back compares it. ClickUp keeps a markdown and a plain text
 * form; a task copied before the markdown column existed has only the plain text in the app. So a
 * value that matches either form counts as that value.
 */
function currentDescription(task: CuTask, from: string | null, to: string | null): string | null {
  const md = trimmed(task.markdown_description ?? null);
  const plain = trimmed(task.text_content ?? null);
  if (to !== null && (md === to || plain === to)) return to;
  if (from !== null && (md === from || plain === from)) return from;
  return md ?? plain;
}

/** Sets or clears one custom field, then returns the task (for its new date_updated). */
async function writeCustomField(ctx: RunContext, id: string, field: CuField, to: string | null): Promise<Record<string, unknown>> {
  const path = `/task/${id}/field/${encodeURIComponent(String(field.id))}`;
  if (to === null) {
    await ctx.cu.request("DELETE", path);
  } else if (field.type === "drop_down") {
    const choice = (field.type_config?.options ?? []).find((o) => (o.name ?? "").trim().toLowerCase() === to.toLowerCase());
    if (!choice?.id) throw new Permanent(`"${to}" is not a choice of this field in ClickUp`);
    await ctx.cu.request("POST", path, { value: choice.id });
  } else if (field.type === "date") {
    const when = dateToMs(to);
    if (when === null) throw new Permanent(`"${to}" is not a date`);
    await ctx.cu.request("POST", path, { value: when, value_options: { time: false } });
  } else if (field.type === "number" || field.type === "currency") {
    const n = Number(to);
    if (!Number.isFinite(n)) throw new Permanent(`"${to}" is not a number`);
    await ctx.cu.request("POST", path, { value: n });
  } else if (field.type === "checkbox") {
    await ctx.cu.request("POST", path, { value: to === "true" });
  } else {
    await ctx.cu.request("POST", path, { value: to });
  }
  return await ctx.cu.request("GET", `/task/${id}`);
}

async function sendRow(ctx: RunContext, row: OutboxRow): Promise<{ outcome: Outcome; clickupUpdatedMs: number | null; ref: string | null }> {
  const id = encodeURIComponent(row.clickup_task_id);

  if (row.kind === "comment" || row.kind === "decision") {
    if (row.clickup_ref) return { outcome: "noop", clickupUpdatedMs: null, ref: row.clickup_ref };
    let res: Record<string, unknown>;
    try {
      res = await ctx.cu.request("POST", `/task/${id}/comment`, { comment_text: commentText(row), notify_all: false });
    } catch (err) {
      if (err instanceof ClickUpRateLimited) throw err;
      if (err instanceof ClickUpHttpError && err.status < 500 && err.status !== 408) throw err;
      // The POST may have reached ClickUp. A second POST could publish a duplicate.
      throw new Permanent("ClickUp could not confirm the comment. Check the task in ClickUp before retrying.");
    }
    const ref = str(res.id);
    if (!ref) throw new Permanent("ClickUp returned no comment ID. Check the task in ClickUp before retrying.");
    // Keep ClickUp's comment id as soon as the POST succeeds, in its own update, so a later failure
    // (the GET below, or the final stamp) retries as a no-op instead of posting the comment again.
    row.clickup_ref = ref;
    try {
      await update(ctx.db, row, { clickup_ref: ref, dispatching: true });
    } catch (err) {
      console.error(`could not keep the ClickUp comment id: ${err instanceof Error ? err.message : err}`);
    }
    // The follow-up read only supplies the echo timestamp; the comment is already posted, so a
    // failure here must not fail or retry the row.
    let updatedMs: number | null = null;
    try {
      const after = await ctx.cu.request("GET", `/task/${id}`);
      updatedMs = ms(msToIso((after as unknown as CuTask).date_updated));
    } catch (err) {
      console.error(`ClickUp task read after a comment failed: ${err instanceof Error ? err.message : err}`);
    }
    return { outcome: "sent", clickupUpdatedMs: updatedMs, ref };
  }

  let task: CuTask;
  try {
    task = (await ctx.cu.request("GET", `/task/${id}?include_markdown_description=true`)) as unknown as CuTask;
  } catch (err) {
    if (err instanceof ClickUpHttpError && err.status === 404) throw new Permanent("the task is not in ClickUp any more");
    throw err;
  }

  const p = row.payload ?? {};
  let from = str(p.from);
  let to = str(p.to);
  let current: string | null;
  let fieldId: string | null = null;
  let currentIds: string[] = [];
  let live: CuField | null = null;
  if (row.kind === "status") {
    from = normaliseStatus(from);
    to = normaliseStatus(to);
    current = normaliseStatus(task.status?.status);
  } else if (row.kind === "due_date") {
    current = msToDate(task.due_date);
  } else if (row.kind === "start_date") {
    current = msToDate(task.start_date);
  } else if (row.kind === "priority") {
    current = priorityName(task.priority);
  } else if (row.kind === "description") {
    from = trimmed(from);
    to = trimmed(to);
    current = currentDescription(task, from, to);
  } else if (row.kind === "custom_field") {
    const cfId = row.field.slice(CF_PREFIX.length);
    live = (task.custom_fields ?? []).find((f) => String(f.id) === cfId) ?? null;
    if (!live) throw new Permanent("the field is not on this task in ClickUp");
    if (!isEditableFieldType(live.type)) throw new Permanent(`a ${live.type} field cannot be written from the app`);
    current = fieldDisplay(live);
  } else {
    const ref = FIELDS[row.field as Role];
    if (!ref) throw new Permanent(`unknown people field ${row.field}`);
    fieldId = ref.id;
    const users = usersField(findField(task.custom_fields, ref));
    currentIds = users.map((u) => u.id);
    current = users[0]?.email ?? null;
    const emails = await emailsOf(ctx.db, [from, to]);
    if (to && !emails.has(to)) throw new Permanent("the new person has no email address");
    from = from ? emails.get(from) ?? null : null;
    to = to ? emails.get(to) ?? null : null;
  }

  if (!ctx.ownWrites.has(row.clickup_task_id)) ctx.ownWrites.set(row.clickup_task_id, await lastOwnWrite(ctx.db, row.clickup_task_id));
  const clickupChangedMs = ms(msToIso(task.date_updated));
  const decision = decideConflict({
    from,
    to,
    current,
    appChangedMs: ms(row.app_changed_at) ?? ctx.nowMs,
    clickupChangedMs,
    lastOwnWriteMs: ctx.ownWrites.get(row.clickup_task_id) ?? null,
  });
  if (decision.action === "noop") return { outcome: "noop", clickupUpdatedMs: null, ref: null };
  if (decision.action === "clash") {
    await logClash(ctx, row, to, current, "clickup", clickupChangedMs);
    await applyClickUpValue(ctx, row, current, live);
    return { outcome: "clash", clickupUpdatedMs: null, ref: null };
  }

  let res: Record<string, unknown>;
  if (row.kind === "status") {
    const listId = str(task.list?.id) ?? row.clickup_list_id;
    res = await ctx.cu.request("PUT", `/task/${id}`, { status: await clickUpStatusName(ctx.db, listId, to) });
  } else if (row.kind === "due_date") {
    res = await ctx.cu.request("PUT", `/task/${id}`, { due_date: dateToMs(to), due_date_time: false });
  } else if (row.kind === "start_date") {
    res = await ctx.cu.request("PUT", `/task/${id}`, { start_date: dateToMs(to), start_date_time: false });
  } else if (row.kind === "priority") {
    res = await ctx.cu.request("PUT", `/task/${id}`, { priority: to ? PRIORITY_IDS[to] ?? null : null });
  } else if (row.kind === "description") {
    res = await ctx.cu.request("PUT", `/task/${id}`, { markdown_description: to ?? "" });
  } else if (row.kind === "custom_field") {
    res = await writeCustomField(ctx, id, live!, to);
  } else {
    let add: string[] = [];
    if (to) {
      const cuId = (await teamMembers(ctx)).get(to);
      if (!cuId) throw new Permanent(`no ClickUp member has the email ${to}`);
      add = [cuId];
    }
    const rem = currentIds.filter((c) => !add.includes(c));
    await ctx.cu.request("POST", `/task/${id}/field/${fieldId}`, { value: { add, rem } });
    res = await ctx.cu.request("GET", `/task/${id}`);
  }
  if (decision.clash) await logClash(ctx, row, to, current, "app", clickupChangedMs);
  const updatedMs = ms(msToIso((res as unknown as CuTask).date_updated));
  if (updatedMs !== null) ctx.ownWrites.set(row.clickup_task_id, updatedMs);
  return { outcome: "sent", clickupUpdatedMs: updatedMs, ref: null };
}

// ------------------------------------------------------------------ the run

export interface RunCounts {
  enabled: boolean;
  due: number;
  sent: number;
  held: number;
  clash: number;
  skipped: number;
  retrying: number;
  failed: number;
  rateLimited: boolean;
}

export async function runWriteback(db: SupabaseLike, env: Env, fetchFn: FetchLike, nowIso: string): Promise<RunCounts> {
  const cfg = writebackConfig(env);
  const nowMs = Date.parse(nowIso);
  const counts: RunCounts = { enabled: cfg.enabled, due: 0, sent: 0, held: 0, clash: 0, skipped: 0, retrying: 0, failed: 0, rateLimited: false };

  const { data, error } = await db.from("os_clickup_outbox").select("*").eq("state", "queued")
    .lt("next_attempt_at", nowIso).order("id", { ascending: true }).limit(BATCH_SIZE);
  if (error) throw new Error(`os_clickup_outbox read failed: ${error.message}`);
  const rows = (data ?? []) as unknown as OutboxRow[];
  counts.due = rows.length;

  const taskIds = [...new Set(rows.map((r) => r.task_id).filter((t): t is string => !!t))];
  const tasks = new Map<string, Record<string, unknown>>();
  if (taskIds.length > 0) {
    const { data: t, error: te } = await db.from("os_tasks").select("id, clickup_list_id, clickup_list_name, clickup_space_id, read_only").in("id", taskIds);
    if (te) throw new Error(`os_tasks read failed: ${te.message}`);
    for (const r of t ?? []) tasks.set(String(r.id), r);
  }

  const contexts = new Map<string | null, RunContext>();
  const ownWrites = new Map<string, number | null>();
  if (cfg.token) {
    contexts.set(null, { db, cu: clickupClient(cfg.token, fetchFn), nowMs, members: null, ownWrites });
  }
  const actorsWithoutConnection = new Set<string>();

  for (const row of rows) {
    const task = row.task_id ? tasks.get(row.task_id) : undefined;
    if (task?.read_only === true) {
      await update(db, row, { state: "skipped", last_error: "the task is read-only history" });
      counts.skipped++;
      continue;
    }
    const listId = str(task?.clickup_list_id) ?? row.clickup_list_id;
    const held = holdReason(cfg, listId, { spaceId: str(task?.clickup_space_id), listName: str(task?.clickup_list_name) });
    if (held) {
      await update(db, row, { state: "held", last_error: held, clickup_list_id: listId });
      counts.held++;
      continue;
    }
    if (counts.rateLimited) continue;

    // Outlast one worker invocation. On expiry, re-read fields but never blindly
    // repeat an interrupted comment POST.
    const until = new Date(nowMs + 10 * 60_000).toISOString();
    if (!await update(db, row, { next_attempt_at: until, dispatching: true })) continue;
    row.next_attempt_at = until;
    const attempts = (row.attempts ?? 0) + 1;
    try {
      if (row.dispatching && !row.clickup_ref && (row.kind === "comment" || row.kind === "decision")) {
        throw new Permanent("Delivery was interrupted. Check the task in ClickUp before retrying.");
      }
      const actor = row.changed_by ?? null;
      if (actor && !contexts.has(actor) && !actorsWithoutConnection.has(actor)) {
        const { data: connections, error: connectionError } = await db.rpc("os_clickup_token_for_actor", { p_user_id: actor });
        if (connectionError) throw new Error("Could not load the actor's ClickUp connection");
        const connection = connections?.[0];
        if (connection) {
          if (typeof connection.token !== "string" || !connection.token) {
            throw new Error("The actor's ClickUp connection has no Vault token");
          }
          contexts.set(actor, { db, cu: clickupClient(connection.token, fetchFn), nowMs, members: null, ownWrites });
        } else {
          actorsWithoutConnection.add(actor);
        }
      }
      const ctx = contexts.get(actor) ?? contexts.get(null);
      if (!ctx) throw new Error("CLICKUP_API_TOKEN is not set");
      let r: Awaited<ReturnType<typeof sendRow>>;
      try {
        r = await sendRow(ctx, row);
      } catch (err) {
        // A personal token ClickUp refuses (revoked, or the person lost access) would otherwise be
        // retried with the same token until the row fails. os_clickup_connections has no status
        // column to mark it broken, so the token is dropped for the rest of this run and the row
        // is retried once with the service token. A 401 or 403 is refused before ClickUp applies
        // anything, so the retry cannot write twice.
        const service = contexts.get(null);
        if (!(err instanceof ClickUpHttpError && (err.status === 401 || err.status === 403)) || !actor || ctx === service) throw err;
        console.error(`ClickUp refused the personal token of login ${actor} (${err.status}); using the service token for the rest of this run. The person should reconnect ClickUp.`);
        contexts.delete(actor);
        actorsWithoutConnection.add(actor);
        if (!service) throw err;
        r = await sendRow(service, row);
      }
      if (r.outcome === "clash") {
        await update(db, row, { state: "clash", attempts, last_error: "ClickUp changed this later; ClickUp's value was kept" });
        counts.clash++;
      } else {
        const stamped = await update(db, row, {
          state: "sent",
          attempts,
          last_error: null,
          sent_at: new Date(nowMs).toISOString(),
          clickup_updated_at: r.clickupUpdatedMs === null ? null : new Date(r.clickupUpdatedMs).toISOString(),
          clickup_ref: r.ref,
        });
        if (stamped) {
          counts.sent++;
        } else {
          // A new field value replaced this revision during the PUT. Release
          // only our lease so it can run next minute without waiting ten.
          const { error } = await db.from("os_clickup_outbox").update({ next_attempt_at: nowIso })
            .eq("id", row.id).eq("state", "queued").eq("next_attempt_at", until).eq("dispatching", false);
          if (error) throw new Error(`Could not release superseded delivery: ${error.message}`);
        }
      }
    } catch (err) {
      if (err instanceof ClickUpRateLimited) {
        counts.rateLimited = true;
        await update(db, row, { last_error: "ClickUp rate limit, waiting", next_attempt_at: new Date(Math.max(err.retryAtMs, nowMs + 1000)).toISOString() });
        counts.retrying++;
        continue;
      }
      const message = err instanceof Error ? err.message : "Unknown error";
      const next = err instanceof Permanent ? { state: "failed" as const } : afterFailure(attempts, nowMs);
      if (next.state === "failed") {
        await update(db, row, { state: "failed", attempts, last_error: message });
        counts.failed++;
      } else {
        await update(db, row, { attempts, last_error: message, next_attempt_at: next.nextAttemptAt, clickup_ref: row.clickup_ref ?? null });
        counts.retrying++;
      }
    }
  }

  const blocked = !cfg.enabled ? "off" : cfg.listIds.size === 0 && !cfg.projectViews ? "no lists allowed" : cfg.guard.blocked ? `ClickUp writes blocked (${cfg.guard.reason})` : null;
  const { error: se } = await db.from("os_clickup_writeback_state").upsert([{
    id: true,
    enabled: cfg.enabled,
    allowed_list_ids: cfg.projectViews ? [PROJECT_VIEWS, ...cfg.listIds] : [...cfg.listIds],
    blocked_reason: blocked,
    last_run_at: new Date(nowMs).toISOString(),
    last_counts: counts,
    updated_at: new Date(nowMs).toISOString(),
  }], { onConflict: "id" });
  if (se) console.error(`os_clickup_writeback_state upsert failed: ${se.message}`);
  return counts;
}
