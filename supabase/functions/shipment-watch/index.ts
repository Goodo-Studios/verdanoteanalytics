// shipment-watch (US-022): the daily shipment check.
//
//   POST {action:"status"}   says whether carrier tracking is set up ({ok, status: configured | not_configured}); runs nothing.
//                             The Shipments page hides its watcher controls while it says not_configured.
//   POST {}   run the check now (pg_cron does this once a day with the service role key; a signed-in
//             staff user may run it from the Shipments page)
//
// For every open shipment that has a tracking number (not Delivered, not "Creator confirmed
// received") it asks the carrier tracking service (_shared/carrier-tracking.ts) for the status and
// ETA, and saves them through shipment_watch_apply. Shipments with no tracking number are never
// touched. A carrier error is logged on that shipment (carrier_check_error) and the run goes on.
// Each status change is one row in shipment_status_events and one Slack message naming the client,
// contents, old and new status.
//
// Config, never code:
//   CARRIER_TRACKING_API_KEY      the carrier tracking service key. Missing: the function answers
//                                 not_configured and changes nothing.
//   SLACK_BOT_TOKEN               Slack bot token
//   SLACK_SHIPMENT_CHANNEL_ID     optional; defaults to #03-production-planning
//   outbound switch               outbound_switches row shipment_watch_slack must be enabled. With
//                                 the token, channel or switch missing, changes are still saved
//                                 and shown in the app; nothing goes to Slack.
// Access class in supabase/function-access.json: staff (service role also allowed).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireStaffOrServiceRole } from "../_shared/internal-auth.ts";
import { type CarrierClient, createCarrierClient } from "../_shared/carrier-tracking.ts";
import { createSlackWebApi } from "../_shared/slack-web-api.ts";
import { inert } from "../_shared/shot-check.ts";

export const SWITCH_NAME = "shipment_watch_slack";
/** #03-production-planning. */
export const DEFAULT_CHANNEL = "C056286LXQV";
const MAX_SHIPMENTS = 500;
const RETRY_ALERT_DAYS = 3;
const DEFAULT_BUDGET_MS = 100_000;

// deno-lint-ignore no-explicit-any
type Db = any;

export interface SlackLike {
  postMessage(channel: string, text: string): Promise<{ kind: string; error?: string }>;
}

export interface Deps {
  db?: Db;
  carrier?: CarrierClient;
  slack?: SlackLike;
  env?: (name: string) => string | undefined;
  authorize?: (req: Request, db: Db) => Promise<Response | null>;
  now?: () => number;
  budgetMs?: number;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "private, no-store" } });

interface OpenShipment { id: string; tracking_number: string | null; status: string }

export interface AlertEvent {
  id: string;
  client_slug: string;
  client_name: string | null;
  contents: string | null;
  recipient: string | null;
  old_status: string;
  new_status: string;
  eta: string | null;
  slack_state: string;
  slack_error: string | null;
}

/** One alert, plain text, user text made inert so it cannot ping a channel. */
export function alertText(e: Pick<AlertEvent, "client_name" | "client_slug" | "contents" | "recipient" | "old_status" | "new_status" | "eta">): string {
  const lines = [
    `Shipment update: ${inert(e.client_name || e.client_slug)}`,
    e.contents ? `Contents: ${inert(e.contents)}${e.recipient ? ` (to ${inert(e.recipient)})` : ""}` : null,
    `Status: ${e.old_status} -> ${e.new_status}`,
    e.eta && e.new_status !== "Delivered" ? `ETA: ${e.eta}` : null,
  ];
  return lines.filter((l): l is string => !!l).join("\n");
}

async function switchOn(db: Db): Promise<boolean> {
  try {
    const { data, error } = await db.from("outbound_switches").select("enabled").eq("name", SWITCH_NAME).maybeSingle();
    return !error && data?.enabled === true;
  } catch {
    return false;
  }
}

async function slackFor(db: Db, deps: Deps, get: (n: string) => string | undefined): Promise<{ slack: SlackLike; channel: string } | null> {
  const token = get("SLACK_BOT_TOKEN")?.trim();
  if (!token) return null;
  if (!(await switchOn(db))) return null;
  const channel = get("SLACK_SHIPMENT_CHANNEL_ID")?.trim() || DEFAULT_CHANNEL;
  return { slack: deps.slack ?? createSlackWebApi({ token }), channel };
}

export interface RunSummary {
  checked: number;
  changed: number;
  unchanged: number;
  errors: number;
  stoppedEarly: boolean;
  alerts: { posted: number; not_configured: number; failed: number };
}

