// Opens one ClickUp asset (by clickup_task_id) in the task panel, the same panel a Work card
// opens. When the app has no task row for it (os_tasks), it falls back to the task's ClickUp page,
// as the Work tab does. Used wherever a page lists assets by ClickUp id (Production calendar
// shoots, Creators > Tracking rows).
import { useEffect } from "react";
import { useTaskByClickupId } from "@/hooks/useMyWork";
import { TaskSidePanel } from "@/features/home/TaskSidePanel";
import { clickupTaskUrl, todayIso } from "@/lib/homeData";

export function OpenAssetPanel({ clickupTaskId, onClose }: { clickupTaskId: string | null; onClose: () => void }) {
  const opened = useTaskByClickupId(clickupTaskId);
  const noTaskRow = !!clickupTaskId && opened.isFetched && opened.data === null;
  useEffect(() => {
    if (!noTaskRow || !clickupTaskId) return;
    const fallback = clickupTaskUrl({ clickup_task_id: clickupTaskId });
    if (fallback) window.open(fallback, "_blank", "noopener,noreferrer");
    onClose();
  }, [noTaskRow, clickupTaskId, onClose]);
  if (!clickupTaskId) return null;
  return <TaskSidePanel task={opened.data ?? null} today={todayIso()} onClose={onClose} />;
}
