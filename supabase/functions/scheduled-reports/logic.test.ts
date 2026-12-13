// Tests for scheduled-reports/logic.ts (audit 2026-12).
//   * The report covers the last N full days (today excluded), the prior period is the N days
//     just before, the same rule as send-digest.
//   * One schedule's error is recorded and the rest still run; the status shows partial failure.
//   * A forced rerun finds a report that already exists for the account, name and date range.
//
//   deno test -A supabase/functions/scheduled-reports/logic.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fakeSupabase } from "../_shared/fake-supabase.ts";
import { digestWindows } from "../send-digest/digest-math.ts";
import { outcomeStatus, reportExists, reportWindows, runSchedules } from "./logic.ts";

const dayCount = (w: { start: string; end: string }) => (Date.parse(w.end) - Date.parse(w.start)) / 86_400_000 + 1;

Deno.test("a weekly report covers the last 7 full days, matching send-digest", () => {
  const now = new Date("2026-11-16T09:00:00Z"); // a Monday, mid-day: today is partial
  const w = reportWindows(now, 7);
  assertEquals(w.current, { start: "2026-11-09", end: "2026-11-15" });
  assertEquals(w.prior, { start: "2026-11-02", end: "2026-11-08" });
  const digest = digestWindows(now);
  assertEquals(w.current, digest.thisWeek);
  assertEquals(w.prior, digest.lastWeek);
});

Deno.test("both periods are exactly N days and the prior ends the day before the current starts", () => {
  for (const days of [1, 7, 14, 30]) {
    const w = reportWindows(new Date("2026-03-01T23:59:00Z"), days);
    assertEquals(dayCount(w.current), days, `current period for ${days}`);
    assertEquals(dayCount(w.prior), days, `prior period for ${days}`);
    assertEquals(Date.parse(w.current.start) - Date.parse(w.prior.end), 86_400_000);
    assertEquals(w.current.end, "2026-02-28", "today is never included");
  }
});

Deno.test("one schedule's error is recorded and the later schedules still run", async () => {
  const ran: string[] = [];
  const out = await runSchedules(["a1", "a2", "a3", "a4"], (s) => s, (s) => {
    ran.push(s);
    if (s === "a2") return Promise.reject({ message: "relation creative_daily_metrics timed out" });
    if (s === "a3") return Promise.resolve(null); // not due
    if (s === "a4") return Promise.resolve("skipped" as const);
    return Promise.resolve("generated" as const);
  });
  assertEquals(ran, ["a1", "a2", "a3", "a4"]);
  assertEquals(out.generated, ["a1"]);
  assertEquals(out.skipped, ["a4"]);
  assertEquals(out.failed, [{ schedule: "a2", error: "relation creative_daily_metrics timed out" }]);
  assertEquals(outcomeStatus(out), 207, "a partial failure is not reported as a clean 200");
});

Deno.test("status: 200 when nothing failed, 500 when every attempted schedule failed", () => {
  assertEquals(outcomeStatus({ generated: ["a"], skipped: [], failed: [] }), 200);
  assertEquals(outcomeStatus({ generated: [], skipped: [], failed: [] }), 200);
  assertEquals(outcomeStatus({ generated: [], skipped: [], failed: [{ schedule: "a", error: "x" }] }), 500);
});

Deno.test("reportExists matches the account, report name and both ends of the date range", async () => {
  const db = fakeSupabase({ tables: { reports: [{ id: "r1" }] } });
  const window = { start: "2026-11-09", end: "2026-11-15" };
  assert(await reportExists(db.client, "act_1", "Weekly Report - Acme", window));
  const op = db.ops.find((o) => o.table === "reports")!;
  assertEquals(op.verb, "select");
  assertEquals(op.filters, [
    ["eq", "account_id", "act_1"],
    ["eq", "report_name", "Weekly Report - Acme"],
    ["eq", "date_range_start", "2026-11-09"],
    ["eq", "date_range_end", "2026-11-15"],
  ]);
  const empty = fakeSupabase({ tables: { reports: [] } });
  assertEquals(await reportExists(empty.client, "act_1", "Weekly Report - Acme", window), false);
});

Deno.test("scheduled-reports uses the helpers: full-day windows, per-schedule isolation, rerun dedupe", async () => {
  const src = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(src.includes("reportWindows(now, dateRangeDays)"));
  assert(src.includes("await runSchedules("));
  assert(src.includes("force && await reportExists("));
  assert(src.includes("status: outcomeStatus(outcome)"));
  assert(!src.includes("startDate.setDate(startDate.getDate() - dateRangeDays)"), "the 8-day window is gone");
});
