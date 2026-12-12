// "Copy brief link" for one ClickUp asset (US-007): makes or reuses the asset's one public brief
// link, copies it, and shows how often it was opened, with Revoke. Used in the task panel (Work
// card) and on Creators > Tracking rows (compact: the copy button only).
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/features/dashboard/model";
import { describeOpens, type LinkStat } from "./linkStats";
import { publicLinkUrl } from "./publicLinkApi";
import { ensureBriefLink, loadBriefLink, revokeBriefLink, type BriefLink } from "./briefLinkApi";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function BriefLinkControls({ clickupTaskId, clientSlug = null, compact = false }: { clickupTaskId: string; clientSlug?: string | null; compact?: boolean }) {
  const [link, setLink] = useState<BriefLink | null>(null);
  const [stat, setStat] = useState<LinkStat | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (compact) return;
    try {
      const r = await loadBriefLink(clickupTaskId);
      setLink(r.link);
      setStat(r.stat);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The brief link could not load.");
    }
  }, [clickupTaskId, compact]);
  useEffect(() => { setLink(null); setStat(null); setMessage(null); setError(null); void load(); }, [load]);

  const url = link ? publicLinkUrl("brief", link.token) : null;

  const copy = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const l = link ?? (await ensureBriefLink(clickupTaskId, clientSlug));
      setLink(l);
      const u = publicLinkUrl("brief", l.token);
      setMessage((await copyText(u)) ? "Brief link copied." : "Copy the link below.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The brief link could not be made.");
    }
    setBusy(false);
  };

  const revoke = async () => {
    if (!link) return;
    setBusy(true);
    setError(null);
    try {
      await revokeBriefLink(link.id);
      setLink(null);
      setStat(null);
      setMessage("Brief link revoked. It stops working now; copying again makes a new one.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The brief link could not be revoked.");
    }
    setBusy(false);
  };

  if (compact) {
    return (
      <span className="inline-flex items-center gap-1" data-testid={`brief-link-${clickupTaskId}`}>
        <button type="button" className="text-xs underline" disabled={busy} onClick={() => void copy()}>{busy ? "Copying..." : "Copy brief link"}</button>
        {message && <span role="status" className="text-xs text-muted-foreground">{message === "Brief link copied." ? "Copied" : url}</span>}
        {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
      </span>
    );
  }

  return (
    <div className="space-y-2 text-sm" data-testid="brief-link-controls">
      <p className="text-muted-foreground">One link to this asset's brief that creators and talent open with no login. It always shows the current ClickUp brief.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void copy()}>{busy ? "Working..." : "Copy brief link"}</Button>
        {link && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void revoke()}>Revoke</Button>}
      </div>
      {url && (
        <div className="space-y-1">
          <input readOnly aria-label="Brief link" className="w-full rounded border bg-muted/40 px-2 py-1 text-xs" value={url} onFocus={(e) => e.currentTarget.select()} />
          <p className="text-xs text-muted-foreground" data-testid="brief-link-opens">{describeOpens(stat ?? undefined, formatDay)}</p>
        </div>
      )}
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
