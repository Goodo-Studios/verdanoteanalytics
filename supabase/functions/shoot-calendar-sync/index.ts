// shoot-calendar-sync (US-040): one Google Calendar event per shoot, kept in step with the shoot.
//
//   POST { shoot_id }   staff (JWT) or service role: make or update that shoot's event; when the
//                       shoot is gone (deleted or cancelled), delete its event.
//   POST { sweep: true } service role only (cron every 10 minutes): bring every shoot from 30 days
//                       ago on in step, and delete events whose shoot is gone or that are spares.
//
// The event holds the date, call time, location and the call sheet link (see
// _shared/shoot-calendar.ts). shoots.google_calendar_event_id keeps its id.
//
// Off until connected, twice over:
//   1. The Google secrets GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET,
//      GOOGLE_CALENDAR_REFRESH_TOKEN and GOOGLE_CALENDAR_ID. Missing any: answers
//      { status: "not_configured", missing: [names] } and touches nothing.
//   2. The outbound switch: outbound_switches row 'shoot_calendar_sync' must exist with enabled =
//      true. No row is made by any migration. Turn it on only after the old dashboard's sync job is
//      off, or the two would undo each other's changes on the same calendar.
//
// Only events carrying the fingerprint key (made here or by the old job) are ever changed or deleted.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { isTrustedInternalRequest, requireStaffOrServiceRole } from "../_shared/internal-auth.ts";
import { GoogleCalendarError, googleCalendar, type CalendarApi, type Fetch } from "../_shared/google-calendar.ts";
import {
  DEFAULT_SITE_URL,
  FINGERPRINT_KEY,
  SHOOT_ID_KEY,
  buildEventBody,
  eventDrift,
  missingSecrets,
  privateProps,
  weOwn,
  type ShootForCalendar,
} from "../_shared/shoot-calendar.ts";

export const SWITCH_NAME = "shoot_calendar_sync";
/** The sweep looks at shoots and events from this many days back. */
export const SWEEP_DAYS_BACK = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The database reads and writes this function makes. Tests pass a stand-in. */
export interface ShootStore {
  switchEnabled(name: string): Promise<boolean>;
  loadShoot(id: string): Promise<ShootForCalendar | null>;
  loadShootsFrom(date: string): Promise<ShootForCalendar[]>;
  /** Every shoot's id and event id (for the sweep's orphan check). */
  eventIds(): Promise<Map<string, string | null>>;
  setEventId(shootId: string, eventId: string | null): Promise<void>;
  /** US-053: the event is in step. Clears a shown error and notes the time. */
  markSynced(shootId: string): Promise<void>;
  /** US-053: a calendar call failed. The error shows on the shoot and the next sweep retries. A new message is logged on the shoot. */
  markFailed(shootId: string, message: string): Promise<void>;
  /** US-053: someone edited the event in Google Calendar and Verdanote put it back. `fields` says what they changed. */
  logOverwrite(shootId: string, fields: string[]): Promise<void>;
}

