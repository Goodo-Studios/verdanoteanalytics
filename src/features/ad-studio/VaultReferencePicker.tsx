/**
 * "Add from Vault" in Ad Studio (US-012): a dialog listing the caller's Vault items, newest first,
 * a page at a time, with a text filter (the Vault library's plain-text search over the item
 * columns). Thumbnails come from one batch of signed URLs per page.
 *
 * One click adds an item to the references. Generate sends it as a stored reference (the item id;
 * ad-studio-generate loads the picture on the server), and a copy is downloaded only for the
 * thumbnail on screen. The picture is the item's thumbnail, else its file when that is an image;
 * a video uses its thumbnail frame. An item with no usable picture is shown disabled with the
 * reason. An item already added (here or from the search box) is not added again.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  listVaultPickerItems,
  signedVaultUrls,
  vaultImageDataUrl,
  vaultPickerPicture,
  vaultReferenceId,
  type VaultPickerItem,
} from "@/lib/adStudioReferences";
import type { ReferenceImage } from "./engine/types";

export const PICKER_FILTER_DEBOUNCE_MS = 300;

const itemName = (item: VaultPickerItem) => item.title || item.brand_name || "Vault item";

export function VaultReferencePicker({
  open,
  onOpenChange,
  refs,
  max,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  refs: ReferenceImage[];
  max: number;
  onAdd: (ref: ReferenceImage) => void;
}) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<VaultPickerItem[] | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (text: string, offset: number) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await listVaultPickerItems({ query: text, offset });
      if (mine !== seq.current) return;
      setItems((prev) => (offset === 0 || !prev ? page.items : [...prev, ...page.items]));
      setNextOffset(page.nextOffset);
      const paths = page.items.map((i) => vaultPickerPicture(i).path).filter((p): p is string => !!p);
      const signed = await signedVaultUrls(paths).catch(() => ({}) as Record<string, string>);
      if (mine !== seq.current) return;
      setUrls((prev) => ({ ...prev, ...signed }));
    } catch (e) {
      if (mine !== seq.current) return;
      if (offset === 0) setItems(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  // Each opening starts from the newest items with no filter.
  useEffect(() => {
    clearTimer();
    if (!open) {
      seq.current++;
      return;
    }
    setQuery("");
    setItems(null);
    setUrls({});
    setNextOffset(null);
    void load("", 0);
  }, [open, load]);

  const onType = (text: string) => {
    setQuery(text);
    clearTimer();
    timer.current = setTimeout(() => void load(text, 0), PICKER_FILTER_DEBOUNCE_MS);
  };

  const add = async (item: VaultPickerItem) => {
    const refId = vaultReferenceId(item);
    if (pending.has(refId) || refs.some((r) => r.id === refId) || refs.length >= max) return;
    if (!vaultPickerPicture(item).path) return;
    setPending((s) => new Set(s).add(refId));
    try {
      const { dataUrl, mimeType } = await vaultImageDataUrl(item);
      onAdd({ id: refId, name: itemName(item), dataUrl, mimeType, stored: { source: "vault", id: item.id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPending((s) => {
        const next = new Set(s);
        next.delete(refId);
        return next;
      });
    }
  };

  const full = refs.length >= max;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl" data-testid="vault-picker">
        <DialogHeader>
          <DialogTitle>Add from Vault</DialogTitle>
          <DialogDescription>
            Click an item to add it as a reference image.{full ? ` You have ${max} references, the most allowed.` : ""}
          </DialogDescription>
        </DialogHeader>
        <input
          type="search"
          aria-label="Filter the Vault"
          data-testid="vault-picker-filter"
          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          placeholder="Filter by title, brand, script or notes"
          value={query}
          onChange={(e) => onType(e.target.value)}
        />
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="vault-picker-error">
            {error}
          </p>
        )}
        {items && items.length === 0 && !loading && !error && (
          <p className="text-sm text-muted-foreground" data-testid="vault-picker-empty">
            {query.trim() ? "No Vault items match." : "Nothing in the Vault yet."}
          </p>
        )}
        <div className="grid max-h-[60vh] grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4" data-testid="vault-picker-items">
          {(items ?? []).map((item) => {
            const refId = vaultReferenceId(item);
            const name = itemName(item);
            const picture = vaultPickerPicture(item);
            const added = refs.some((r) => r.id === refId);
            const label = picture.reason ? `${name}: ${picture.reason}` : added ? `${name} (added)` : `Add ${name}`;
            const src = picture.path ? urls[picture.path] : undefined;
            return (
              <button
                key={item.id}
                type="button"
                title={picture.reason ?? name}
                aria-label={label}
                aria-pressed={added}
                data-testid="vault-picker-item"
                data-id={item.id}
                disabled={!!picture.reason || added || pending.has(refId) || full}
                onClick={() => void add(item)}
                className="space-y-1 rounded border p-1 text-left text-xs disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="block aspect-square overflow-hidden rounded bg-muted">
                  {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : null}
                </span>
                <span className="block truncate font-medium">{name}</span>
                {picture.reason ? (
                  <span className="block text-muted-foreground" data-testid="vault-picker-reason">
                    {picture.reason}
                  </span>
                ) : added ? (
                  <span className="block text-muted-foreground">Added</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {loading && (
          <p className="text-sm text-muted-foreground" role="status">
            Loading the Vault…
          </p>
        )}
        {!loading && nextOffset !== null && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" onClick={() => void load(query, nextOffset)}>
              Load more
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
