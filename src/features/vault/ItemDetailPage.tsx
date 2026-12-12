import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useRolePrefix } from "@/hooks/useRolePath";
import { useClientPreview } from "@/hooks/useClientPreviewMode";
import { cn } from "@/lib/utils";
import { EmptyState, LoadingState, PageShell } from "@/components/page-kit";
import { AdaptVaultAdControl } from "@/features/ad-studio/AdaptVaultAdControl";
import { Button } from "@/components/ui/button";
import {
  PLATFORM_COLORS,
  PLATFORM_LABELS,
  STATUS_LABELS,
  VAULT_PROCESSING_STATUSES,
  type InspirationItem,
} from "./types/vault";
import { useItemStatus } from "./hooks/useItemStatus";
import { FrameworkPanel, type FrameworkRow } from "./components/FrameworkPanel";
import { TagInput } from "./components/TagInput";
import { AddToBoardModal } from "./components/AddToBoardModal";
import { SendToClickUpDialog } from "./components/SendToClickUpDialog";
import { ClickUpSends } from "./components/ClickUpSends";
import { CopyButton } from "./components/CopyButton";
import { VaultShareControl } from "./components/VaultShareControl";
import { safeExternalHref } from "@/lib/safe-url";
import { useServerDraft } from "./hooks/useServerDraft";
import { newestFirst } from "./newestFirst";
import { embedRows } from "./embedRows";
import type { TablesUpdate } from "@/integrations/supabase/types";

interface TranscriptRow {
  id: string;
  item_id: string;
  cleaned_script: string | null;
  duration_seconds?: number | null;
  word_count?: number | null;
}

type ItemDetail = InspirationItem & {
  inspiration_transcripts: TranscriptRow[];
  inspiration_frameworks: FrameworkRow[];
};

/** Item detail page for a Vault inspiration item.
 *
 * Matches the route LibraryPage's InspirationCard links to:
 *   `${prefix}/ad-library/:id`.
 *
 * Behaviour parity with Creative Vault's ItemDetailPage stripped to the
 * surface area US-007 calls for:
 *   • Preview (video or thumbnail), platform badge, creator handle, source link
 *   • Inline tag editing (TagInput)
 *   • Tabs: Script · Framework · Analysis
 *   • Re-analyze button → calls vault-analyze edge function
 *   • Back navigation that uses browser history (preserves library scroll)
 */
