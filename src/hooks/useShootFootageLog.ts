import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** One asset moved by the 'Footage uploaded' button, with where its ClickUp write stands (US-024). */
export interface FootageLogRow {
  clickupTaskId: string;
  assetName: string | null;
  fromStatus: string;
  toStatus: string;
  recordedAt: string;
  source: string;
  /** The status outbox row of that move: queued, sent, failed, held, clash, skipped; null when nothing was queued. */
  syncState: string | null;
  syncError: string | null;
}

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };

export function toFootageLog(data: unknown): FootageLogRow[] {
  if (!Array.isArray(data)) return [];
  const out: FootageLogRow[] = [];
  for (const r of data as Record<string, unknown>[]) {
    if (!r || typeof r.clickup_task_id !== "string" || typeof r.to_status !== "string" || typeof r.recorded_at !== "string") continue;
    out.push({
      clickupTaskId: r.clickup_task_id,
      assetName: typeof r.asset_name === "string" ? r.asset_name : null,
      fromStatus: typeof r.from_status === "string" ? r.from_status : "",
      toStatus: r.to_status,
      recordedAt: r.recorded_at,
      source: typeof r.source === "string" ? r.source : "manual",
      syncState: typeof r.sync_state === "string" ? r.sync_state : null,
      syncError: typeof r.sync_error === "string" ? r.sync_error : null,
    });
  }
  return out;
}

/** Plain words for the ClickUp state of one move. A failure always says the Verdanote change was kept. */
export function footageSyncText(row: Pick<FootageLogRow, "syncState" | "syncError">): { text: string; failed: boolean } {
  switch (row.syncState) {
    case "sent": return { text: "In ClickUp.", failed: false };
    case "queued": return { text: row.syncError ? `Sending to ClickUp, retrying: ${row.syncError}` : "Sending to ClickUp.", failed: false };
    case "failed": return { text: `ClickUp update failed${row.syncError ? `: ${row.syncError}` : ""}. Verdanote kept the change.`, failed: true };
    case "held": return { text: "ClickUp write-back is off for this list, so ClickUp was not changed.", failed: false };
    case "clash": return { text: "ClickUp changed it too and kept its own status.", failed: false };
    case "skipped": return { text: "Nothing to send to ClickUp.", failed: false };
    default: return { text: "Not sent to ClickUp.", failed: false };
  }
}

/** The footage log of each shoot id, re-read every 30 seconds so a queued write turns into sent or failed. */
export function useShootFootageLogs(shootIds: string[]) {
  const key = [...shootIds].sort().join(",");
  return useQuery<Map<string, FootageLogRow[]>>({
    queryKey: ["shoot-footage-log", key],
    enabled: shootIds.length > 0,
    refetchInterval: 30_000,
    queryFn: async () => {
      const entries = await Promise.all(shootIds.map(async (id) => {
        const { data, error } = await (supabase as unknown as Rpc).rpc("shoot_footage_log", { p_shoot_id: id });
        if (error) throw new Error(error.message);
        return [id, toFootageLog(data)] as const;
      }));
      return new Map(entries);
    },
  });
}
