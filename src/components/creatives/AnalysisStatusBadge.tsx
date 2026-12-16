import { cn } from "@/lib/utils";
import { analysisStatusInfo, type AnalysisTone } from "@/lib/creativeAnalysisDisplay";

const TONE_CLASS: Record<AnalysisTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  progress: "bg-amber-100 text-amber-800",
  good: "bg-emerald-100 text-emerald-800",
  bad: "bg-red-100 text-red-800",
};

/** An ad's AI analysis status: Pending, Analyzing, Analyzed, Failed (reason on hover) or Skipped. */
export function AnalysisStatusBadge({
  status,
  error,
  className,
}: {
  status: string | null | undefined;
  error?: string | null;
  className?: string;
}) {
  const info = analysisStatusInfo(status, error);
  if (!info) return null;
  return (
    <span
      title={info.title}
      data-testid="analysis-status"
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        TONE_CLASS[info.tone],
        className,
      )}
    >
      {info.label}
    </span>
  );
}
