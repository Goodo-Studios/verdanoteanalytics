import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** One status a task may take: its own ClickUp list's statuses, in ClickUp order (os_task_status_options). */
export interface TaskStatusOption {
  status: string;
  name: string;
  color: string | null;
  type: string | null;
  stage: string | null;
}

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };

/** Keeps only well-formed rows, so a bad answer shows no picker rather than a broken one. */
export function toStatusOptions(data: unknown): TaskStatusOption[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: TaskStatusOption[] = [];
  for (const r of data as Record<string, unknown>[]) {
    if (!r || typeof r.status !== "string" || !r.status || seen.has(r.status)) continue;
    seen.add(r.status);
    out.push({
      status: r.status,
      name: typeof r.name === "string" && r.name ? r.name : r.status,
      color: typeof r.color === "string" ? r.color : null,
      type: typeof r.type === "string" ? r.type : null,
      stage: typeof r.stage === "string" ? r.stage : null,
    });
  }
  return out;
}

/** The statuses the side panel offers for one task. Staff only; a client gets none. */
export function useTaskStatusOptions(taskId: string | null) {
  return useQuery<TaskStatusOption[]>({
    queryKey: ["task-status-options", taskId],
    enabled: !!taskId,
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as Rpc).rpc("os_task_status_options", { p_task_id: taskId });
      if (error) throw new Error(error.message);
      return toStatusOptions(data);
    },
  });
}

/** The current ClickUp status of one linked asset, as the app holds it (US-023). */
export interface AssetStatus {
  clickupTaskId: string;
  /** The app status (lower-cased ClickUp name). */
  status: string;
  /** ClickUp's own name for it on the task's list, when known. */
  name: string;
  color: string | null;
  stuck: boolean;
}

type Untyped = {
  from(table: string): {
    select(columns: string): { in(column: string, values: string[]): PromiseLike<{ data: unknown; error: { message: string } | null }> };
  };
};

/** Joins task rows to their list's status names and colours. Pure, for tests. */
export function toAssetStatuses(tasks: unknown, listStatuses: unknown): Map<string, AssetStatus> {
  const names = new Map<string, { name: string; color: string | null }>();
  if (Array.isArray(listStatuses)) {
    for (const s of listStatuses as Record<string, unknown>[]) {
      if (typeof s?.list_id !== "string" || typeof s.status !== "string") continue;
      names.set(`${s.list_id}|${s.status}`, {
        name: typeof s.name === "string" && s.name ? s.name : s.status,
        color: typeof s.color === "string" ? s.color : null,
      });
    }
  }
  const out = new Map<string, AssetStatus>();
  if (!Array.isArray(tasks)) return out;
  for (const t of tasks as Record<string, unknown>[]) {
    if (typeof t?.clickup_task_id !== "string" || typeof t.status !== "string" || !t.status) continue;
    const known = names.get(`${String(t.clickup_list_id ?? "")}|${t.status}`);
    out.set(t.clickup_task_id, {
      clickupTaskId: t.clickup_task_id,
      status: t.status,
      name: known?.name ?? t.status,
      color: known?.color ?? null,
      stuck: t.is_stuck === true,
    });
  }
  return out;
}

/** How often the shown statuses are re-read, so a ClickUp change shows within a couple of minutes. */
export const ASSET_STATUS_REFRESH_MS = 60_000;

/**
 * Current ClickUp statuses of the linked assets on a page (shoots, Tracking rows). Reads os_tasks,
 * which the ClickUp webhook keeps current, and re-reads every minute while the page is open.
 */
export function useAssetStatuses(clickupTaskIds: string[]) {
  const ids = [...new Set(clickupTaskIds.filter(Boolean))].sort();
  return useQuery<Map<string, AssetStatus>>({
    queryKey: ["asset-statuses", ids],
    enabled: ids.length > 0,
    refetchInterval: ASSET_STATUS_REFRESH_MS,
    queryFn: async () => {
      const db = supabase as unknown as Untyped;
      const { data: tasks, error } = await db.from("os_tasks").select("clickup_task_id, clickup_list_id, status, is_stuck").in("clickup_task_id", ids);
      if (error) throw new Error(error.message);
      const lists = [...new Set(((tasks ?? []) as Record<string, unknown>[]).map((t) => String(t.clickup_list_id ?? "")).filter(Boolean))];
      let listStatuses: unknown = [];
      if (lists.length > 0) {
        const res = await db.from("os_clickup_list_statuses").select("list_id, status, name, color").in("list_id", lists);
        if (!res.error) listStatuses = res.data;
      }
      return toAssetStatuses(tasks, listStatuses);
    },
  });
}
