// What to do with a creative whose analysis threw an error.
//
// claim_creatives_for_analysis counts one attempt per claim (creatives.analysis_attempts)
// and the row it returns already carries the new count. An error on attempt 1 or 2 puts
// the row back to 'pending' so the next cron run retries it. An error on the last attempt
// marks it 'failed'. Either way the reason is kept in creatives.analysis_error so the
// creatives table and detail view can show why.

export const MAX_ANALYSIS_ATTEMPTS = 3;
const MAX_REASON_CHARS = 300;

export interface AnalysisErrorOutcome {
  analysis_status: "pending" | "failed";
  analysis_error: string;
}

export function reasonFromError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const oneLine = raw.replace(/\s+/g, " ").trim() || "Unknown error";
  return oneLine.length > MAX_REASON_CHARS ? `${oneLine.slice(0, MAX_REASON_CHARS - 1)}…` : oneLine;
}

export function outcomeAfterError(attempts: number | null | undefined, e: unknown): AnalysisErrorOutcome {
  const used = Number(attempts ?? 0);
  return {
    analysis_status: used >= MAX_ANALYSIS_ATTEMPTS ? "failed" : "pending",
    analysis_error: reasonFromError(e),
  };
}
