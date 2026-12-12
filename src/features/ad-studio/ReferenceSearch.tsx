/**
 * Find references by typing a sentence (Ad Studio US-011). Sits above the library strip.
 *
 * Staff type something like "Napper in sage on a bed, cozy lifestyle"; the search runs half a
 * second after they stop typing, or at once on Enter (ad-studio-reference-search embeds the text
 * and matches it against the client's described library). "Also search the Vault" (off by default)
 * adds matching Vault items, labeled separately. Thumbnails come from one batch of signed URLs per
 * bucket. One click adds a result to the references exactly like the strip: Generate sends it as a
 * stored reference by row id (US-012), and a copy is downloaded only for the thumbnail on screen (a
 * library image from brand-assets, a Vault item's thumbnail, or its file when that is an image, from
 * inspiration-media). A result already added is not added again; a library image added from the
 * strip counts as added here too (same reference id).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  libraryReferenceId,
  MAX_SEARCH_CHARS,
  referenceDataUrl,
  searchReferences,
  signedReferenceUrls,
  signedVaultUrls,
  vaultImageDataUrl,
  vaultImagePath,
  vaultReferenceId,
  type ReferenceSearchResult,
} from "@/lib/adStudioReferences";
import type { ReferenceImage, StoredReference } from "./engine/types";

export const SEARCH_DEBOUNCE_MS = 500;
/** Typing shorter than this does not search on its own; Enter still does. */
const MIN_AUTO_CHARS = 3;

interface ResultItem {
  key: string;
  refId: string;
  source: "Library" | "Vault";
  name: string;
  title: string;
  path: string;
  stored: StoredReference;
  load: () => Promise<{ dataUrl: string; mimeType: string }>;
}

function toItems(result: ReferenceSearchResult): ResultItem[] {
  const lib: ResultItem[] = result.references.map((r) => ({
    key: `lib:${r.id}`,
    refId: libraryReferenceId(r),
    source: "Library",
    name: r.label || "Reference",
    title: r.description ?? r.label,
    path: r.storage_path,
    stored: { source: "library", id: r.id },
    load: () => referenceDataUrl(r),
  }));
  const vault: ResultItem[] = [];
  for (const v of result.vault) {
    const path = vaultImagePath(v);
    if (!path) continue;
    const name = v.title || v.brand || "Vault item";
    vault.push({
      key: `vault:${v.id}`,
      refId: vaultReferenceId(v),
      source: "Vault",
      name,
      title: [v.title, v.brand].filter(Boolean).join(" · ") || name,
      path,
      stored: { source: "vault", id: v.id },
      load: () => vaultImageDataUrl(v),
    });
  }
  return [...lib, ...vault];
}

export function ReferenceSearch({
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
  const [query, setQuery] = useState("");
  const [includeVault, setIncludeVault] = useState(false);
  const [items, setItems] = useState<ResultItem[] | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const run = useCallback(
    async (text: string, vault: boolean) => {
      const q = text.replace(/\s+/g, " ").trim();
      if (!q) return;
      const mine = ++seq.current;
      setSearching(true);
      setError(null);
      try {
        const result = await searchReferences({ accountId, query: q.slice(0, MAX_SEARCH_CHARS), includeVault: vault });
        if (mine !== seq.current) return;
        const next = toItems(result);
        setItems(next);
        setUrls({});
        const libPaths = next.filter((i) => i.source === "Library").map((i) => i.path);
        const vaultPaths = next.filter((i) => i.source === "Vault").map((i) => i.path);
        const [lib, vlt] = await Promise.all([
          signedReferenceUrls(libPaths).catch(() => ({}) as Record<string, string>),
          signedVaultUrls(vaultPaths).catch(() => ({}) as Record<string, string>),
        ]);
        if (mine !== seq.current) return;
        const signed: Record<string, string> = {};
        for (const i of next) {
          const url = i.source === "Library" ? lib[i.path] : vlt[i.path];
          if (url) signed[i.key] = url;
        }
        setUrls(signed);
      } catch (e) {
        if (mine !== seq.current) return;
        setItems(null);
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (mine === seq.current) setSearching(false);
      }
    },
    [accountId],
  );

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  useEffect(() => clearTimer, []);

  // A new client starts a new search.
  useEffect(() => {
    clearTimer();
    seq.current++;
    setQuery("");
    setItems(null);
    setUrls({});
    setError(null);
    setSearching(false);
  }, [accountId]);

  const onType = (text: string) => {
    setQuery(text);
    clearTimer();
    if (text.trim().length < MIN_AUTO_CHARS) return;
    timer.current = setTimeout(() => void run(text, includeVault), SEARCH_DEBOUNCE_MS);
  };

  const onSubmit = () => {
    clearTimer();
    void run(query, includeVault);
  };

  const onToggleVault = (on: boolean) => {
    setIncludeVault(on);
    clearTimer();
    if (query.trim()) void run(query, on);
  };

  const add = async (item: ResultItem) => {
    if (pending.has(item.refId) || refs.some((r) => r.id === item.refId) || refs.length >= max) return;
    setPending((s) => new Set(s).add(item.refId));
    try {
      const { dataUrl, mimeType } = await item.load();
      onAdd({ id: item.refId, name: item.name, dataUrl, mimeType, stored: item.stored });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPending((s) => {
        const next = new Set(s);
        next.delete(item.refId);
        return next;
      });
    }
  };

  return (
    <div className="space-y-2" data-testid="ad-studio-search">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <input
          type="search"
          aria-label="Find references"
          data-testid="ad-studio-search-input"
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
          placeholder="Find references, e.g. Napper on a bed, cozy"
          maxLength={MAX_SEARCH_CHARS}
          value={query}
          onChange={(e) => onType(e.target.value)}
        />
      </form>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={includeVault} onChange={(e) => onToggleVault(e.target.checked)} data-testid="ad-studio-search-vault" />
        Also search the Vault
      </label>
      {searching && (
        <p className="text-xs text-muted-foreground" role="status">
          Searching…
        </p>
      )}
      {error && (
        <p className="text-xs text-destructive" role="alert" data-testid="ad-studio-search-error">
          {error}
        </p>
      )}
      {!searching && !error && items && items.length === 0 && (
        <p className="text-xs text-muted-foreground" data-testid="ad-studio-search-empty">
          No matches
        </p>
      )}
      {items && items.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="ad-studio-search-results">
          {items.map((item) => {
            const added = refs.some((r) => r.id === item.refId);
            return (
              <button
                key={item.key}
                type="button"
                title={item.title}
                aria-label={added ? `${item.name} from ${item.source} (added)` : `Add ${item.name} from ${item.source}`}
                aria-pressed={added}
                data-testid="ad-studio-search-result"
                data-source={item.source.toLowerCase()}
                disabled={added || pending.has(item.refId) || refs.length >= max}
                onClick={() => void add(item)}
                className="relative h-16 w-16 shrink-0 overflow-hidden rounded border disabled:opacity-50"
              >
                {urls[item.key] ? <img src={urls[item.key]} alt="" className="h-full w-full object-cover" /> : <span className="block h-full w-full bg-muted" />}
                <span className="absolute bottom-0 left-0 right-0 bg-background/80 text-[10px] leading-tight">{item.source}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