async function sendAlerts(db: Db, deps: Deps, get: (n: string) => string | undefined, nowMs: number, alerts: RunSummary["alerts"]): Promise<void> {
  const since = new Date(nowMs - RETRY_ALERT_DAYS * 86_400_000).toISOString();
  const { data, error } = await db
    .from("shipment_status_events")
    .select("id, client_slug, client_name, contents, recipient, old_status, new_status, eta, slack_state, slack_error")
    .in("slack_state", ["pending", "failed"])
    .gte("created_at", since)
    .order("created_at")
    .limit(50);
  if (error || !Array.isArray(data) || !data.length) return;
  // A message whose outcome Slack never confirmed is not sent a second time.
  const events = (data as AlertEvent[]).filter((e) => e.slack_error !== "unclear");
  if (!events.length) return;

  const target = await slackFor(db, deps, get);
  for (const e of events) {
    if (!target) {
      // Only first-time alerts are closed out; a failed one waits for Slack to be set up.
      if (e.slack_state === "pending") {
        await db.from("shipment_status_events").update({ slack_state: "not_configured" }).eq("id", e.id);
        alerts.not_configured++;
      }
      continue;
    }
    let state = "failed";
    let why: string | null = null;
    try {
      const out = await target.slack.postMessage(target.channel, alertText(e));
      if (out.kind === "ok") state = "posted";
      else if (out.kind === "unknown") why = "unclear";
      else why = (out.error ?? out.kind).slice(0, 100);
    } catch {
      why = "unclear";
    }
    await db.from("shipment_status_events").update({ slack_state: state, slack_error: state === "posted" ? null : why }).eq("id", e.id);
    if (state === "posted") alerts.posted++;
    else alerts.failed++;
  }
}

export async function runWatch(db: Db, carrier: CarrierClient, deps: Deps, get: (n: string) => string | undefined): Promise<RunSummary> {
  const now = deps.now ?? (() => Date.now());
  const started = now();
  const budget = deps.budgetMs ?? DEFAULT_BUDGET_MS;
  const summary: RunSummary = { checked: 0, changed: 0, unchanged: 0, errors: 0, stoppedEarly: false, alerts: { posted: 0, not_configured: 0, failed: 0 } };

  const { data, error } = await db
    .from("shipment_tracking")
    .select("id, tracking_number, status")
    .not("tracking_number", "is", null)
    .not("status", "in", "(Delivered,Creator confirmed received)")
    .order("carrier_checked_at", { ascending: true, nullsFirst: true })
    .limit(MAX_SHIPMENTS);
  if (error) throw new Error("shipments could not be read");

  for (const s of (data ?? []) as OpenShipment[]) {
    const number = s.tracking_number?.trim();
    // The query already excludes these; the checks stay so a changed query cannot touch them.
    if (!number || s.status === "Creator confirmed received" || s.status === "Delivered") continue;
    if (now() - started > budget) {
      summary.stoppedEarly = true;
      break;
    }
    summary.checked++;
    let result;
    try {
      result = await carrier.track(number);
    } catch {
      result = { kind: "error" as const, message: "Carrier lookup failed" };
    }
    if (result.kind === "error") {
      summary.errors++;
      await db.rpc("shipment_watch_record_error", { p_id: s.id, p_error: result.message });
      continue;
    }
    const applied = await db.rpc("shipment_watch_apply", { p_id: s.id, p_status: result.status, p_eta: result.eta, p_delivered: result.deliveredAt });
    if (applied.error) {
      summary.errors++;
      await db.rpc("shipment_watch_record_error", { p_id: s.id, p_error: "The check could not be saved" });
    } else if (applied.data?.changed === true) {
      summary.changed++;
    } else {
      summary.unchanged++;
    }
  }

  await sendAlerts(db, deps, get, now(), summary.alerts);
  return summary;
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const get = deps.env ?? ((n: string) => Deno.env.get(n));
  const db = deps.db ?? createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const denied = await (deps.authorize ?? ((r: Request, d: Db) => requireStaffOrServiceRole(r, d)))(req, db);
  if (denied) return denied;

  let action: unknown;
  try {
    action = (await req.json())?.action;
  } catch {
    action = undefined;
  }
  if (action === "status") {
    const configured = !!deps.carrier || !!get("CARRIER_TRACKING_API_KEY")?.trim();
    return json({ ok: true, status: configured ? "configured" : "not_configured" });
  }

  let carrier = deps.carrier;
  if (!carrier) {
    const apiKey = get("CARRIER_TRACKING_API_KEY")?.trim();
    if (!apiKey) return json({ ok: true, status: "not_configured" });
    carrier = createCarrierClient({ apiKey });
  }

  try {
    const summary = await runWatch(db, carrier, deps, get);
    return json({ ok: true, status: "done", ...summary });
  } catch {
    return json({ ok: false, error: "server_error" }, 500);
  }
}

if (import.meta.main) Deno.serve((req) => handler(req));
