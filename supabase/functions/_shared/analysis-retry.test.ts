// Deno edge tests are manual (not in CI vitest). Run with:
//   deno test -A supabase/functions/_shared/analysis-retry.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MAX_ANALYSIS_ATTEMPTS, outcomeAfterError, reasonFromError } from "./analysis-retry.ts";

Deno.test("first and second failures go back to pending with the reason kept", () => {
  assertEquals(outcomeAfterError(1, new Error("boom")), { analysis_status: "pending", analysis_error: "boom" });
  assertEquals(outcomeAfterError(2, new Error("boom")).analysis_status, "pending");
});

Deno.test("the third failure marks the ad failed", () => {
  assertEquals(MAX_ANALYSIS_ATTEMPTS, 3);
  assertEquals(outcomeAfterError(3, new Error("OpenRouter 500")).analysis_status, "failed");
  assertEquals(outcomeAfterError(5, "x").analysis_status, "failed");
});

Deno.test("missing attempts count is treated as a first attempt", () => {
  assertEquals(outcomeAfterError(null, "x").analysis_status, "pending");
});

Deno.test("reason is one line and capped", () => {
  assertEquals(reasonFromError(new Error("a\n  b")), "a b");
  assertEquals(reasonFromError("x".repeat(500)).length, 300);
  assertEquals(reasonFromError(new Error("  ")), "Unknown error");
});
