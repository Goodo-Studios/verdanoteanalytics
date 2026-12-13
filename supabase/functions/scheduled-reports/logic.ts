// Pure and small DB helpers for scheduled-reports, kept out of index.ts (which serves on import)
// so they can be tested.

export interface DateWindow {
  start: string;
  end: string;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const daysBefore = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - n));

/**
 * The report covers the last `days` FULL days: today is excluded because its data is partial, so
 * the window ends yesterday and starts days - 1 before that. The prior period is the same length
 * and ends the day before the current one starts. Same rule as send-digest's digestWindows. The
 * old window ran from now - days through today, which was days + 1 days including a partial one.
 */
export function reportWindows(now: Date, days: number): { current: DateWindow; prior: DateWindow } {
  const n = Math.max(1, Math.floor(days));
  return {
    current: { start: isoDay(daysBefore(now, n)), end: isoDay(daysBefore(now, 1)) },
    prior: { start: isoDay(daysBefore(now, 2 * n)), end: isoDay(daysBefore(now, n + 1)) },
  };
}

export interface ScheduleOutcome {
  generated: string[];
  skipped: string[];
  failed: { schedule: string; error: string }[];
}

/**
 * Runs each schedule on its own. One schedule's error (for example one account's database read)
 * is recorded and the rest still run; it used to abort every later schedule of the cadence.
 * `run` returns "generated", "skipped" or null (not due).
 */
export async function runSchedules<T>(
  schedules: T[],
  keyOf: (s: T) => string,
  run: (s: T) => Promise<"generated" | "skipped" | null>,
): Promise<ScheduleOutcome> {
  const out: ScheduleOutcome = { generated: [], skipped: [], failed: [] };
  for (const s of schedules) {
    const key = keyOf(s);
    try {
      const r = await run(s);
      if (r === "generated") out.generated.push(key);
      else if (r === "skipped") out.skipped.push(key);
    } catch (e) {
      const error = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
      console.error(`Scheduled report failed for ${key}:`, error);
      out.failed.push({ schedule: key, error });
    }
  }
  return out;
}

/** 200 when every due schedule ran, 207 when some failed, 500 when every attempted one failed. */
export function outcomeStatus(o: ScheduleOutcome): number {
  if (o.failed.length === 0) return 200;
  return o.generated.length + o.skipped.length > 0 ? 207 : 500;
}

// deno-lint-ignore no-explicit-any
type Db = any;

/**
 * True when a report with this name already exists for the account and date range. A forced
 * rerun (recovery after a failure) uses it so schedules that already posted are not posted to
 * Slack again. Only reports saved to the app (deliver_to_app) can be found this way.
 */
export async function reportExists(supabase: Db, accountId: string, reportName: string, window: DateWindow): Promise<boolean> {
  const { data, error } = await supabase.from("reports").select("id")
    .eq("account_id", accountId)
    .eq("report_name", reportName)
    .eq("date_range_start", window.start)
    .eq("date_range_end", window.end)
    .limit(1);
  if (error) throw new Error(`reports read failed: ${error.message}`);
  return Array.isArray(data) && data.length > 0;
}
