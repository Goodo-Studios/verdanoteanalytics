// Tests for scheduled-sync: a failed trigger gives the account back instead of stranding it.
//
//   deno test -A supabase/functions/scheduled-sync/index.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fakeCreateClient, fakeSupabase, withEnv } from "../_shared/fake-supabase.ts";
import { PHASE_1_BUDGET_MS, SYNC_TRIGGER_TIMEOUT_MS } from "../_shared/sync-budget.ts";

Deno.env.set("SCHEDULED_SYNC_NO_SERVE", "1");
const { handler } = await import("./index.ts");

const KEY = "service-key-for-tests";
const ENV = { SUPABASE_URL: "http://localhost", SUPABASE_SERVICE_ROLE_KEY: KEY };

const acct = (id: string) => ({ id, name: id, sync_frequency: "daily", sync_hour: 3, sync_timezone: "UTC" });

async function run(
  accounts: unknown[],
  fetchStub: (url: string, init?: RequestInit) => Response | Promise<Response>,
  /** Rows the active-sync check (sync_logs, running or queued, for the account) sees. */
  activeSyncs: unknown[] = [],
) {
  const db = fakeSupabase({
    rpc: { claim_due_sync_accounts: accounts },
    tables: {
      ad_accounts: accounts.map((a) => ({ id: (a as { id: string }).id, daily_backfilled_since: "2026-01-01", last_full_sync_at: new Date().toISOString() })),
      sync_logs: activeSyncs,
    },
  });
  const { createClient } = fakeCreateClient(db);
  let body: Record<string, unknown> = {};
  await withEnv(ENV, async () => {
    const res = await handler(
      new Request("http://x/scheduled-sync", { method: "POST", headers: { authorization: `Bearer ${KEY}` } }),
      // deno-lint-ignore no-explicit-any
      { createClient, fetch: ((u: string, i?: RequestInit) => Promise.resolve(fetchStub(u, i))) as any },
    );
    body = await res.json();
  });
  return { db, body };
}

const nextSyncWrites = (db: ReturnType<typeof fakeSupabase>) =>
  db.writes().filter((o) => o.table === "ad_accounts").map((o) => ({
    id: o.filters.find(([m, c]) => m === "eq" && c === "id")?.[2],
    at: (o.payload as { next_sync_at: string }).next_sync_at,
  }));

Deno.test("a /sync that errors releases that account and the loop still reaches the next one", async () => {
  const { db, body } = await run([acct("a1"), acct("a2")], (url, init) => {
    if (url.endsWith("/sync/continue")) return new Response("{}");
    const id = JSON.parse(String(init?.body)).account_id;
    return id === "a1" ? new Response("boom", { status: 500 }) : new Response(JSON.stringify({ started: [{ id: "log" }] }));
  });
  assertEquals(body.triggered, 1);
  assertEquals(body.accounts, ["a2"]);
  assertEquals(body.released, ["a1"]);
  const writes = nextSyncWrites(db);
  // a1 is due again within minutes, not 6 hours.
  const a1 = writes.find((w) => w.id === "a1")!;
  assertEquals(new Date(a1.at).getTime() - Date.now() < 15 * 60 * 1000, true);
});

Deno.test("a /sync call that times out with no sync for the account releases it", async () => {
  const { body } = await run([acct("a1")], (url) => {
    if (url.endsWith("/sync/continue")) return new Response("{}");
    throw new DOMException("timed out", "TimeoutError");
  });
  assertEquals(body.triggered, 0);
  assertEquals(body.released, ["a1"]);
});

Deno.test("nothing enqueued and no sync for the account counts as a failed trigger and is released", async () => {
  const { body } = await run([acct("a1")], (url) =>
    url.endsWith("/sync/continue") ? new Response("{}") : new Response(JSON.stringify({ message: "All requested accounts already syncing" }))
  );
  assertEquals(body.triggered, 0);
  assertEquals(body.released, ["a1"]);
});

Deno.test("a /sync call that times out while its sync is running counts as triggered, not released", async () => {
  // POST /sync runs Phase 1 inline; we stopped waiting but the sync is there.
  const { db, body } = await run([acct("a1")], (url) => {
    if (url.endsWith("/sync/continue")) return new Response("{}");
    throw new DOMException("timed out", "TimeoutError");
  }, [{ id: "log-1" }]);
  assertEquals(body.triggered, 1);
  assertEquals(body.released, []);
  // The active-sync check looked at this account's running or queued syncs.
  const check = db.ops.find((o) => o.table === "sync_logs" && o.verb === "select")!;
  assertEquals(check.filters.find(([m, c]) => m === "eq" && c === "account_id")?.[2], "a1");
  assertEquals(check.filters.find(([m, c]) => m === "in" && c === "status")?.[2], ["running", "queued"]);
  // next_sync_at moves to the next daily slot, not a 10 minute retry.
  const a1 = nextSyncWrites(db).find((w) => w.id === "a1")!;
  assert(new Date(a1.at).getTime() - Date.now() > 15 * 60 * 1000);
});

Deno.test("an 'already syncing' reply for an account with a queued sync counts as triggered", async () => {
  const { body } = await run([acct("a1")], (url) =>
    url.endsWith("/sync/continue") ? new Response("{}") : new Response(JSON.stringify({ message: "All requested accounts already syncing" }))
  , [{ id: "log-1" }]);
  assertEquals(body.triggered, 1);
  assertEquals(body.released, []);
});

Deno.test("the /sync wait is longer than the Phase 1 budget /sync runs inline", async () => {
  assert(SYNC_TRIGGER_TIMEOUT_MS > PHASE_1_BUDGET_MS + 20_000);
  const sched = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(sched.includes("const SYNC_CALL_TIMEOUT_MS = SYNC_TRIGGER_TIMEOUT_MS;"));
  const sync = await Deno.readTextFile(new URL("../sync/index.ts", import.meta.url));
  assert(sync.includes('import { PHASE_1_BUDGET_MS } from "../_shared/sync-budget.ts";'), "sync uses the shared Phase 1 budget");
  assert(!/const PHASE_1_BUDGET_MS\s*=/.test(sync), "sync must not keep its own copy");
});
