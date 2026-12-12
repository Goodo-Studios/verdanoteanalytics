/**
 * References section of a client's Brand settings (Ad Studio US-010). Staff only, like the rest of
 * BrandKitSettings.
 *
 * Staff upload reference images (png, jpeg or webp, up to 10 MB), edit each one's label, kind and
 * tags, and delete them (file and row). Each upload is then described on the server by Gemini
 * (ad-studio-reference-describe); if that fails the image stays saved without a description.
 * Staff can also paste the client's store address to import product photos from its public
 * Shopify feed (ad-studio-reference-import). The import runs in rounds ("Imported N of M") and
 * then describes every image with no description, two at a time ("Describing N of M");
 * "Describe missing" runs that second step on its own. See referenceLoops.ts. Ad Studio shows
 * this library as a strip.
 *
 * Search (US-011): describing also indexes the image for search on the server. Images that have a
 * description but no index yet (described before search existed, or the index step failed) are
 * indexed by "Describe missing" and after an import, two at a time ("Indexing N of M").
 */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  deleteReference,
  describeReference,
  KIND_LABELS,
  listReferences,
  listUnindexedReferenceIds,
  parseTags,
  REFERENCE_KINDS,
  referenceFileProblem,
  signedReferenceUrls,
  updateReference,
  uploadReference,
  type ReferenceKind,
  type ReferenceRow,
} from "@/lib/adStudioReferences";
import { describeMissing, embedMissing, importInRounds } from "./referenceLoops";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function ReferenceCard({
  item,
  url,
  describing,
  onChange,
  onDelete,
}: {
  item: ReferenceRow;
  url: string | undefined;
  describing: boolean;
  onChange: (patch: Partial<Pick<ReferenceRow, "label" | "kind" | "tags">>) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [label, setLabel] = useState(item.label);
  const [tags, setTags] = useState(item.tags.join(", "));
  const [busy, setBusy] = useState(false);
  useEffect(() => setLabel(item.label), [item.label]);
  useEffect(() => setTags(item.tags.join(", ")), [item.tags]);
  const name = item.label || "reference";
  const dirty = label.trim() !== item.label || parseTags(tags).join(",") !== item.tags.join(",");

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex gap-3 border-b pb-3 last:border-b-0" data-testid="reference-item" data-id={item.id}>
      {url ? (
        <img src={url} alt={name} className="h-20 w-20 shrink-0 rounded object-cover" data-testid="reference-thumb" />
      ) : (
        <div className="h-20 w-20 shrink-0 rounded bg-muted" aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label={`Label of ${name}`} className="h-8 min-w-[10rem] flex-1 text-[13px]" value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} />
          <select
            aria-label={`Kind of ${name}`}
            className="h-8 rounded-full border bg-background px-2 text-[12px]"
            value={item.kind}
            disabled={busy}
            onChange={(e) => void act(() => onChange({ kind: e.target.value as ReferenceKind }))}
          >
            {REFERENCE_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <button type="button" aria-label={`Delete ${name}`} className="px-2 text-destructive" disabled={busy} onClick={() => void act(onDelete)}>
            ×
          </button>
        </div>
        <Input aria-label={`Tags of ${name}`} className="h-8 text-[12px]" placeholder="Tags, comma separated" value={tags} onChange={(e) => setTags(e.target.value)} />
        {dirty && (
          <Button size="sm" variant="outline" disabled={busy || !label.trim()} onClick={() => void act(() => onChange({ label: label.trim(), tags: parseTags(tags) }))}>
            Save
          </Button>
        )}
        <p className="text-[12px] text-muted-foreground" data-testid="reference-description">
          {item.description ?? (describing ? "Describing…" : "No description yet.")}
        </p>
      </div>
    </li>
  );
}

export function ReferenceLibrarySettings({ accountId }: { accountId: string }) {
  const [items, setItems] = useState<ReferenceRow[] | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [describing, setDescribing] = useState<Set<string>>(new Set());
  const [storeUrl, setStoreUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  /** Rows with a description that are not indexed for search yet. */
  const [unindexed, setUnindexed] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    const rows = await listReferences(accountId);
    setItems(rows);
    const signed = await signedReferenceUrls(rows.map((r) => r.storage_path)).catch(() => ({}) as Record<string, string>);
    setUrls(signed);
    return rows;
  }, [accountId]);

  useEffect(() => {
    let cancelled = false;
    setItems(null);
    setLoadError(null);
    listReferences(accountId)
      .then(async (rows) => {
        if (cancelled) return;
        setItems(rows);
        const signed = await signedReferenceUrls(rows.map((r) => r.storage_path)).catch(() => ({}) as Record<string, string>);
        if (!cancelled) setUrls(signed);
      })
      .catch((e: unknown) => !cancelled && setLoadError(errorText(e)));
    setUnindexed([]);
    listUnindexedReferenceIds(accountId)
      .then((ids) => !cancelled && setUnindexed(ids))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const replace = (row: ReferenceRow) => setItems((list) => (list ?? []).map((r) => (r.id === row.id ? row : r)));

  const describe = async (row: ReferenceRow) => {
    setDescribing((s) => new Set(s).add(row.id));
    try {
      const d = await describeReference(row.id);
      setItems((list) => (list ?? []).map((r) => (r.id === row.id ? { ...r, description: d.description, tags: d.tags } : r)));
      if (d.embedded === false) {
        setUnindexed((ids) => (ids.includes(row.id) ? ids : [...ids, row.id]));
        if (d.note) toast.error(d.note);
      }
    } catch (e) {
      toast.error(`Saved ${row.label}, but could not describe it: ${errorText(e)}`);
    } finally {
      setDescribing((s) => {
        const next = new Set(s);
        next.delete(row.id);
        return next;
      });
    }
  };

  const onFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const refused = files.map(referenceFileProblem).filter((p): p is string => !!p);
    if (refused.length) {
      setProblem(refused.join(" "));
      toast.error(refused[0]);
      return;
    }
    setProblem(null);
    setUploading(true);
    const added: ReferenceRow[] = [];
    try {
      for (const file of files) added.push(await uploadReference(accountId, file));
    } catch (err) {
      setProblem(errorText(err));
      toast.error(errorText(err));
    } finally {
      setUploading(false);
    }
    if (added.length === 0) return;
    setItems((list) => [...added, ...(list ?? [])]);
    const signed = await signedReferenceUrls(added.map((r) => r.storage_path)).catch(() => ({}) as Record<string, string>);
    setUrls((u) => ({ ...u, ...signed }));
    toast.success(`Added ${added.length} image${added.length === 1 ? "" : "s"}`);
    for (const row of added) void describe(row);
  };

  /** Describe every given row that has no description, two at a time. Returns a short note. */
  const describeRows = async (rows: ReferenceRow[]): Promise<string> => {
    const missing = rows.filter((r) => !r.description);
    if (missing.length === 0) return "Every image has a description.";
    setDescribing((s) => new Set([...s, ...missing.map((r) => r.id)]));
    const result = await describeMissing(
      missing,
      (id, d) => {
        setItems((list) => (list ?? []).map((r) => (r.id === id ? { ...r, description: d.description, tags: d.tags } : r)));
        setDescribing((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
      },
      (done, total) => setProgress(`Describing ${done} of ${total}`),
    );
    setDescribing(new Set());
    return `Described ${result.described} of ${missing.length}.${result.failed ? ` ${result.failed} could not be described: ${result.errors[0]}` : ""}`;
  };

  /** Index every described row that is not indexed for search yet. Returns a short note, or "". */
  const indexMissing = async (): Promise<string> => {
    let ids: string[];
    try {
      ids = await listUnindexedReferenceIds(accountId);
    } catch (e) {
      return `Could not check the search index: ${errorText(e)}`;
    }
    if (ids.length === 0) {
      setUnindexed([]);
      return "";
    }
    const result = await embedMissing(ids, (done, total) => setProgress(`Indexing ${done} of ${total} for search`));
    setUnindexed(await listUnindexedReferenceIds(accountId).catch(() => ids));
    return `Indexed ${result.embedded} of ${ids.length} for search.${result.failed ? ` ${result.failed} could not be indexed: ${result.errors[0]}` : ""}`;
  };

  const describeAndIndex = async (rows: ReferenceRow[]): Promise<string> => {
    const described = await describeRows(rows);
    const indexed = await indexMissing();
    return indexed ? `${described} ${indexed}` : described;
  };

  const onImport = async () => {
    setImporting(true);
    setProblem(null);
    setImportNote(null);
    setProgress("Importing…");
    try {
      const r = await importInRounds(accountId, storeUrl, (done, total) => setProgress(`Imported ${done} of ${total}`));
      let note = `Imported ${r.imported} of ${r.total}, ${r.alreadySaved} already saved, ${r.failed} failed.`;
      if (!r.finished) note += " Stopped before the end: run the import again for the rest.";
      const rows = await reload();
      note += ` ${await describeAndIndex(rows)}`;
      setImportNote(note);
      toast.success(note);
    } catch (e) {
      setProblem(errorText(e));
      toast.error(errorText(e));
    } finally {
      setProgress(null);
      setImporting(false);
    }
  };

  const onDescribeMissing = async () => {
    if (!items) return;
    setImporting(true);
    setProblem(null);
    setImportNote(null);
    try {
      const note = await describeAndIndex(items);
      setImportNote(note);
      toast.success(note);
    } finally {
      setProgress(null);
      setImporting(false);
    }
  };

  const change = (row: ReferenceRow) => async (patch: Partial<Pick<ReferenceRow, "label" | "kind" | "tags">>) => {
    try {
      replace(await updateReference(row.id, patch));
    } catch (e) {
      setProblem(errorText(e));
      toast.error(errorText(e));
    }
  };

  const remove = (row: ReferenceRow) => async () => {
    try {
      await deleteReference(row);
      setItems((list) => (list ?? []).filter((r) => r.id !== row.id));
      toast.success(`Deleted ${row.label || "the image"}`);
    } catch (e) {
      setProblem(errorText(e));
      toast.error(errorText(e));
    }
  };

  return (
    <section className="glass-panel space-y-3 p-6" data-testid="brand-references">
      <div>
        <h3 className="font-body text-[14px] font-semibold">References</h3>
        <p className="text-[12px] text-muted-foreground">Product, lifestyle and packaging photos for Ad Studio. PNG, JPEG or WebP, up to 10 MB.</p>
      </div>
      {problem && (
        <p className="text-sm text-destructive" role="alert" data-testid="references-problem">
          {problem}
        </p>
      )}
      {loadError && <p className="text-sm text-destructive">Could not load the references: {loadError}</p>}
      {!items && !loadError && <p className="text-[13px] text-muted-foreground">Loading references…</p>}
      {items && items.length === 0 && <p className="text-[13px] text-muted-foreground">No reference images yet.</p>}
      {items && items.length > 0 && (
        <ul className="space-y-3">
          {items.map((r) => (
            <ReferenceCard key={r.id} item={r} url={urls[r.storage_path]} describing={describing.has(r.id)} onChange={change(r)} onDelete={remove(r)} />
          ))}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={onFiles}
        data-testid="reference-input"
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => input.current?.click()} disabled={uploading || !items}>
          {uploading ? "Uploading…" : "Upload images"}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void onDescribeMissing()} disabled={importing || !items || (items.every((r) => r.description) && unindexed.length === 0)}>
          Describe missing
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <Input
          aria-label="Store address"
          className="h-8 max-w-xs text-[13px]"
          placeholder="Store address, like bearaby.com"
          value={storeUrl}
          onChange={(e) => setStoreUrl(e.target.value)}
        />
        <Button size="sm" variant="outline" disabled={importing || !storeUrl.trim()} onClick={() => void onImport()}>
          Import from store
        </Button>
        {progress && (
          <span className="text-[12px] text-muted-foreground" role="status" data-testid="references-progress">
            {progress}
          </span>
        )}
        {!progress && importNote && <span className="text-[12px] text-muted-foreground" data-testid="references-import-note">{importNote}</span>}
      </div>
    </section>
  );
}
