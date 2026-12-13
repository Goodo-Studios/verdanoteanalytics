// The files a public application form is sending, one row each, with progress and a retry button
// (US-032). Files send one after another. A failed file keeps its place: Retry, or coming back
// online, continues it from the last chunk the server has, on the same signed address.
import { useCallback, useEffect, useRef, useState } from "react";
import { prepareUpload, ticketProblem, type FileKind, type FormKind, type PendingUpload, type UploadedFile } from "./applyApi";

export interface UploadItem {
  id: string;
  fileKind: FileKind;
  name: string;
  progress: number;
  status: "sending" | "failed" | "done";
  file: UploadedFile;
}

export function useUploadQueue(kind: FormKind, draft: string | null) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const pending = useRef(new Map<string, PendingUpload>());
  // Each file's status, kept in step with every change (not after the next render), so the
  // online listener never misses a file that has just stopped.
  const statuses = useRef(new Map<string, UploadItem["status"]>());
  // Files with a send under way, so Retry and coming back online cannot start the same file twice.
  const inFlight = useRef(new Set<string>());

  const update = useCallback((id: string, patch: Partial<UploadItem>) => {
    if (patch.status) statuses.current.set(id, patch.status);
    setItems((p) => p.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }, []);

  const run = useCallback(async (id: string) => {
    const up = pending.current.get(id);
    if (!up || inFlight.current.has(id)) return;
    inFlight.current.add(id);
    update(id, { status: "sending" });
    let ok = false;
    try {
      ok = await up.send((f) => update(id, { progress: f }));
    } finally {
      inFlight.current.delete(id);
    }
    if (!pending.current.has(id)) return; // removed while sending
    update(id, ok ? { status: "done", progress: 1 } : { status: "failed" });
  }, [update]);

  /** Gets an address for the file and sends it. Returns a sentence when the address was refused. */
  const add = useCallback(async (fileKind: FileKind, file: File): Promise<string | null> => {
    if (!draft) return "This page is still starting. Please try again in a moment.";
    const r = await prepareUpload(kind, draft, fileKind, file);
    if (!r.ok) return ticketProblem(r.reason);
    const id = r.data.file.path;
    pending.current.set(id, r.data);
    statuses.current.set(id, "sending");
    setItems((p) => [...p, { id, fileKind, name: file.name, progress: 0, status: "sending", file: r.data.file }]);
    await run(id);
    return null;
  }, [kind, draft, run]);

  const remove = useCallback((id: string) => {
    pending.current.get(id)?.abort();
    pending.current.delete(id);
    statuses.current.delete(id);
    setItems((p) => p.filter((i) => i.id !== id));
  }, []);

  // Back online: carry on with every file that stopped.
  useEffect(() => {
    const online = () => {
      for (const [id, status] of statuses.current) if (status === "failed") void run(id);
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [run]);

  return {
    items,
    add,
    retry: run,
    remove,
    sending: items.some((i) => i.status === "sending"),
    failed: items.some((i) => i.status === "failed"),
    done: (fileKind: FileKind) => items.filter((i) => i.fileKind === fileKind && i.status === "done").map((i) => i.file),
  };
}

export function UploadList({ items, label, onRetry, onRemove }: { items: UploadItem[]; label: string; onRetry: (id: string) => void; onRemove: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-2 space-y-2 text-sm" aria-label={label}>
      {items.map((i) => {
        const pct = Math.round(i.progress * 100);
        return (
          <li key={i.id} className="rounded-md border p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">{i.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground" aria-live="polite">
                {i.status === "done" ? "Uploaded" : i.status === "failed" ? `Stopped at ${pct}%` : `Uploading ${pct}%`}
              </span>
            </div>
            <progress className="mt-1 block h-2 w-full" max={100} value={pct} aria-label={`${i.name} upload progress`} />
            <div className="mt-1 flex gap-3">
              {i.status === "failed" && <button type="button" className="font-medium underline" onClick={() => onRetry(i.id)}>Retry {i.name}</button>}
              {i.status !== "sending" && <button type="button" className="underline" onClick={() => onRemove(i.id)}>Remove</button>}
            </div>
            {i.status === "failed" && <p role="alert" className="mt-1 text-xs text-destructive">The upload stopped. Check your connection and press Retry. It continues from where it stopped.</p>}
          </li>
        );
      })}
    </ul>
  );
}
