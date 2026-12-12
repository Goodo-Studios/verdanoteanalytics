import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { safeExternalHref } from "@/lib/safe-url";

// Where a vault item was sent in ClickUp (US-042), newest first. Rows are written by
// push-brief-to-clickup; staff read them.

export interface ClickUpSend {
  id: string;
  client_slug: string;
  task_id: string;
  task_name: string | null;
  task_url: string | null;
  mode: "task" | "link";
  sent_at: string;
}

type Untyped = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: unknown) => {
        order: (col: string, opts: { ascending: boolean }) => PromiseLike<{
          data: unknown[] | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
};
const untyped = supabase as unknown as Untyped;

export function ClickUpSends({ itemId }: { itemId: string }) {
  const { data: sends = [] } = useQuery<ClickUpSend[]>({
    queryKey: ["vault-clickup-sends", itemId],
    queryFn: async () => {
      const { data, error } = await untyped
        .from("vault_clickup_sends")
        .select("id, client_slug, task_id, task_name, task_url, mode, sent_at")
        .eq("item_id", itemId)
        .order("sent_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as ClickUpSend[];
    },
  });

  if (sends.length === 0) return null;
  return (
    <div className="mb-6 space-y-1" data-testid="clickup-sends">
      <p className="text-xs font-medium text-muted-foreground">Sent to ClickUp</p>
      <ul className="space-y-1">
        {sends.map((s) => {
          const href = safeExternalHref(s.task_url ?? `https://app.clickup.com/t/${s.task_id}`);
          const label = s.task_name || s.task_id;
          return (
            <li key={s.id} className="text-xs text-foreground flex items-center gap-1.5">
              <span className="text-muted-foreground">
                {s.mode === "task" ? "New task" : "Link added"} for {s.client_slug},{" "}
                {new Date(s.sent_at).toLocaleDateString()}:
              </span>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
                  {label} <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span>{label}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
