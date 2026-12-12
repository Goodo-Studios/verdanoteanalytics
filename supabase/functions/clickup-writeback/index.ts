import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireServiceRole } from "../_shared/internal-auth.ts";
import type { FetchLike, SupabaseLike } from "../_shared/os-clickup-sync.ts";
import { clickupReader } from "../_shared/os-clickup-sync.ts";
import { runWriteback } from "../_shared/os-clickup-writeback.ts";
import { refreshFailedWebhookTasks, type RetryCounts } from "../_shared/os-clickup-webhook-event.ts";

// App -> ClickUp write-back worker (Goodo OS story OS-017).
//
// Service role only (pg_cron every minute in production, or a builder by hand with the service
// role key). Each call sends the due rows of os_clickup_outbox; see _shared/os-clickup-writeback.ts.
//
// Off by default: unless CLICKUP_WRITEBACK_ENABLED=true and the task's list is in
// CLICKUP_WRITEBACK_LIST_IDS (and the staging write guard allows it), rows are marked held and
// ClickUp is not called. Every run records what it saw in os_clickup_writeback_state.
//
// US-023, the other direction: after the writes, the same run re-reads (GET only) up to 10 ClickUp
// tasks whose last webhook event failed, usually a ClickUp rate limit during a burst of changes, so
// a change made in ClickUp reaches the app within a couple of minutes instead of the next night.
// This part runs whenever CLICKUP_API_TOKEN is set, write-back on or off, and is skipped when the
// writes just hit the rate limit. Its counts are in the answer as `refresh`.

export interface Deps {
  supabase?: SupabaseLike;
  fetch?: FetchLike;
  env?: (name: string) => string | undefined;
  now?: () => string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const denied = await requireServiceRole(req);
  if (denied) return denied;
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const db: SupabaseLike = deps.supabase ??
    (createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!) as unknown as SupabaseLike);
  try {
    const env = deps.env ?? ((name: string) => Deno.env.get(name));
    const fetchFn = deps.fetch ?? fetch;
    const nowIso = deps.now ? deps.now() : new Date().toISOString();
    const counts = await runWriteback(db, env, fetchFn, nowIso);
    const token = env("CLICKUP_API_TOKEN");
    let refresh: RetryCounts | { skipped: string } = { skipped: "no ClickUp token" };
    if (token && counts.rateLimited) refresh = { skipped: "ClickUp rate limit" };
    else if (token) {
      try {
        refresh = await refreshFailedWebhookTasks(db, clickupReader(token, fetchFn), nowIso);
      } catch (err) {
        console.error("clickup-writeback refresh error:", err instanceof Error ? err.message : err);
        refresh = { skipped: "refresh failed" };
      }
    }
    return json({ ok: true, ...counts, refresh });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("clickup-writeback error:", msg);
    return json({ ok: false, error: msg }, 500);
  }
}

if (!Deno.env.get("CLICKUP_WRITEBACK_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
