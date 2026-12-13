import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireServiceRole } from "../_shared/internal-auth.ts";
import { safeErrorResponse } from "../_shared/safe-error.ts";
import { SYNC_TRIGGER_TIMEOUT_MS } from "../_shared/sync-budget.ts";


export interface Deps {
  createClient?: typeof createClient;
  fetch?: typeof fetch;
}

/** Total time the trigger loop may run before it stops and releases the accounts it did not reach. */
const LOOP_BUDGET_MS = 100_000;
/**
 * Per-account /sync call limit. POST /sync runs Phase 1 inline for up to PHASE_1_BUDGET_MS, so a
 * shorter limit cut healthy syncs off and counted them as failures.
 */
const SYNC_CALL_TIMEOUT_MS = SYNC_TRIGGER_TIMEOUT_MS;
/** /sync/continue calls are fire-and-forget nudges; the queue moves on its own if one is cut off. */
const CONTINUE_CALL_TIMEOUT_MS = 45_000;
/** How soon an account whose trigger failed is retried. */
const RETRY_DELAY_MS = 10 * 60 * 1000;

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  const doFetch = deps.fetch ?? fetch;
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // verify_jwt = false: the Supabase gateway does NOT authenticate this endpoint,
  // so this check is the only gate. pg_cron and function-to-function calls forward
  // the real service-role key. See _shared/internal-auth.ts.
  const authFailure = await requireServiceRole(req);
  if (authFailure) return authFailure;

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = (deps.createClient ?? createClient)(supabaseUrl, serviceKey);

    // Atomically claim accounts due for sync by advancing next_sync_at before processing.
    // Using UPDATE...RETURNING ensures only one concurrent invocation claims each account,
    // preventing duplicate syncs from at-least-once cron delivery.
    // We advance by 6 hours (the minimum sync cadence) as a claim placeholder;
    // the correct next_sync_at is recalculated and written after the sync completes.
    const now = new Date().toISOString();
    const { data: dueAccounts, error: queryError } = await supabase.rpc(
      "claim_due_sync_accounts",
      { cutoff: now }
    );

    // Fallback: if the RPC isn't available, use a raw query approach via the REST API
    // (the rpc call above requires a matching Postgres function; see migration notes).
    // As an inline alternative that works with the JS client, we use two steps but
    // guard with a unique constraint / advisory lock pattern via a direct SQL approach:
    // We fetch then immediately UPDATE with a WHERE next_sync_at = <fetched value> to
    // simulate CAS (compare-and-swap). However, the cleanest production path is the RPC.
    // For now, if the RPC fails (function not found), fall through to the legacy path with a warning.
    if (queryError && queryError.code !== "PGRST202") {
      console.error("Error claiming accounts:", queryError);
      return new Response(JSON.stringify({ error: queryError.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // If RPC not found, fall back to atomic UPDATE via raw SQL through supabase-js
    let claimedAccounts = dueAccounts;
    if (queryError?.code === "PGRST202") {
      console.warn("claim_due_sync_accounts RPC not found, using inline UPDATE...RETURNING");
      // 6 hours in the future as a safe claim window (minimum sync cadence)
      const claimUntil = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
      const { data: updated, error: updateError } = await supabase
        .from("ad_accounts")
        .update({ next_sync_at: claimUntil })
        .neq("sync_frequency", "manual")
        .eq("is_active", true)
        .or(`next_sync_at.is.null,next_sync_at.lte.${now}`)
        .select("id, name, sync_frequency, sync_hour, sync_timezone, next_sync_at, last_synced_at");
      if (updateError) {
        console.error("Error claiming accounts via UPDATE:", updateError);
        return new Response(JSON.stringify({ error: updateError.message }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      claimedAccounts = updated;
    }

    // ── Queue heartbeat: advance stalled sync queue even when no accounts are scheduled ──
    // When no accounts are due, check if there are queued sync_logs waiting. If so, fire
    // /sync/continue to advance the queue past the inter-account cooldown gap.
    if (!claimedAccounts || claimedAccounts.length === 0) {
      const { data: queuedSyncs } = await supabase
        .from("sync_logs")
        .select("id")
        .in("status", ["queued", "running"])
        .limit(1);

      if (queuedSyncs?.length) {
        console.log("No accounts due — advancing stalled sync queue via /continue");
        try {
          await doFetch(`${supabaseUrl}/functions/v1/sync/continue`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${serviceKey}` },
            body: JSON.stringify({ source: "scheduled-sync-heartbeat" }),
            signal: AbortSignal.timeout(CONTINUE_CALL_TIMEOUT_MS),
          });
        } catch (e) {
          console.warn("Queue heartbeat continue failed (non-fatal):", e);
        }
        return new Response(JSON.stringify({ triggered: 0, message: "No accounts due — queue heartbeat fired" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ triggered: 0, message: "No accounts due for sync" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const triggered: string[] = [];

    // Fix #1 (2026-07-21): choose sync_scope per account. Routine scheduled runs
    // use the LIGHT daily scope [4,5] (rolling recent daily metrics + rollup, with
    // Phase-4 auto-create catching any new spending ads) instead of a full
    // campaign/creative re-pull every cycle — the "one long pass, then small daily
    // updates" model. Escalate to full [1-5] only when the account isn't backfilled
    // yet, or its last full refresh is stale (so metadata still refreshes ~daily).
    const FULL_REFRESH_HOURS = 20;
    const claimedIds = (claimedAccounts as Array<{ id: string }>).map((a) => a.id);
    const scopeById = new Map<string, string>();
    const { data: scopeRows } = await supabase
      .from("ad_accounts")
      .select("id, daily_backfilled_since, last_full_sync_at")
      .in("id", claimedIds);
    const nowMs = Date.now();
    for (const r of (scopeRows || [])) {
      const backfilled = !!r.daily_backfilled_since;
      const fullAgeHours = r.last_full_sync_at
        ? (nowMs - new Date(r.last_full_sync_at).getTime()) / 3_600_000
        : Infinity;
      scopeById.set(r.id, (!backfilled || fullAgeHours > FULL_REFRESH_HOURS) ? "full" : "daily");
    }

    // The claim above pushed every due account's next_sync_at out. If a trigger fails, or the loop
    // runs out of time, that placeholder would strand the account until it expires, so every
    // failure path gives the account back to the cron (due again after a short delay).
    const releaseClaim = async (accountId: string, delayMs: number) => {
      const { error } = await supabase
        .from("ad_accounts")
        .update({ next_sync_at: new Date(Date.now() + delayMs).toISOString() })
        .eq("id", accountId);
      if (error) console.error(`Could not release claim for account_id=${accountId}:`, error.message);
    };
    // True when the account has a sync running or waiting in the queue. A read error counts as
    // false, so the account is retried rather than skipped.
    const hasActiveSync = async (accountId: string): Promise<boolean> => {
      const { data, error } = await supabase
        .from("sync_logs")
        .select("id")
        .eq("account_id", accountId)
        .in("status", ["running", "queued"])
        .limit(1);
      if (error) {
        console.error(`Could not check active syncs for account_id=${accountId}:`, error.message);
        return false;
      }
      return Array.isArray(data) && data.length > 0;
    };
    // The trigger worked: move next_sync_at to the account's next slot.
    const scheduleNext = async (account: { id: string; name: string; sync_frequency: string; sync_hour: number; sync_timezone: string }) => {
      // Calculate next_sync_at based on frequency (DST-aware)
      const nextSync = calculateNextSync(account.sync_frequency, account.sync_hour, account.sync_timezone);
      const { error: nextErr } = await supabase
        .from("ad_accounts")
        .update({ next_sync_at: nextSync.toISOString() })
        .eq("id", account.id);
      if (nextErr) console.error(`Could not write next_sync_at for account_id=${account.id}:`, nextErr.message);
      triggered.push(account.id);
      console.log(`Triggered sync for ${account.name}, next at ${nextSync.toISOString()}`);
    };
    const loopStart = Date.now();
    const released: string[] = [];

    for (const account of claimedAccounts) {
      if (Date.now() - loopStart > LOOP_BUDGET_MS) {
        // Out of time: hand the untouched accounts back for the next cycle (due now).
        await releaseClaim(account.id, 0);
        released.push(account.id);
        continue;
      }
      try {
        // Trigger sync via the existing sync edge function using the service role key
        // so the child invocation has the correct privilege level.
        let syncResp: Response;
        try {
          syncResp = await doFetch(`${supabaseUrl}/functions/v1/sync`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${serviceKey}`,
            },
            body: JSON.stringify({
              account_id: account.id,
              sync_type: "scheduled",
              sync_scope: scopeById.get(account.id) || "full",
            }),
            signal: AbortSignal.timeout(SYNC_CALL_TIMEOUT_MS),
          });
        } catch (e) {
          // We stopped waiting, but /sync keeps running on its side. If it enqueued the account,
          // the trigger worked: releasing the claim here caused "already syncing" failures and a
          // second, redundant queued sync ten minutes later.
          if (isTimeout(e) && await hasActiveSync(account.id)) {
            console.warn(`/sync did not answer in time for account_id=${account.id}, but its sync is running or queued`);
            await scheduleNext(account);
            continue;
          }
          throw e;
        }

        if (!syncResp.ok) {
          const errText = await syncResp.text();
          console.error(`Failed to trigger sync for account_id=${account.id} name=${account.name}: ${errText}`);
          await releaseClaim(account.id, RETRY_DELAY_MS);
          released.push(account.id);
          continue;
        }

        // A 200 from /sync does NOT guarantee a sync was actually enqueued: when the
        // sync_logs INSERT is rejected (e.g. a sync_type the check constraint doesn't
        // allow) /sync swallows the error and still returns 200 with
        // {"message":"All requested accounts already syncing"} and no `started` rows.
        // Treat "nothing started" as a failed trigger so we DO NOT advance next_sync_at
        // a full cadence forward — otherwise the account looks scheduled while
        // last_synced_at silently rots (this caused a 14-day outage starting 2026-06-09).
        const syncBody = await syncResp.json().catch(() => ({}));
        const started = Array.isArray(syncBody?.started) ? syncBody.started : [];
        // "Already syncing" is fine when that sync really exists (for example one this cron
        // started last time whose reply we did not wait for). Only nothing at all is a failure.
        if (started.length === 0 && await hasActiveSync(account.id)) {
          console.log(`Account ${account.name} already has a running or queued sync; counted as triggered`);
          await scheduleNext(account);
          continue;
        }
        if (started.length === 0) {
          console.error(
            `/sync accepted but enqueued nothing for account_id=${account.id} name=${account.name}: ${JSON.stringify(syncBody)} — retrying next cycle`,
          );
          // Park next_sync_at a few minutes out (not a full cadence) so the cron
          // retries promptly instead of waiting the whole sync_frequency window.
          await releaseClaim(account.id, RETRY_DELAY_MS);
          released.push(account.id);
          continue;
        }

        await scheduleNext(account);
      } catch (e) {
        console.error(`Error processing account_id=${account.id} name=${account.name}:`, e);
        await releaseClaim(account.id, RETRY_DELAY_MS);
        released.push(account.id);
      }
    }

    // After triggering scheduled accounts, also fire /continue to advance any queued jobs. Skipped
    // when the loop already used its budget (a long inline /sync), so this function stays inside
    // the platform's wall-clock limit; the sync chain and the next cron tick keep the queue moving.
    if (Date.now() - loopStart <= LOOP_BUDGET_MS) {
      try {
        await doFetch(`${supabaseUrl}/functions/v1/sync/continue`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${serviceKey}` },
          body: JSON.stringify({ source: "scheduled-sync-post-trigger" }),
          signal: AbortSignal.timeout(CONTINUE_CALL_TIMEOUT_MS),
        });
      } catch (_) { /* non-fatal */ }
    }

    return new Response(
      JSON.stringify({ triggered: triggered.length, accounts: triggered, released }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    return safeErrorResponse(e, corsHeaders, { context: "scheduled-sync error" });
  }
}

/** An AbortSignal.timeout firing surfaces as a TimeoutError (or AbortError on some runtimes). */
function isTimeout(e: unknown): boolean {
  const name = (e as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

// Tests import the handler with SCHEDULED_SYNC_NO_SERVE set.
if (!Deno.env.get("SCHEDULED_SYNC_NO_SERVE")) {
  serve((req) => handler(req));
}

/**
 * DST-aware next sync calculation using Intl.DateTimeFormat
 * instead of hardcoded UTC offsets.
 */
function calculateNextSync(frequency: string, hour: number, timezone: string): Date {
  const now = new Date();

  switch (frequency) {
    case "6h": {
      return new Date(now.getTime() + 6 * 60 * 60 * 1000);
    }
    case "12h": {
      return new Date(now.getTime() + 12 * 60 * 60 * 1000);
    }
    case "daily": {
      // Use Intl to get the current offset for the timezone (handles DST)
      const targetUtcHour = getUtcHourForTimezone(hour, timezone, now);

      // Start with tomorrow
      const tomorrow = new Date(now);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      tomorrow.setUTCHours(targetUtcHour, 0, 0, 0);

      // If the computed time is in the past (edge case near midnight), add a day
      if (tomorrow.getTime() <= now.getTime()) {
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      }
      return tomorrow;
    }
    default:
      return new Date(now.getTime() + 24 * 60 * 60 * 1000);
  }
}

/**
 * Converts a local hour in a given timezone to UTC hour,
 * accounting for DST using Intl.DateTimeFormat.
 */
function getUtcHourForTimezone(localHour: number, timezone: string, referenceDate: Date): number {
  try {
    // Get the timezone offset by formatting a date in the target timezone
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      hourCycle: "h23",
    });

    // Get current hour in the target timezone
    const parts = formatter.formatToParts(referenceDate);
    const tzHour = parseInt(parts.find(p => p.type === "hour")?.value || "0");

    // Compute offset: UTC hour = reference UTC hour, TZ hour = tzHour
    const utcHour = referenceDate.getUTCHours();
    const offset = tzHour - utcHour; // positive = ahead of UTC

    // Convert desired local hour to UTC
    const targetUtcHour = ((localHour - offset) % 24 + 24) % 24;
    return targetUtcHour;
  } catch {
    // Fallback: assume UTC if timezone is invalid
    console.warn(`Invalid timezone "${timezone}", falling back to UTC`);
    return localHour;
  }
}
