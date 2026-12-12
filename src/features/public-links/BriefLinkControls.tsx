// "Copy brief link" for one ClickUp asset (US-007): makes or reuses the asset's one public brief
// link, copies it, and shows how often it was opened, with Revoke. Used in the task panel (Work
// card) and on Creators > Tracking rows (compact: the copy button only).
// US-017: the task panel also holds the asset's Rolka upload link (staff paste it from Rolka's
// "create link"), shown on the brief page as "Upload your footage here". On a Tracking row the copy
// uses that row's own link, which shows the row's upload link (or the asset's) and ticks the row's
// "Upload link sent" when there is one.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/features/dashboard/model";
import { describeOpens, type LinkStat } from "./linkStats";
import { publicLinkUrl } from "./publicLinkApi";
import {
  cleanUploadLink,
  ensureBriefLink,
  ensureRowBriefLink,
  loadAssetUploadLink,
  loadBriefLink,
  revokeBriefLink,
  saveAssetUploadLink,
  type BriefLink,
  type RowBriefLink,
} from "./briefLinkApi";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The asset's Rolka upload link, pasted by staff. Saved on Save; blank removes it. */
function AssetUploadLinkField({ clickupTaskId }: { clickupTaskId: string }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setSaved(null); setDraft(""); setNote(null); setError(null);
    loadAssetUploadLink(clickupTaskId).then(
      (v) => { if (live) { setSaved(v); setDraft(v ?? ""); } },
      (e) => { if (live) setError(e instanceof Error ? e.message : "The upload link could not load."); },
    );
    return () => { live = false; };
  }, [clickupTaskId]);

  const save = async () => {
    setError(null);
    setNote(null);
    let value: string | null;
    try {
      value = cleanUploadLink(draft);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the link.");
      return;
    }
    setBusy(true);
    try {
      await saveAssetUploadLink(clickupTaskId, value);
      setSaved(value);
      setDraft(value ?? "");
      setNote(value ? "Upload link saved. The brief link now shows it." : "Upload link removed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload link could not be saved.");
    }
    setBusy(false);
  };

  const changed = (draft.trim() || null) !== saved;
  return (
    <div className="space-y-1" data-testid="asset-upload-link">
      <label className="block text-xs font-medium" htmlFor={`upload-link-${clickupTaskId}`}>Rolka upload link</label>
      <p className="text-xs text-muted-foreground">In Rolka, open the right folder, press "create link", copy it and paste it here. The brief link shows it as "Upload your footage here". A creator's own link on Creators &gt; Tracking wins over this one.</p>
      <div className="flex gap-2">
        <input id={`upload-link-${clickupTaskId}`} className="h-8 w-full rounded border px-2 text-xs" placeholder="https://..." value={draft}
          onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && changed) void save(); }} />
        <Button type="button" size="sm" variant="outline" disabled={busy || !changed} onClick={() => void save()}>{busy ? "Saving..." : "Save"}</Button>
      </div>
      {note && <p role="status" className="text-xs text-muted-foreground">{note}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function BriefLinkControls({ clickupTaskId, clientSlug = null, compact = false, trackingRowId, onRowCopied }: {
  clickupTaskId: string;
  clientSlug?: string | null;
  compact?: boolean;
  /** On a Tracking row: copy that row's own link (US-017). */
  trackingRowId?: string;
  /** Told what the row's copy returned, so the row can show "Upload link sent". */
  onRowCopied?: (r: RowBriefLink) => void;
}) {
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
      let l: BriefLink;
      let withUpload: boolean | null = null;
      if (trackingRowId) {
        const r = await ensureRowBriefLink(trackingRowId);
        l = r;
        withUpload = !!r.upload_link;
        onRowCopied?.(r);
      } else {
        l = link ?? (await ensureBriefLink(clickupTaskId, clientSlug));
      }
      setLink(l);
      const u = publicLinkUrl("brief", l.token);
      const copied = await copyText(u);
      setMessage(!copied ? "Copy the link below." : withUpload === null ? "Brief link copied." : withUpload ? "Brief link copied, with the upload link." : "Brief link copied (no upload link yet).");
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
    const shortNote = message === "Copy the link below." ? url : message?.startsWith("Brief link copied") ? (message === "Brief link copied (no upload link yet)." ? "Copied, no upload link" : "Copied") : null;
    return (
      <span className="inline-flex items-center gap-1" data-testid={`brief-link-${clickupTaskId}`}>
        <button type="button" className="text-xs underline" disabled={busy} onClick={() => void copy()}>{busy ? "Copying..." : "Copy brief link"}</button>
        {shortNote && <span role="status" className="text-xs text-muted-foreground">{shortNote}</span>}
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
      <AssetUploadLinkField clickupTaskId={clickupTaskId} />
    </div>
  );
}
