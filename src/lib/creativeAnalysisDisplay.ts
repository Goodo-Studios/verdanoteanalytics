/** How the Creatives table and the detail view show an ad's analysis status and video length. */

export type AnalysisTone = "neutral" | "progress" | "good" | "bad";

export interface AnalysisStatusInfo {
  label: string;
  tone: AnalysisTone;
  /** Hover text: the failure reason for a failed ad. */
  title?: string;
}

/**
 * Status stored on creatives.analysis_status. 'done' is what analyze-creative writes;
 * 'analyzed' is accepted too because older code paths used it. An unknown or empty status
 * shows nothing rather than a guess.
 */
export function analysisStatusInfo(
  status: string | null | undefined,
  error?: string | null,
): AnalysisStatusInfo | null {
  switch (status) {
    case "pending":
      return { label: "Pending", tone: "neutral", title: "Waiting for analysis" };
    case "analyzing":
      return { label: "Analyzing", tone: "progress", title: "Analysis is running" };
    case "done":
    case "analyzed":
      return { label: "Analyzed", tone: "good" };
    case "failed":
      return { label: "Failed", tone: "bad", title: error ? `Failed: ${error}` : "Analysis failed" };
    case "skipped":
      return { label: "Skipped", tone: "neutral", title: "Not analyzed (no media to analyze)" };
    default:
      return null;
  }
}

/** 83 -> "1:23", 7.4 -> "0:07", 3725 -> "62:05". Unknown, zero or negative gives "". */
export function formatVideoLength(seconds: number | string | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds === "") return "";
  const n = Math.round(Number(seconds));
  if (!Number.isFinite(n) || n <= 0) return "";
  const m = Math.floor(n / 60);
  const s = n % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Length ranges the Creatives page filters by. Values match the creatives edge function. */
export const LENGTH_FILTER_OPTIONS = [
  { value: "lt30", label: "Under 30s" },
  { value: "30to60", label: "30 to 60s" },
  { value: "gte60", label: "60s and longer" },
] as const;
