import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { clickupTaskUrl } from "@/lib/homeData";
import { safeExternalHref } from "@/lib/safe-url";

interface SourceCut {
  task: string;
  clickupId: string | null;
  version: number;
  url: string;
  previous: boolean;
  staffVerified: boolean;
}

interface AdVersionRpc {
  rpc(name: "os_ad_version", args: { p_account_id: string; p_ad_id: string }):
    PromiseLike<{ data: SourceCut | null; error: { message: string } | null }>;
}

export function ApprovedCut({ accountId, adId }: { accountId: string; adId: string }) {
  const { data, isError, isLoading, refetch } = useQuery({
    queryKey: ["ad-version", accountId, adId],
    queryFn: async () => {
      const db = supabase as unknown as AdVersionRpc;
      const result = await db.rpc("os_ad_version", { p_account_id: accountId, p_ad_id: adId });
      if (result.error) throw new Error(result.error.message);
      return result.data;
    },
    retry: false,
  });
  if (isLoading) return <p className="text-sm">Checking approved cut…</p>;
  if (isError) return <button type="button" className="text-sm underline" onClick={() => void refetch()}>Could not load approved cut. Retry</button>;
  if (!data) return <p className="mb-3 text-sm text-muted-foreground">No approved cut linked</p>;

  const taskUrl = clickupTaskUrl({ clickup_task_id: data.clickupId });
  const cutUrl = safeExternalHref(data.url);
  return (
    <section aria-label="Approved cut" className="mb-3 space-y-1 rounded-md border p-3 text-sm">
      <p className="break-words font-medium">{data.task}</p>
      <p>{data.previous ? "Previous approval" : "Approved"} · Version {data.version}{data.staffVerified && " · Version verified by staff"}</p>
      <div className="flex flex-wrap gap-3">
        {cutUrl && <a className="underline" href={cutUrl} target="_blank" rel="noopener noreferrer">Open cut</a>}
        {taskUrl && <a className="underline" href={taskUrl} target="_blank" rel="noopener noreferrer">Open ClickUp task</a>}
      </div>
    </section>
  );
}
