/**
 * The database side of the roster bulk actions (US-034).
 *
 * - addToBrand reads who is already on the client, inserts only the rest at
 *   the first stage, and reports the skipped count (so the unique person and
 *   client rule is never hit).
 * - bulkMarkDoNotUse is one update per chunk of ids, and returns only the ids
 *   the database read back.
 * The row rules that keep these staff-only are in
 * supabase/tests/dashboard_creators_page_test.sql and dashboard_actors_page_test.sql.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Op = [string, unknown[]];
interface Call { table: string; ops: Op[] }
const calls: Call[] = [];
let respond: (c: Call) => { data: unknown; error: { message: string } | null } = () => ({ data: [], error: null });

function builder(table: string) {
  const call: Call = { table, ops: [] };
  calls.push(call);
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "insert", "update", "delete", "eq", "in", "order", "range"]) {
    chain[m] = (...args: unknown[]) => {
      call.ops.push([m, args]);
      return chain;
    };
  }
  chain.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(respond(call)).then(ok, bad);
  return chain;
}

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/features/dashboard/api", () => {
  class DashboardError extends Error {
    code?: string;
    constructor(e: { message: string; code?: string }) {
      super(e.message);
      this.code = e.code;
    }
  }
  return {
    DashboardError,
    db: { from: (t: string) => builder(t) },
    unwrap: async (p: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
      const r = await p;
      if (r.error) throw new DashboardError(r.error);
      return r.data ?? [];
    },
    unwrapOne: async () => null,
  };
});

import { addToBrand, bulkMarkDoNotUse } from "@/features/dashboard/rosterApi";

const op = (c: Call, name: string) => c.ops.find(([m]) => m === name)?.[1];

beforeEach(() => {
  calls.length = 0;
  respond = () => ({ data: [], error: null });
});

describe("addToBrand", () => {
  it("adds creators to the client's pipeline, skipping the ones already there", async () => {
    respond = (c) =>
      op(c, "insert") ? { data: [{ id: "n1" }, { id: "n2" }], error: null } : { data: [{ creator_id: "c2" }], error: null };
    const r = await addToBrand("creator", "osmo", ["c1", "c2", "c3", "c1"]);
    expect(r).toEqual({ added: 2, skipped: 1 });
    const [read, write] = calls;
    expect(read.table).toBe("creator_assignments");
    expect(op(read, "eq")).toEqual(["client_slug", "osmo"]);
    expect(op(read, "in")).toEqual(["creator_id", ["c1", "c2", "c3"]]);
    expect(write.table).toBe("creator_assignments");
    expect(op(write, "insert")).toEqual([[
      { creator_id: "c1", client_slug: "osmo", stage: "sourced" },
      { creator_id: "c3", client_slug: "osmo", stage: "sourced" },
    ]]);
  });

  it("adds actors to casting and writes nothing when all are already cast", async () => {
    respond = () => ({ data: [{ actor_id: "a1" }], error: null });
    expect(await addToBrand("actor", "osmo", ["a1"])).toEqual({ added: 0, skipped: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe("actor_assignments");
    expect(op(calls[0], "in")).toEqual(["actor_id", ["a1"]]);
  });

  it("reads and writes long selections in chunks", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `c${i}`);
    respond = (c) => (op(c, "insert") ? { data: [], error: null } : { data: [], error: null });
    expect(await addToBrand("creator", "osmo", ids)).toEqual({ added: 150, skipped: 0 });
    const reads = calls.filter((c) => !op(c, "insert"));
    const writes = calls.filter((c) => op(c, "insert"));
    expect(reads.map((c) => (op(c, "in")![1] as string[]).length)).toEqual([100, 50]);
    expect(writes.map((c) => (op(c, "insert")![0] as unknown[]).length)).toEqual([100, 50]);
  });

  it("raises a database error instead of reporting success", async () => {
    respond = (c) => (op(c, "insert") ? { data: null, error: { message: "permission denied" } } : { data: [], error: null });
    await expect(addToBrand("creator", "osmo", ["c1"])).rejects.toThrow("permission denied");
  });
});

describe("bulkMarkDoNotUse", () => {
  it("flags every id in one update and returns what the database read back", async () => {
    respond = () => ({ data: [{ id: "c1" }], error: null });
    const done = await bulkMarkDoNotUse("creator", ["c1", "c2"]);
    expect(done).toEqual(["c1"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe("dashboard_creators");
    const patch = op(calls[0], "update")![0] as Record<string, unknown>;
    expect(patch.do_not_use_again).toBe(true);
    expect(typeof patch.updated_at).toBe("string");
    expect(op(calls[0], "in")).toEqual(["id", ["c1", "c2"]]);
    expect(op(calls[0], "select")).toEqual(["id"]);
  });

  it("writes the actors table for actors", async () => {
    await bulkMarkDoNotUse("actor", ["a1"]);
    expect(calls[0].table).toBe("actors");
  });
});
