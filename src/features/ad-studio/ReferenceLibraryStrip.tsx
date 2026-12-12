/**
 * The picked client's reference library in Ad Studio (US-010): a strip of thumbnails next to the
 * reference uploads. One click adds it to the references, named by its label. Generate sends it as a
 * stored reference (the row id; the server loads the file, US-012); the image is downloaded with the
 * staff session only for the thumbnail on screen. An image already added is not added again.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { libraryReferenceId as libraryRefId, listReferences, referenceDataUrl, signedReferenceUrls, type ReferenceRow } from "@/lib/adStudioReferences";
import type { ReferenceImage } from "./engine/types";

export function ReferenceLibraryStrip({
  accountId,
  refs,
  max,
  onAdd,
}: {
  accountId: string;
  refs: ReferenceImage[];
  max: number;
  onAdd: (ref: ReferenceImage) => void;
}) {
  const [items, setItems] = useState<ReferenceRow[] | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setItems(null);
    setError(null);
    listReferences(accountId)
      .then(async (rows) => {
        if (cancelled) return;
        setItems(rows);
        const signed = await signedReferenceUrls(rows.map((r) => r.storage_path)).catch(() => ({}) as Record<string, string>);
        if (!cancelled) setUrls(signed);
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const add = async (row: ReferenceRow) => {
    const id = libraryRefId(row);
    if (pending.has(id) || refs.some((r) => r.id === id) || refs.length >= max) return;
    setPending((s) => new Set(s).add(id));
    try {
      const { dataUrl, mimeType } = await referenceDataUrl(row);
      // Generate sends the row id; the downloaded copy is only the thumbnail on screen.
      onAdd({ id, name: row.label || "Reference", dataUrl, mimeType, stored: { source: "library", id: row.id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPending((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  if (error) return <p className="text-xs text-destructive">Could not load the library: {error}</p>;
  if (!items) return <p className="text-xs text-muted-foreground">Loading the library…</p>;
  if (items.length === 0) return <p className="text-xs text-muted-foreground">No saved references for this client. Add some in Settings, Brand.</p>;

  return (
    <div className="space-y-1" data-testid="ad-studio-library">
      <p className="text-xs text-muted-foreground">Library: click to add</p>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {items.map((row) => {
          const id = libraryRefId(row);
          const added = refs.some((r) => r.id === id);
          const name = row.label || "Reference";
          return (
            <button
              key={row.id}
              type="button"
              title={row.description ?? name}
              aria-label={added ? `${name} (added)` : `Add ${name}`}
              aria-pressed={added}
              data-testid="ad-studio-library-item"
              data-id={row.id}
              disabled={added || pending.has(id) || refs.length >= max}
              onClick={() => void add(row)}
              className="relative h-14 w-14 shrink-0 overflow-hidden rounded border disabled:opacity-50"
            >
              {urls[row.storage_path] ? <img src={urls[row.storage_path]} alt="" className="h-full w-full object-cover" /> : <span className="block h-full w-full bg-muted" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
