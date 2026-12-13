// Audit 2026-12: database write failures in Phase 1 and Phase 4 went only to console.error, so a
// sync whose creatives upsert, metadata RPC or auto-create failed still ended "completed" while
// daily metrics for those ads were dropped. They now land in ctx.apiErrors, which decides
// completed vs completed_with_errors. Also: a Phase 4 resume at chunk 0 is a resume.
//
//   deno test -A supabase/functions/sync/db-errors.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.env.set("SYNC_NO_SERVE", "1");
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fake-service-role");

const mod = await import("./index.ts");
const src = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("recordSyncError puts the failure where the final status is decided", () => {
  const ctx = { apiErrors: [] as { timestamp: string; message: string }[] };
  mod.recordSyncError(ctx, "Phase 1: creatives upsert failed for 3 ads: boom");
  assertEquals(ctx.apiErrors.length, 1);
  assertEquals(ctx.apiErrors[0].message, "Phase 1: creatives upsert failed for 3 ads: boom");
  assertEquals(mod.countRealErrors(ctx.apiErrors), 1, "it is a real error, so the sync ends completed_with_errors");
});

Deno.test("Phase 1 upsert, metadata RPC and Phase 4 auto-create failures are recorded, not only logged", () => {
  for (const old of ['console.error("Phase 1 upsert error:"', 'console.error("Phase 1 metadata RPC error:"', "console.error(`Auto-create creatives error:"]) {
    assert(!src.includes(old), `still only logged: ${old}`);
  }
  for (const now of ["Phase 1: creatives upsert failed", "Phase 1: creative metadata update failed", "Phase 4: auto-create of"]) {
    assert(src.includes("recordSyncError(ctx, `" + now), `${now} must go through recordSyncError`);
  }
});

Deno.test("a saved Phase 4 offset of 0 is a resume; no offset is a fresh start", () => {
  assertEquals(mod.isPhase4Resume({ daily_chunk_offset: 0 }), true);
  assertEquals(mod.isPhase4Resume({ daily_chunk_offset: 3 }), true);
  assertEquals(mod.isPhase4Resume({ daily_chunk_offset: null }), false, "phase 5 clears it to null");
  assertEquals(mod.isPhase4Resume({}), false);
  assert(src.includes("if (!isPhase4Resume(state)) {"), "Phase 4 decides fresh vs resume with isPhase4Resume");
  assert(!src.includes("if (!state.daily_chunk_offset)"), "the falsy check is gone");
});