export interface Deps {
  /** "service", "staff" or a Response to return (401/403). */
  authorize?: (req: Request) => Promise<"service" | "staff" | Response>;
  env?: (name: string) => string | undefined;
  store?: ShootStore;
  calendar?: CalendarApi;
  fetch?: Fetch;
  today?: () => string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// The small part of the Supabase client this function uses.
type QueryResult = { data: unknown; error: { message: string } | null };
interface Chain extends PromiseLike<QueryResult> {
  select(columns: string): Chain;
  eq(column: string, value: unknown): Chain;
  gte(column: string, value: unknown): Chain;
  order(column: string): Chain;
  range(from: number, to: number): Chain;
  update(values: Record<string, unknown>): Chain;
  insert(values: Record<string, unknown>): Chain;
  upsert(values: Record<string, unknown>): Chain;
  maybeSingle(): PromiseLike<QueryResult>;
}
interface SupabaseLike {
  from(table: string): Chain;
}

const SHOOT_SELECT =
  "id, client_slug, shoot_date, location, google_calendar_event_id, clients(name), call_sheets(token, call_time, wrap_time_estimate, location_name, location_address, revoked, created_at), shoot_schedule_blocks(label, start_time, end_time, shoot_schedule_block_talent(actor_assignments(actors(name))), shoot_schedule_block_crew(crew_members(name)))";

interface BlockRow {
  label: string | null;
  start_time: string | null;
  end_time: string | null;
  shoot_schedule_block_talent?: { actor_assignments: { actors: { name: string | null } | null } | null }[] | null;
  shoot_schedule_block_crew?: { crew_members: { name: string | null } | null }[] | null;
}

interface ShootRow {
  id: string;
  client_slug: string;
  shoot_date: string;
  location: string | null;
  google_calendar_event_id: string | null;
  clients: { name: string | null } | null;
  call_sheets: ShootForCalendar["call_sheets"] | null;
  shoot_schedule_blocks: BlockRow[] | null;
}

const names = (v: (string | null | undefined)[]): string[] => v.filter((n): n is string => typeof n === "string" && n.trim() !== "");

function toShoot(r: ShootRow): ShootForCalendar {
  return {
    id: r.id,
    client_slug: r.client_slug,
    client_name: r.clients?.name ?? null,
    shoot_date: String(r.shoot_date).slice(0, 10),
    location: r.location,
    google_calendar_event_id: r.google_calendar_event_id,
    call_sheets: r.call_sheets ?? [],
    blocks: (r.shoot_schedule_blocks ?? []).map((b) => ({
      start_time: b.start_time,
      end_time: b.end_time,
      label: b.label,
      talent: names((b.shoot_schedule_block_talent ?? []).map((t) => t.actor_assignments?.actors?.name)),
      crew: names((b.shoot_schedule_block_crew ?? []).map((c) => c.crew_members?.name)),
    })),
  };
}

export function supabaseStore(sb: SupabaseLike): ShootStore {
  const must = (r: QueryResult, what: string) => {
    if (r.error) throw new Error(`${what}: ${r.error.message}`);
    return r.data;
  };
  return {
    async switchEnabled(name) {
      const data = must(await sb.from("outbound_switches").select("enabled").eq("name", name).maybeSingle(), "outbound_switches") as { enabled?: boolean } | null;
      return data?.enabled === true;
    },
    async loadShoot(id) {
      const data = must(await sb.from("shoots").select(SHOOT_SELECT).eq("id", id).maybeSingle(), "shoots") as ShootRow | null;
      return data ? toShoot(data) : null;
    },
    async loadShootsFrom(date) {
      const data = must(await sb.from("shoots").select(SHOOT_SELECT).gte("shoot_date", date).order("shoot_date").range(0, 999), "shoots") as ShootRow[];
      return data.map(toShoot);
    },
    async eventIds() {
      const data = must(await sb.from("shoots").select("id, google_calendar_event_id").range(0, 9999), "shoots") as { id: string; google_calendar_event_id: string | null }[];
      return new Map(data.map((r) => [r.id, r.google_calendar_event_id]));
    },
    async setEventId(shootId, eventId) {
      must(await sb.from("shoots").update({ google_calendar_event_id: eventId }).eq("id", shootId), "shoots update");
    },
    async markSynced(shootId) {
      must(await sb.from("shoot_calendar_state").upsert({ shoot_id: shootId, error: null, error_at: null, synced_at: new Date().toISOString() }), "shoot_calendar_state");
    },
    async markFailed(shootId, message) {
      const text = message.slice(0, 300);
      const prev = must(await sb.from("shoot_calendar_state").select("error").eq("shoot_id", shootId).maybeSingle(), "shoot_calendar_state") as { error?: string | null } | null;
      must(await sb.from("shoot_calendar_state").upsert({ shoot_id: shootId, error: text, error_at: new Date().toISOString() }), "shoot_calendar_state");
      // The same error on every retry is one log line, not one every ten minutes.
      if (prev?.error !== text) must(await sb.from("shoot_calendar_log").insert({ shoot_id: shootId, kind: "error", detail: text }), "shoot_calendar_log");
    },
    async logOverwrite(shootId, fields) {
      must(await sb.from("shoot_calendar_log").insert({ shoot_id: shootId, kind: "overwritten", detail: fields.join(", ") }), "shoot_calendar_log");
    },
  };
}

type Outcome = "created" | "updated" | "unchanged";

/** Brings one shoot's event in step. Never touches an event that is not ours. */
export async function reconcile(s: ShootForCalendar, cal: CalendarApi, store: ShootStore, siteUrl: string): Promise<{ result: Outcome; event_id: string }> {
  const body = await buildEventBody(s, siteUrl);
  if (s.google_calendar_event_id) {
    const existing = await cal.get(s.google_calendar_event_id);
    if (existing && existing.status !== "cancelled" && weOwn(existing)) {
      const drift = eventDrift(existing, body);
      const fingerprintCurrent = privateProps(existing)[FINGERPRINT_KEY] === body.extendedProperties.private[FINGERPRINT_KEY];
      if (fingerprintCurrent && drift.length === 0) {
        return { result: "unchanged", event_id: existing.id };
      }
      // patch, not update: anything a person added to the event (guests, reminders) stays.
      await cal.patch(existing.id, body);
      // The event still carries the fingerprint of what Verdanote last wrote, yet its fields differ:
      // someone edited it in Google Calendar. Verdanote is the source of truth, so it is put back
      // and the edit is logged on the shoot (US-053).
      if (fingerprintCurrent && drift.length > 0) await store.logOverwrite(s.id, drift);
      return { result: "updated", event_id: existing.id };
    }
  }
  const id = await cal.insert(body);
  await store.setEventId(s.id, id);
  return { result: "created", event_id: id };
}

/** Deletes the events of a shoot that no longer exists. */
async function removeShootEvents(shootId: string, cal: CalendarApi): Promise<number> {
  let n = 0;
  for (const e of await cal.listOwned({ shootId })) {
    if (weOwn(e) && privateProps(e)[SHOOT_ID_KEY] === shootId) {
      await cal.remove(e.id);
      n++;
    }
  }
  return n;
}

function daysBefore(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

async function sweep(cal: CalendarApi, store: ShootStore, siteUrl: string, today: string) {
  const from = daysBefore(today, SWEEP_DAYS_BACK);
  const stats = { created: 0, updated: 0, unchanged: 0, deleted: 0, failed: 0 };
  for (const s of await store.loadShootsFrom(from)) {
    try {
      stats[(await reconcile(s, cal, store, siteUrl)).result]++;
      await store.markSynced(s.id);
    } catch (e) {
      if (!(e instanceof GoogleCalendarError)) throw e;
      stats.failed++;
      await store.markFailed(s.id, e.message);
    }
  }
  // An owned event is kept only when its shoot exists and points at it: anything else is the event
  // of a deleted shoot, or a spare left by a create whose id was never saved.
  const ids = await store.eventIds();
  for (const e of await cal.listOwned({ timeMin: `${from}T00:00:00Z` })) {
    if (!weOwn(e)) continue;
    const shootId = privateProps(e)[SHOOT_ID_KEY];
    if (shootId && ids.get(shootId) === e.id) continue;
    await cal.remove(e.id);
    stats.deleted++;
  }
  return stats;
}

async function defaultAuthorize(req: Request, sb: unknown): Promise<"service" | "staff" | Response> {
  const denied = await requireStaffOrServiceRole(req, sb);
  if (denied) return denied;
  return (await isTrustedInternalRequest(req)) ? "service" : "staff";
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const env = deps.env ?? ((n: string) => Deno.env.get(n));
  let sb: unknown = null;
  const service = () => (sb ??= createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!));
  const who = await (deps.authorize ? deps.authorize(req) : defaultAuthorize(req, service()));
  if (who instanceof Response) return who;

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const shootId = typeof body.shoot_id === "string" ? body.shoot_id : null;
  const isSweep = body.sweep === true;
  if (!isSweep && (!shootId || !UUID.test(shootId))) return json({ error: "bad_request" }, 400);
  if (isSweep && who !== "service") return json({ error: "Forbidden" }, 403);

  const missing = missingSecrets(env);
  if (missing.length) return json({ status: "not_configured", missing });

  const store = deps.store ?? supabaseStore(service() as SupabaseLike);
  try {
    if (!(await store.switchEnabled(SWITCH_NAME))) return json({ status: "switch_off" });
    const cal = deps.calendar ?? googleCalendar({
      clientId: env("GOOGLE_CALENDAR_CLIENT_ID")!.trim(),
      clientSecret: env("GOOGLE_CALENDAR_CLIENT_SECRET")!.trim(),
      refreshToken: env("GOOGLE_CALENDAR_REFRESH_TOKEN")!.trim(),
      calendarId: env("GOOGLE_CALENDAR_ID")!.trim(),
    }, deps.fetch);
    const siteUrl = (env("SITE_URL") ?? "").trim() || DEFAULT_SITE_URL;
    const today = deps.today?.() ?? new Date().toISOString().slice(0, 10);

    if (isSweep) return json({ status: "ok", ...(await sweep(cal, store, siteUrl, today)) });

    const shoot = await store.loadShoot(shootId!);
    if (!shoot) return json({ status: "ok", result: "deleted", count: await removeShootEvents(shootId!, cal) });
    try {
      const done = await reconcile(shoot, cal, store, siteUrl);
      await store.markSynced(shoot.id);
      return json({ status: "ok", ...done });
    } catch (e) {
      // US-053: the failure shows on the shoot, and the next sweep (every 10 minutes) retries.
      if (e instanceof GoogleCalendarError) await store.markFailed(shoot.id, e.message);
      throw e;
    }
  } catch (e) {
    if (e instanceof GoogleCalendarError) return json({ error: "google_error", step: e.step, google_status: e.status }, 502);
    return json({ error: "server_error" }, 500);
  }
}

// Bind only outside tests.
if (!Deno.env.get("SHOOT_CALENDAR_SYNC_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
