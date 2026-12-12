import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ExternalLink, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { clickUpErrorInfo, NEW_TASK } from "@/components/clickup/PushToClickUpDialog";

// Send one vault item to ClickUp (US-042). Staff pick a client, then either make a new asset task
// with the item's title, link and analysis, or add the item's link to an existing task as a
// comment. push-brief-to-clickup does the write (same staff gate and ClickUp write guard as a
// brief push) and records the send in vault_clickup_sends.

const FN = "push-brief-to-clickup";

interface ClientOption {
  slug: string;
  name: string;
}

interface PickerTask {
  id: string;
  name: string;
  status: string;
}

export interface VaultClickUpResult {
  url: string;
  task_name: string;
  mode: "task" | "link";
  note?: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  itemId: string;
  itemTitle: string;
  /** Runs after a successful send (the item page reloads its send history). */
  onSent?: (result: VaultClickUpResult) => void;
}

type Untyped = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: unknown) => {
        order: (col: string) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
      };
    };
  };
};
const untyped = supabase as unknown as Untyped;

export function SendToClickUpDialog({ open, onOpenChange, itemId, itemTitle, onSent }: Props) {
  const [clientSlug, setClientSlug] = useState("");
  const [tasks, setTasks] = useState<PickerTask[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [target, setTarget] = useState<string>(NEW_TASK);
  const [title, setTitle] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupSlug, setSetupSlug] = useState<string | null>(null);
  const [result, setResult] = useState<VaultClickUpResult | null>(null);

  const clients = useQuery<ClientOption[]>({
    queryKey: ["vault-clickup-clients"],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await untyped.from("clients").select("slug, name").eq("active", true).order("name");
      if (error) throw new Error(error.message);
      return (data ?? []) as ClientOption[];
    },
  });

  useEffect(() => {
    if (!open) return;
    setClientSlug("");
    setTasks([]);
    setTarget(NEW_TASK);
    setTitle(itemTitle);
    setError(null);
    setSetupSlug(null);
    setResult(null);
    // itemTitle is read once per opening on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !clientSlug) return;
    let cancelled = false;
    setTasks([]);
    setTarget(NEW_TASK);
    setError(null);
    setSetupSlug(null);
    setLoadingTasks(true);
    (async () => {
      const { data, error: invokeError } = await supabase.functions.invoke(FN, {
        body: { action: "vault_tasks", client_slug: clientSlug },
      });
      if (cancelled) return;
      if (invokeError) {
        const info = await clickUpErrorInfo(invokeError, "Could not load this client's ClickUp tasks");
        if (cancelled) return;
        setError(info.message);
        setSetupSlug(info.setupSlug);
      } else {
        setTasks(Array.isArray(data?.tasks) ? data.tasks : []);
      }
      setLoadingTasks(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, clientSlug]);

  const send = async () => {
    setSending(true);
    setError(null);
    setSetupSlug(null);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(FN, {
        body: {
          action: "vault_send",
          client_slug: clientSlug,
          item_id: itemId,
          target,
          ...(target === NEW_TASK ? { title } : {}),
        },
      });
      if (invokeError) throw invokeError;
      const sent: VaultClickUpResult = {
        url: data.url,
        task_name: data.task_name,
        mode: data.mode === "link" ? "link" : "task",
        note: typeof data.note === "string" ? data.note : undefined,
      };
      setResult(sent);
      onSent?.(sent);
    } catch (err) {
      const info = await clickUpErrorInfo(err, "Send to ClickUp failed");
      setError(info.message);
      setSetupSlug(info.setupSlug);
    } finally {
      setSending(false);
    }
  };

  const canSend = !!clientSlug && !sending && !loadingTasks && (target !== NEW_TASK || title.trim() !== "");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md bg-card rounded-lg shadow-modal">
        <DialogHeader>
          <DialogTitle className="font-label text-[14px] font-semibold text-foreground">Send to ClickUp</DialogTitle>
          <DialogDescription className="font-body text-[12px] text-muted-foreground">
            Make a new asset task with this item's title, link and analysis, or add its link to an existing task.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3 mt-2">
            <p className="font-body text-[13px] text-foreground">
              {result.mode === "task" ? "Task created in ClickUp." : "Link added to the ClickUp task."}
            </p>
            <a
              href={result.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-body text-[13px] text-verdant underline"
            >
              <ExternalLink className="h-3.5 w-3.5" /> {result.task_name}
            </a>
            {result.note ? <p className="font-body text-[12px] text-muted-foreground" data-testid="send-note">{result.note}</p> : null}
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <label htmlFor="vault-clickup-client" className="font-body text-[12px] font-medium text-foreground">Client</label>
              <select
                id="vault-clickup-client"
                value={clientSlug}
                onChange={(e) => setClientSlug(e.target.value)}
                disabled={clients.isLoading}
                className="w-full h-9 px-2 rounded-md border border-input bg-background font-body text-[13px]"
              >
                <option value="">{clients.isLoading ? "Loading clients…" : "Pick a client"}</option>
                {(clients.data ?? []).map((c) => (
                  <option key={c.slug} value={c.slug}>{c.name}</option>
                ))}
              </select>
            </div>
            {clientSlug && (
              <div className="space-y-1.5">
                <label htmlFor="vault-clickup-target" className="font-body text-[12px] font-medium text-foreground">ClickUp task</label>
                <select
                  id="vault-clickup-target"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  disabled={loadingTasks}
                  className="w-full h-9 px-2 rounded-md border border-input bg-background font-body text-[13px]"
                >
                  <option value={NEW_TASK}>New asset task</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>{`Add link to: ${t.name} (${t.status})`}</option>
                  ))}
                </select>
                {loadingTasks && <p className="font-body text-[11px] text-muted-foreground">Loading this client's tasks…</p>}
              </div>
            )}
            {clientSlug && target === NEW_TASK && (
              <div className="space-y-1.5">
                <label htmlFor="vault-clickup-title" className="font-body text-[12px] font-medium text-foreground">Short title</label>
                <input
                  id="vault-clickup-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-input bg-background font-body text-[13px] focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            )}
            {error && (
              <p role="alert" className="font-body text-[12px] text-destructive">
                {error}
                {setupSlug && (
                  <>
                    {" "}
                    <a href={`/builder/clients/${encodeURIComponent(setupSlug)}/setup`} className="underline">Open the Setup tab</a>
                  </>
                )}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={sending}>Cancel</Button>
              <Button size="sm" onClick={send} disabled={!canSend} className="gap-1.5">
                {sending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Send to ClickUp
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
