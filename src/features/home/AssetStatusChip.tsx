// The current ClickUp status of a linked asset, shown beside it on shoots and Tracking rows (US-023).
// The status lives in ClickUp; staff change it in the asset's task panel, which writes it back to
// ClickUp. A ClickUp change reaches the app through the webhook and shows here within a minute or two.
import type { AssetStatus } from "@/hooks/useTaskStatuses";

export function AssetStatusChip({ status, clickupTaskId }: { status: AssetStatus | undefined; clickupTaskId: string }) {
  if (!status) {
    return (
      <span className="ml-1 text-[11px] text-muted-foreground" data-testid={`asset-status-${clickupTaskId}`}>
        (status not synced yet)
      </span>
    );
  }
  return (
    <span
      className="ml-1 inline-flex items-center gap-1 rounded border border-input px-1.5 py-0 text-[11px] leading-5"
      title="ClickUp status. Change it in the asset's panel; it syncs both ways."
      data-testid={`asset-status-${clickupTaskId}`}
    >
      <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: status.color ?? "#87909e" }} />
      {status.name}
      {status.stuck ? <span className="text-[var(--gos-late)]">stuck</span> : null}
    </span>
  );
}