export default function ItemDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const prefix = useRolePrefix();
  const queryClient = useQueryClient();
  const { user, isBuilder, isEmployee } = useAuth();
  const { isClientPreview } = useClientPreview();

  // Local optimistic flag so the re-analyze button disables immediately even
  // before the item row's status flips on the server.
  const [reanalyzeInFlight, setReanalyzeInFlight] = useState(false);
  const [addToBoardOpen, setAddToBoardOpen] = useState(false);
  const [clickUpOpen, setClickUpOpen] = useState(false);
  // The src the player gave up on. Compared to the current src so a fresh signed URL gets a fresh try.
  const [failedVideoSrc, setFailedVideoSrc] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["vault-item", id],
    enabled: !!id && !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inspiration_items")
        .select(
          `*,
           inspiration_transcripts(*),
           inspiration_frameworks(*)`,
        )
        .eq("id", id!)
        .single();
      if (error) throw error;
      // One row per item is enforced in the database; newest first is the fallback (audit 4.3).
      // Both embeds come back as a single object (or null), not an array, now that item_id is
      // unique on each table, so they go through embedRows before sorting.
      if (data) {
        const row = data as { inspiration_transcripts?: { created_at?: string }[]; inspiration_frameworks?: { created_at?: string }[] };
        row.inspiration_transcripts = embedRows(row.inspiration_transcripts);
        row.inspiration_frameworks = embedRows(row.inspiration_frameworks);
        row.inspiration_transcripts = newestFirst(row.inspiration_transcripts);
        row.inspiration_frameworks = newestFirst(row.inspiration_frameworks);
      }
      // share_token / shared_at / saved_by live on inspiration_items but aren't
      // in the generated types.ts (vault tables are hand-typed in types/vault.ts),
      // so the row type doesn't overlap ItemDetail — cast through unknown.
      return data as unknown as ItemDetail;
    },
  });

  // ── Editable field drafts ───────────────────────────────────────────────────
  // Each follows the server until the user types, saves on blur only after typing, and resets
  // when the item changes (audit 4.2). Declared after `data` (temporal dead zone).
  const scriptField = useServerDraft(data?.inspiration_transcripts?.[0]?.cleaned_script, id);
  const scriptAnalysisField = useServerDraft(data?.script_analysis, id);
  const visualAnalysisField = useServerDraft(data?.visual_analysis, id);

  const isProcessing = data ? VAULT_PROCESSING_STATUSES.has(data.status) : false;
  // Poll while the item is mid-pipeline so Transcript/Framework/Analysis tabs
  // populate without a manual refresh.
  useItemStatus(isProcessing ? (id ?? null) : null);

  // Reset the local in-flight flag once the server flips status off
  // "analyzing" — the row update arrives via the useItemStatus poller.
  useEffect(() => {
    if (data && !VAULT_PROCESSING_STATUSES.has(data.status)) {
      setReanalyzeInFlight(false);
    }
  }, [data]);

  // Signed URL for storage-backed media. Always preferred over video_url — CDN
  // URLs (especially Facebook fbcdn.net) expire within hours, while the signed
  // storage URL is refreshed every 50 min via staleTime. Enabled for all video
  // file_paths regardless of whether a (possibly stale) video_url also exists.
  const { data: signedUrl } = useQuery({
    queryKey: ["vault-item-signed-url", data?.file_path],
    enabled: !!data?.file_path && !/\.(jpg|jpeg|png|gif|webp|avif)$/i.test(data?.file_path ?? ""),
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data: result, error } = await supabase.storage
        .from("inspiration-media")
        .createSignedUrl(data!.file_path!, 3600);
      if (error) throw error;
      return result.signedUrl;
    },
  });

  // Signed URL for the stored still (thumbnail_path). Needed because analytics
  // saves (vault-save-creative) store the still in storage but never populate the
  // thumbnail_url / video_url columns — and for image-only items the file_path
  // signed-URL query above is disabled (it targets videos). Without this, an
  // image-only item has no URL to render and shows "No preview" despite the image
  // being saved. Storage signed URLs also outlive expiring CDN links.
  const { data: signedThumbnailUrl } = useQuery({
    queryKey: ["vault-item-signed-thumb", data?.thumbnail_path],
    enabled: !!data?.thumbnail_path,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data: result, error } = await supabase.storage
        .from("inspiration-media")
        .createSignedUrl(data!.thumbnail_path!, 3600);
      if (error) throw error;
      return result.signedUrl;
    },
  });

  const reanalyze = useMutation({
    mutationFn: async () => {
      if (!id) throw new Error("No item id");
      setReanalyzeInFlight(true);

      const { error: delErr } = await supabase
        .from("inspiration_frameworks")
        .delete()
        .eq("item_id", id);
      if (delErr) throw delErr;

      // Mark the row 'analyzing' BEFORE calling vault-analyze — never after.
      // vault-analyze runs synchronously and writes the terminal status
      // ('ready', or 'error' on throw) itself before it responds. Writing
      // 'analyzing' *after* awaiting it therefore clobbers that just-written
      // result and pins the item at 'analyzing' forever, even on success. Set it
      // first (so the UI reflects in-flight work), let the function's terminal
      // write land last, and revert to 'error' only if the call never completes.
      const { data: statusData, error: statusErr } = await supabase
        .from("inspiration_items")
        .update({ status: "analyzing", error_message: null })
        .eq("id", id)
        .select("id");
      if (statusErr) throw statusErr;
      if (!statusData?.length) {
        throw new Error("Re-analyze failed: could not update item status");
      }
      queryClient.invalidateQueries({ queryKey: ["vault-item", id] });

      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
      const {
        data: { session },
      } = await supabase.auth.getSession();

      // Revert the row to 'error' if the call can't complete, so a failed
      // re-analyze can never leave the item stuck at 'analyzing'.
      const revertToError = async (message: string) => {
        await supabase
          .from("inspiration_items")
          .update({ status: "error", error_message: message })
          .eq("id", id);
      };

      let res: Response;
      try {
        res = await fetch(`${supabaseUrl}/functions/v1/vault-analyze`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session?.access_token ?? ""}`,
          },
          body: JSON.stringify({ item_id: id }),
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Re-analyze request failed to reach the server";
        await revertToError(msg);
        throw e;
      }

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const msg = body.error ?? `vault-analyze returned ${res.status}`;
        await revertToError(msg);
        throw new Error(msg);
      }

      // Success: vault-analyze has already written the terminal status. Just
      // refetch to pick it up — do NOT write 'analyzing' here.
      queryClient.invalidateQueries({ queryKey: ["vault-item", id] });
    },
    onSuccess: () => {
      setReanalyzeInFlight(false);
      toast.success("Re-analysis complete");
    },
    onError: (err) => {
      setReanalyzeInFlight(false);
      toast.error(err instanceof Error ? err.message : "Re-analyze failed");
    },
  });

  const saveScript = useMutation({
    mutationFn: async ({
      transcriptId,
      value,
    }: {
      transcriptId: string;
      value: string;
    }) => {
      const { error } = await supabase
        .from("inspiration_transcripts")
        .update({ cleaned_script: value })
        .eq("id", transcriptId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vault-item", id] });
      toast.success("Saved");
    },
    onError: () => toast.error("Failed to save"),
  });

  const saveItemField = useMutation({
    mutationFn: async ({
      field,
      value,
    }: {
      field: "script_analysis" | "visual_analysis";
      value: string;
    }) => {
      const { error } = await supabase
        .from("inspiration_items")
        // field is one of the two analysis columns (typed above).
        .update({ [field]: value } as TablesUpdate<"inspiration_items">)
        .eq("id", id!);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vault-item", id] });
      toast.success("Saved");
    },
    onError: () => toast.error("Failed to save"),
  });

  const saveFrameworkField = useMutation({
    mutationFn: async ({
      frameworkId,
      field,
      value,
    }: {
      frameworkId: string;
      field: string;
      value: string;
    }) => {
      const { error } = await supabase
        .from("inspiration_frameworks")
        .update({ [field]: value } as TablesUpdate<"inspiration_frameworks">)
        .eq("id", frameworkId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vault-item", id] });
      toast.success("Saved");
    },
    onError: () => toast.error("Failed to save"),
  });

  const toggleHookSaved = useMutation({
    mutationFn: async ({
      field,
      value,
    }: {
      field: "hook_verbal_saved" | "hook_text_saved" | "hook_visual_saved";
      value: boolean;
    }) => {
      const { error } = await supabase
        .from("inspiration_items")
        // field is one of the three hook flags (typed above).
        .update({ [field]: value } as TablesUpdate<"inspiration_items">)
        .eq("id", id!);
      if (error) throw error;
    },
    onSuccess: (_, { value }) => {
      queryClient.invalidateQueries({ queryKey: ["vault-item", id] });
      // Bust the hooks page cache so the new star shows up immediately.
      queryClient.invalidateQueries({ queryKey: ["vault-hooks"] });
      toast.success(value ? "Hook saved to library" : "Removed from library");
    },
    onError: () => toast.error("Failed to update hook"),
  });

  if (isLoading) {
    return (
      <>
        <PageShell>
          <LoadingState label="Loading item" />
        </PageShell>
      </>
    );
  }

  if (error || !data) {
    // Only a real "no such row" (PGRST116 from .single()) is "not found". Any other failure is a
    // load problem, and saying "not found" for it hid the real cause of broken item pages.
    const notFound = !error || (error as { code?: string }).code === "PGRST116";
    return (
      <>
        <PageShell>
          <EmptyState icon={<AlertCircle className="w-8 h-8 text-destructive" />} title={notFound ? "Item not found" : "This item could not be loaded"} action={<Link
            to={`${prefix}/ad-library`}
            className="text-primary text-sm hover:underline"
          >
            Back to library
          </Link>} />
        </PageShell>
      </>
    );
  }

  const transcriptRow = data.inspiration_transcripts?.[0] ?? null;
  const frameworkRow = data.inspiration_frameworks?.[0] ?? null;
  const platformKey = data.platform ?? "unknown";
  // A static image upload has no video_url — its signed file URL is the image, not
  // a video. Render it in an <img>, not a <video> (which would show a broken player).
  const isImageFile = /\.(jpg|jpeg|png|gif|webp|avif)$/i.test(data.file_path ?? "");
  // Prefer the signed stored still (durable), then the signed file (image-only
  // items), then the CDN thumbnail. Covers analytics saves whose thumbnail_url /
  // video_url columns are never populated — the image lives only in storage.
  const imageSrc =
    signedThumbnailUrl ?? (isImageFile ? signedUrl : null) ?? data.thumbnail_url ?? null;
  const reanalyzeDisabled = reanalyzeInFlight || reanalyze.isPending || isProcessing;
  const createdAt = new Date(data.created_at);

  // Use browser history for back navigation so the library page restores its
  // scroll position. Fall back to the library route if there's no history.
  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate(`${prefix}/ad-library`);
    }
  };

  return (
    <>
      <PageShell>
        {/* Header bar */}
        <header className="flex items-center gap-3 mb-6">
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={handleBack} aria-label="Back to library">
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={cn(
                "text-xs font-medium px-2 py-0.5 rounded-full shrink-0",
                PLATFORM_COLORS[platformKey] ?? PLATFORM_COLORS.unknown,
              )}
            >
              {PLATFORM_LABELS[platformKey] ?? PLATFORM_LABELS.unknown}
            </span>
            {data.creator_handle && (
              <span className="text-sm text-muted-foreground truncate">
                @{data.creator_handle}
              </span>
            )}
            <span className="text-xs text-muted-foreground">
              {createdAt.toLocaleDateString()}
            </span>
            <div className="ml-auto flex items-center gap-1">
              {(isBuilder || isEmployee) && !isClientPreview && <AdaptVaultAdControl itemId={data.id} prefix={prefix} />}
              {safeExternalHref(data.source_url) && (
                <a
                  href={safeExternalHref(data.source_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1.5 rounded hover:bg-muted transition-colors text-muted-foreground"
                  title="Open original"
                  aria-label="Open original"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>
          </div>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-8">
          {/* Left: preview + tags */}
          <div className="space-y-4">
            <div className="rounded-xl overflow-hidden bg-muted aspect-[9/16]">
              {!isImageFile && (signedUrl || data.video_url) ? (
                // `key` is load-bearing: signedUrl arrives from a query AFTER first
                // paint, so this element first mounts against the fbcdn video_url
                // and then swaps src. A media element does NOT reload on a src
                // change, so without a key the browser kept showing the expired CDN
                // source and the durable signed URL never took effect. Keying on the
                // resolved src forces a fresh media-element lifecycle.
                failedVideoSrc === (signedUrl ?? data.video_url) ? (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-4 text-center text-muted-foreground text-sm">
                    <AlertCircle className="w-6 h-6" />
                    <span>This video can no longer be played.</span>
                    {safeExternalHref(data.source_url) && (
                      <a
                        href={safeExternalHref(data.source_url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline"
                      >
                        Open the original
                      </a>
                    )}
                  </div>
                ) : (
                  <video
                    key={signedUrl ?? data.video_url ?? "no-video-src"}
                    src={signedUrl ?? data.video_url ?? undefined}
                    controls
                    poster={signedThumbnailUrl ?? data.thumbnail_url ?? undefined}
                    onError={() => setFailedVideoSrc(signedUrl ?? data.video_url ?? null)}
                    className="w-full h-full object-contain"
                  />
                )
              ) : imageSrc ? (
                <img
                  src={imageSrc}
                  alt={data.title ?? "Inspiration"}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-muted-foreground text-sm">
                  No preview
                </div>
              )}
            </div>

            {data.status !== "ready" && (
              <div
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-2 text-sm",
                  data.status === "error"
                    ? "bg-destructive/10 text-destructive"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {isProcessing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <AlertCircle className="w-4 h-4" />
                )}
                <span>{STATUS_LABELS[data.status] ?? data.status}</span>
                {data.error_message && (
                  <span className="text-xs break-words">{data.error_message}</span>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Tags
              </p>
              <TagInput itemId={data.id} />
            </div>
          </div>

          {/* Right: metadata + tabs */}
          <div>
            <div className="mb-6 space-y-1">
              {data.brand_name && (
                <h2 className="text-xl font-bold leading-snug">
                  {data.brand_name}
                </h2>
              )}
              {data.title && !data.brand_name && (
                <h2 className="text-xl font-bold leading-snug">{data.title}</h2>
              )}
              {(data.industry || data.ad_format) && (
                <div className="flex flex-wrap gap-1.5">
                  {data.industry && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground uppercase tracking-wide">
                      {data.industry}
                    </span>
                  )}
                  {data.ad_format && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground uppercase tracking-wide">
                      {data.ad_format}
                    </span>
                  )}
                </div>
              )}
              {data.target_audience && (
                <p className="text-sm text-muted-foreground">
                  {data.target_audience}
                </p>
              )}
            </div>

            {/* Re-analyze action — disabled while pipeline is in flight or no
                framework can be regenerated yet. */}
            <div className="mb-6 flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => reanalyze.mutate()}
                disabled={reanalyzeDisabled}
                aria-label="Re-analyze item"
              >
                <RefreshCw
                  className={cn(
                    "w-3.5 h-3.5",
                    (reanalyze.isPending || reanalyzeInFlight) && "animate-spin",
                  )}
                />
                {reanalyzeInFlight || isProcessing
                  ? "Analyzing…"
                  : frameworkRow
                    ? "Re-analyze"
                    : "Run analysis"}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setAddToBoardOpen(true)} aria-label="Add to board">
                <LayoutGrid className="w-3.5 h-3.5" />
                Add to board
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setClickUpOpen(true)}>
                <Send className="w-3.5 h-3.5" />
                Send to ClickUp
              </Button>
              <VaultShareControl itemId={data.id} shareToken={data.share_token} />
              {!frameworkRow && !isProcessing && (
                <span className="text-xs text-muted-foreground">
                  No framework yet. Click to run vault-analyze.
                </span>
              )}
            </div>

            <ClickUpSends itemId={data.id} />

            <Tabs.Root
              defaultValue={
                frameworkRow
                  ? "framework"
                  : transcriptRow
                    ? "script"
                    : "analysis"
              }
            >
              <Tabs.List className="flex border-b border-border mb-6">
                {(["script", "framework", "analysis"] as const).map((t) => (
                  <Tabs.Trigger
                    key={t}
                    value={t}
                    className="px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors data-[state=active]:border-primary data-[state=active]:text-primary border-transparent text-muted-foreground hover:text-foreground capitalize"
                  >
                    {t}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>

              <Tabs.Content value="script">
                {transcriptRow ? (
                  <div className="space-y-2">
                    <div className="relative">
                      <div className="absolute top-2 right-2 z-10">
                        <CopyButton text={scriptField.value} />
                      </div>
                      <textarea
                        value={scriptField.value}
                        onFocus={scriptField.onFocus}
                        onChange={(e) => scriptField.onChange(e.target.value)}
                        onBlur={() =>
                          scriptField.onBlur((value) => {
                            if (transcriptRow?.id) {
                              saveScript.mutate({ transcriptId: transcriptRow.id, value });
                            }
                          })
                        }
                        placeholder="No script extracted yet."
                        className="w-full min-h-[300px] font-sans text-sm leading-relaxed text-foreground bg-muted rounded-lg p-4 pr-9 border-0 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
                      />
                    </div>
                    {(transcriptRow.duration_seconds ||
                      transcriptRow.word_count) && (
                      <p className="text-xs text-muted-foreground">
                        {transcriptRow.duration_seconds
                          ? `${Math.round(transcriptRow.duration_seconds)}s · `
                          : ""}
                        {transcriptRow.word_count ?? 0} words
                      </p>
                    )}
                  </div>
                ) : isProcessing ? (
                  <div className="flex items-center gap-2 text-muted-foreground text-sm">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Processing…
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    No transcript yet.
                  </p>
                )}
              </Tabs.Content>

              <Tabs.Content value="framework">
                {frameworkRow ? (
                  <FrameworkPanel
                    framework={frameworkRow}
                    hookVerbalSaved={data.hook_verbal_saved}
                    hookTextSaved={data.hook_text_saved}
                    hookVisualSaved={data.hook_visual_saved}
                    onToggleHookStar={(field, value) =>
                      toggleHookSaved.mutate({ field, value })
                    }
                    onSave={(field, value) => {
                      if (frameworkRow?.id) {
                        saveFrameworkField.mutate({
                          frameworkId: frameworkRow.id,
                          field,
                          value,
                        });
                      }
                    }}
                  />
                ) : isProcessing ? (
                  <div className="flex items-center gap-2 text-muted-foreground text-sm">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Extracting framework…
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    No framework extracted yet. Click "Run analysis" above.
                  </p>
                )}
              </Tabs.Content>

              <Tabs.Content value="analysis">
                <div className="space-y-6">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                        Script Analysis
                      </h3>
                      <CopyButton text={scriptAnalysisField.value} />
                    </div>
                    <textarea
                      value={scriptAnalysisField.value}
                      onFocus={scriptAnalysisField.onFocus}
                      onChange={(e) => scriptAnalysisField.onChange(e.target.value)}
                      onBlur={() =>
                        scriptAnalysisField.onBlur((value) =>
                          saveItemField.mutate({ field: "script_analysis", value }),
                        )
                      }
                      placeholder="No script analysis yet."
                      className="w-full min-h-[180px] text-sm leading-relaxed whitespace-pre-wrap rounded-lg bg-muted p-4 border-0 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-widest text-sky-600 dark:text-sky-400">
                        Visual Analysis
                      </h3>
                      <CopyButton text={visualAnalysisField.value} />
                    </div>
                    <textarea
                      value={visualAnalysisField.value}
                      onFocus={visualAnalysisField.onFocus}
                      onChange={(e) => visualAnalysisField.onChange(e.target.value)}
                      onBlur={() =>
                        visualAnalysisField.onBlur((value) =>
                          saveItemField.mutate({ field: "visual_analysis", value }),
                        )
                      }
                      placeholder="No visual analysis yet."
                      className="w-full min-h-[180px] text-sm leading-relaxed whitespace-pre-wrap rounded-lg bg-muted p-4 border border-sky-200 dark:border-sky-900 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
                    />
                  </div>
                </div>
              </Tabs.Content>
            </Tabs.Root>
          </div>
        </div>
      </PageShell>

      <AddToBoardModal
        itemId={data.id}
        open={addToBoardOpen}
        onOpenChange={setAddToBoardOpen}
      />

      <SendToClickUpDialog
        open={clickUpOpen}
        onOpenChange={setClickUpOpen}
        itemId={data.id}
        itemTitle={data.title || data.brand_name || ""}
        onSent={() => queryClient.invalidateQueries({ queryKey: ["vault-clickup-sends", data.id] })}
      />
    </>
  );
}
