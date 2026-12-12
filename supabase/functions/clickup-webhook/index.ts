import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { clickupReader, type FetchLike, type PatientOptions, patientReader, type SupabaseLike } from "../_shared/os-clickup-sync.ts";
import { DELETE_EVENT, processEvent, type WebhookEvent } from "../_shared/os-clickup-webhook-event.ts";

export {
  COMMENT_EVENTS,
  DELETE_EVENT,
  processEvent,
  type ProcessResult,
  TASK_EVENTS,
  WEBHOOK_EVENTS,
  type WebhookEvent,
} from "../_shared/os-clickup-webhook-event.ts";

// ClickUp webhook receiver (Goodo OS story OS-007).
//
// ClickUp posts here with no JWT (verify_jwt = false). The request is accepted only when
// X-Signature is the hex HMAC-SHA256 of the raw body under CLICKUP_WEBHOOK_SECRET (constant-time
// compare); otherwise, or with no secret set, the answer is 401 and nothing is read or written.
//
// Task events: the task is read from ClickUp (GET), its folder resolved to a client, mapped and
// upserted into os_tasks; comment events also read its comments. taskDeleted removes the app row
// unless it is read-only history. Tasks outside the three Goodo spaces are ignored. Each handled
// event is recorded in os_sync_runs (kind webhook). ClickUp is never written to.
//
// OS-017 write-back: an event no newer than our own last write to the task (ClickUp's
// date_updated) is our echo and is ignored ("echo_ignored"). A field with an app change still
// waiting to be sent keeps the app value, so the writer can compare both sides. These writes use the
// service role, which the outbox triggers never queue, so the webhook never starts a write-back.
//
// The answer is 200 as soon as the signature checks out; the work runs in the background
// (EdgeRuntime.waitUntil) so ClickUp does not time out and retry. The event handling itself lives in
// _shared/os-clickup-webhook-event.ts; an event that fails there (a ClickUp rate limit, say) is
// retried by the every-minute clickup-writeback run (US-023).

const enc = new TextEncoder();

export async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two strings (length leak only). */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export async function verifySignature(secret: string | undefined, body: string, header: string | null): Promise<boolean> {
  if (!secret || !header) return false;
  const expected = await hmacHex(secret, body);
  return safeEqual(expected, header.trim().toLowerCase());
}

export interface Deps {
  supabase?: SupabaseLike;
  fetch?: FetchLike;
  /** Tests set false to wait for the work; production hands it to EdgeRuntime.waitUntil. */
  background?: boolean;
  /** Tests replace the rate-limit wait's clock, sleep and randomness. */
  patient?: Omit<PatientOptions, "onWait">;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  // The signature is checked first, so any unsigned request (any method) gets 401.
  const raw = req.method === "POST" ? await req.text() : "";
  const ok = await verifySignature(Deno.env.get("CLICKUP_WEBHOOK_SECRET"), raw, req.headers.get("x-signature"));
  if (!ok) return json({ error: "Unauthorized" }, 401);
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let evt: WebhookEvent;
  try {
    evt = JSON.parse(raw);
  } catch {
    return json({ ok: true, outcome: "ignored" });
  }

  const token = Deno.env.get("CLICKUP_API_TOKEN");
  if (!token && evt.event !== DELETE_EVENT) {
    console.error("clickup.no_token: CLICKUP_API_TOKEN is not set; webhook event not applied.");
    return json({ ok: true, outcome: "ignored", reason: "clickup.no_token" });
  }

  const db: SupabaseLike = deps.supabase ??
    (createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!) as unknown as SupabaseLike);
  // On 429 the reader waits for ClickUp's rate limit to reset and tries again (up to 100 s in all),
  // so a burst of events from a bulk edit is applied instead of waiting for the nightly run. What
  // still fails is retried by the every-minute clickup-writeback run (US-023).
  const waits: number[] = [];
  const reader = patientReader(clickupReader(token ?? "", deps.fetch ?? fetch), { ...deps.patient, onWait: (ms) => waits.push(ms) });
  const work = processEvent(db, reader, evt, new Date().toISOString(), { rateLimitWaits: waits });

  const edge = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (deps.background !== false && edge?.waitUntil) {
    edge.waitUntil(work);
    return json({ ok: true, accepted: true });
  }
  const result = await work;
  return json({ ok: result.outcome !== "failed", ...result });
}

if (!Deno.env.get("CLICKUP_WEBHOOK_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
