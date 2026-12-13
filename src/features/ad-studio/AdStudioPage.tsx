/**
 * Ad Studio (project verdanote-ad-studio, US-005 and US-006). Staff only.
 *
 * Pick a client, add reference images and a brief, generate a static ad, split it into editable
 * layers, edit and export 1:1, 4:5 or 9:16 PNGs. Generation runs on the server through
 * ad-studio-generate (the Gemini key never reaches the browser). Picking a client loads its brand
 * kit: its fonts are registered from private storage, listed first in the font menu and used for
 * new and recognized text; its colors become swatches and go into the brief. Its saved reference
 * library (US-010) shows as a strip under the reference images; a click adds one as a reference.
 * "Add from Vault" (US-012) opens a picker of the caller's Vault items. Vault and library picks are
 * sent to the server by row id (stored references); only uploaded files go inline.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { Brief } from "@/hooks/useBriefsApi";
import { loadedFacesFor } from "@/lib/brand-fonts";
import type { BrandKitSummary } from "@/lib/brandKits";
import { AdCanvas } from "./AdCanvas";
import { fontMenu, withBrandBrief, type BrandContext } from "./brandBrief";
import { decomposeUpload, generateAd, type AdBuildResult } from "./engine/decompose";
import { exportPng, fontFileToDataUrl } from "./engine/export";
import { canRedo, canUndo, createHistory, pushHistory, redo, undo, type History } from "./engine/history";
import {
  adaptLayersForAspect,
  extractNativeSvgTextNodes,
  inlineTextUses,
  pinNativeTextFonts,
  updateNativeSvgTextNode,
  type NativeFontChoice,
} from "./engine/render";
import { createTextLayer } from "./engine/text";
import { ASPECTS, DEFAULT_FONT_STACK, type Aspect, type Composition, type Layer, type NativeSvgLayer, type ReferenceImage, type TextLayer } from "./engine/types";
import { makeGeminiCall } from "./geminiClient";
import { ReferenceLibraryStrip } from "./ReferenceLibraryStrip";
import { ReferenceSearch } from "./ReferenceSearch";
import { sanitizeSvgFragment } from "./sanitizeSvg";
import { useBrandKit, useBrandKitAccounts } from "./useBrandKit";
import { VaultReferencePicker } from "./VaultReferencePicker";
import { adaptationBriefText, loadVaultAdaptation } from "./vaultAdaptation";
import { loadReviewedReferences, reviewedBriefText } from "./reviewedBrief";

const EMPTY: Composition = { aspect: "1:1", bgDataUrl: null, bgFallbackColor: "#F3EFE6", layers: [], nativeSvgDefs: "" };
const ASPECT_LIST: Aspect[] = ["1:1", "4:5", "9:16"];
const FONT_MIME: Record<string, string> = { otf: "font/otf", ttf: "font/ttf", woff: "font/woff", woff2: "font/woff2" };

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error("Could not read the file"));
    r.readAsDataURL(file);
  });
}

/** Vector text by size: headline-size text takes the display font, the rest the body font. */
function nativeFontChoice(brand: BrandContext | null): NativeFontChoice | null {
  return brand ? { headline: brand.headlineFamily, body: brand.bodyFamily } : null;
}

/**
 * Sanitize model SVG, then pin the font of every vector text node: the brand font when a client is
 * picked, else the node's own font, so the page stylesheet never replaces it on screen.
 */
function cleanResult(r: AdBuildResult, brand: BrandContext | null): AdBuildResult {
  return {
    ...r,
    nativeSvgDefs: sanitizeSvgFragment(r.nativeSvgDefs),
    layers: r.layers.map((l) =>
      l.kind === "native-svg-node"
        ? pinNativeTextFonts(
            inlineTextUses({ ...l, rawNodeSvg: sanitizeSvgFragment(l.rawNodeSvg) }, sanitizeSvgFragment(r.nativeSvgDefs)),
            nativeFontChoice(brand),
            r.nativeSvgDefs,
          )
        : l,
    ),
  };
}

export interface ExportedAd {
  blob: Blob;
  aspect: Aspect;
  width: number;
  height: number;
  fileName: string;
}

export default function AdStudioPage({
  onExported,
  onClientChange,
  adaptation,
  reviewedBrief,
  onAdaptationClientChange,
}: {
  onExported?: (ad: ExportedAd, brand: BrandContext | null) => void | Promise<void>;
  onClientChange?: (client: { accountId: string; name: string } | null) => void;
  adaptation?: { vaultItemId: string; accountId: string } | null;
  reviewedBrief?: Brief | null;
  onAdaptationClientChange?: (accountId: string) => void;
}) {
  const { accounts, error: accountsError, loading: accountsLoading } = useBrandKitAccounts();
  const [selectedAccount, setAccount] = useState<BrandKitSummary | null>(null);
  const sourceVaultId = adaptation?.vaultItemId;
  const account = adaptation ? accounts.find((a) => a.account_id === adaptation.accountId) ?? null : selectedAccount;
  const { brand, loading: brandLoading, error: brandError, failedFonts } = useBrandKit(account);
  useEffect(() => {
    onClientChange?.(account ? { accountId: account.account_id, name: account.name } : null);
  }, [account, onClientChange]);

  const [composition, setComposition] = useState<Composition>(EMPTY);
  const [history, setHistory] = useState<History>(() => createHistory(EMPTY));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refs, setRefs] = useState<ReferenceImage[]>([]);
  const [vaultOpen, setVaultOpen] = useState(false);
  /** Add a picked reference once, up to six. */
  const addRef = useCallback((ref: ReferenceImage) => setRefs((r) => (r.some((x) => x.id === ref.id) || r.length >= 6 ? r : [...r, ref])), []);
  const [brief, setBrief] = useState("");
  const [adaptationState, setAdaptationState] = useState<"loading" | "ready" | "error">(adaptation ? "loading" : "ready");
  const [adaptationMessage, setAdaptationMessage] = useState("");
  const [adaptationAttempt, setAdaptationAttempt] = useState(0);
  useEffect(() => {
    if (!sourceVaultId || !account) return;
    let cancelled = false;
    setAdaptationState("loading");
    setAdaptationMessage("");
    const pending = reviewedBrief
      ? loadReviewedReferences(sourceVaultId, account.account_id, reviewedBrief.ad_studio_reference_ids ?? [])
        .then((refs) => ({ refs, text: reviewedBriefText(reviewedBrief.content) }))
      : loadVaultAdaptation(sourceVaultId, account)
        .then((draft) => ({ refs: draft.refs, text: adaptationBriefText(draft.brief) }));
    void pending.then((draft) => {
      if (cancelled) return;
      setRefs((existing) => [...draft.refs, ...existing.filter((ref) => !draft.refs.some(({ id }) => id === ref.id))].slice(0, 6));
      setBrief((existing) => existing || draft.text);
      if (reviewedBrief && draft.refs.length < (reviewedBrief.ad_studio_reference_ids?.length ?? 0) + 1) {
        setAdaptationMessage("Some saved product references are unavailable.");
      } else if (!reviewedBrief && draft.refs.length === 1) {
        setAdaptationMessage("No matching product images were found for this client.");
      }
      setAdaptationState("ready");
    }).catch((error: unknown) => {
      if (cancelled) return;
      setAdaptationMessage(error instanceof Error ? error.message : "Could not prepare this Vault ad.");
      setAdaptationState("error");
    });
    return () => { cancelled = true; };
  }, [account, sourceVaultId, adaptationAttempt, reviewedBrief]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const refInput = useRef<HTMLInputElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);

  // After a new ad is drawn, measure its vector text and give headline-size text the display font.
  const pendingPin = useRef<BrandContext | null>(null);
  const onRendered = useCallback((root: ShadowRoot, displayScale: number) => {
    const brandToPin = pendingPin.current;
    if (!brandToPin || displayScale <= 0) return;
    pendingPin.current = null;
    setComposition((c) => {
      const measured = new Map<string, number[]>();
      let max = 0;
      for (const l of c.layers) {
        if (l.kind !== "native-svg-node") continue;
        const texts = Array.from(root.querySelectorAll(`[data-layer-id="${CSS.escape(l.id)}"] text`));
        const sizes = texts.map((el) => {
          const px = parseFloat(getComputedStyle(el).fontSize) || 0;
          const ctm = (el as SVGGraphicsElement).getScreenCTM?.();
          const screen = px * (ctm ? Math.hypot(ctm.a, ctm.b) : displayScale);
          return screen / displayScale;
        });
        sizes.forEach((s) => (max = Math.max(max, s)));
        measured.set(l.id, sizes);
      }
      if (measured.size === 0) return c;
      // Headline size is relative to this ad: the biggest text and anything close to it.
      const threshold = Math.max(40, max * 0.6);
      const next = {
        ...c,
        layers: c.layers.map((l) =>
          l.kind === "native-svg-node" && measured.has(l.id)
            ? pinNativeTextFonts(l, { headline: brandToPin.headlineFamily, body: brandToPin.bodyFamily, headlineMinSize: threshold, sizes: measured.get(l.id) }, c.nativeSvgDefs)
            : l,
        ),
      };
      setHistory((h) => pushHistory(h, next));
      return next;
    });
  }, []);
  const selected = composition.layers.find((l) => l.id === selectedId) ?? null;
  const fonts = useMemo(() => fontMenu(brand), [brand]);
  const primaryColor = brand?.kit.colors[0]?.hex;

  const commit = useCallback((next: Composition) => {
    setComposition(next);
    setHistory((h) => pushHistory(h, next));
  }, []);

  const patchLayer = useCallback((id: string, patch: Partial<Layer>, record = true) => {
    setComposition((c) => {
      const next = { ...c, layers: c.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)) };
      if (record) setHistory((h) => pushHistory(h, next));
      return next;
    });
  }, []);

  const recordCurrent = useCallback(() => setComposition((c) => (setHistory((h) => pushHistory(h, c)), c)), []);

  const textDefaults = useMemo(
    () => (brand ? { headlineFamily: brand.headlineFamily, fontFamily: brand.bodyFamily, textColor: primaryColor } : undefined),
    [brand, primaryColor],
  );

  const applyResult = (r: AdBuildResult) => {
    const clean = cleanResult(r, brand);
    commit({ ...composition, bgDataUrl: clean.bgDataUrl, layers: clean.layers, nativeSvgDefs: clean.nativeSvgDefs });
    setSelectedId(clean.selectedId);
    setStatus(clean.summary);
    pendingPin.current = brand && clean.layers.some((l) => l.kind === "native-svg-node") ? brand : null;
  };

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(true);
    setStatus(label);
    try {
      await work();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatus(`Failed: ${msg}`);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const onGenerate = () =>
    run("Generating…", async () => {
      const result = await generateAd({
        call: makeGeminiCall(account?.account_id ?? null, crypto.randomUUID(), reviewedBrief?.id),
        aspect: composition.aspect,
        brief: withBrandBrief(brief || "A clean, scroll-stopping product static.", brand),
        refs,
        textDefaults,
        onStatus: setStatus,
      });
      applyResult(result);
    });

  const onUploadFlat = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const dataUrl = await readAsDataUrl(file);
    await run("Splitting into layers…", async () => {
      applyResult(await decomposeUpload({ call: makeGeminiCall(account?.account_id ?? null, crypto.randomUUID()), aspect: composition.aspect, dataUrl, mimeType: file.type, textDefaults, onStatus: setStatus }));
    });
  };

  const onAddRefs = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith("image/"));
    e.target.value = "";
    const added = await Promise.all(
      files.map(async (f) => ({ id: crypto.randomUUID(), name: f.name, mimeType: f.type, dataUrl: await readAsDataUrl(f) })),
    );
    setRefs((r) => [...r, ...added].slice(0, 6));
  };

  const addText = () => {
    const layer = createTextLayer(
      {
        name: "Headline",
        text: "Your headline here",
        fontFamily: brand?.headlineFamily || DEFAULT_FONT_STACK,
        ...(primaryColor ? { textColor: primaryColor } : {}),
      },
      composition.aspect,
    );
    commit({ ...composition, layers: [...composition.layers, layer] });
    setSelectedId(layer.id);
  };

  const deleteLayer = useCallback(
    (id: string) => {
      setComposition((c) => {
        const next = { ...c, layers: c.layers.filter((l) => l.id !== id) };
        setHistory((h) => pushHistory(h, next));
        return next;
      });
      setSelectedId((s) => (s === id ? null : s));
    },
    [],
  );

  const moveLayer = (id: string, dir: 1 | -1) => {
    const i = composition.layers.findIndex((l) => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= composition.layers.length) return;
    const layers = [...composition.layers];
    [layers[i], layers[j]] = [layers[j], layers[i]];
    commit({ ...composition, layers });
  };

  const setAspect = (aspect: Aspect) => {
    if (aspect === composition.aspect) return;
    commit({ ...composition, aspect, layers: adaptLayersForAspect(composition.layers, composition.aspect, aspect) });
  };

  const onUndo = useCallback(() => {
    setHistory((h) => {
      const r = undo(h);
      if (r.snapshot) setComposition(r.snapshot);
      return r.history;
    });
  }, []);
  const onRedo = useCallback(() => {
    setHistory((h) => {
      const r = redo(h);
      if (r.snapshot) setComposition(r.snapshot);
      return r.history;
    });
  }, []);

  // Keyboard: delete, nudge, undo/redo. Ignored while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if (!selectedId) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteLayer(selectedId);
        return;
      }
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) {
        e.preventDefault();
        const l = composition.layers.find((x) => x.id === selectedId);
        if (l) patchLayer(selectedId, { x: l.x + d[0], y: l.y + d[1] });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, composition.layers, deleteLayer, onUndo, onRedo, patchLayer]);

  const onExport = () =>
    run("Exporting…", async () => {
      // Families in use: text layers, and the first family of every vector text node.
      const used = new Set(
        composition.layers.flatMap((l) =>
          l.kind === "text"
            ? [l.fontFamily]
            : l.kind === "native-svg-node"
              ? extractNativeSvgTextNodes(l.rawNodeSvg).map((n) => n.fontFamily.split(",")[0].replace(/["']/g, "").trim())
              : [],
        ),
      );
      const faces = await loadedFacesFor(used);
      const embeddedFonts = faces.map((f) => {
        const ext = (f.storagePath.split(".").pop() ?? "").toLowerCase();
        return { family: f.family, weight: f.weight, style: f.style, dataUrl: fontFileToDataUrl(f.data, FONT_MIME[ext] ?? "font/otf") };
      });
      const blob = await exportPng(composition, { embeddedFonts });
      const dim = ASPECTS[composition.aspect];
      const fileName = `${(account?.name ?? "ad").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${composition.aspect.replace(":", "x")}.png`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.dataset.testid = "ad-export-link";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      await onExported?.({ blob, aspect: composition.aspect, width: dim.width, height: dim.height, fileName }, brand);
      setStatus(brand ? `Exported ${fileName} and saved it to ${brand.clientName}'s history` : `Exported ${fileName}`);
    });

  const text = selected?.kind === "text" ? (selected as TextLayer) : null;
  const vector = selected?.kind === "native-svg-node" ? (selected as NativeSvgLayer) : null;
  const vectorTexts = vector ? extractNativeSvgTextNodes(vector.rawNodeSvg) : [];
  const patchVectorText = (index: number, patch: Parameters<typeof updateNativeSvgTextNode>[2]) => {
    if (!vector) return;
    const next = updateNativeSvgTextNode(vector, index, patch);
    patchLayer(vector.id, { rawNodeSvg: next.rawNodeSvg });
  };
  const familyOf = (stack: string) => stack.split(",")[0].replace(/["']/g, "").trim();

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 p-4 md:p-6" data-testid="ad-studio">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Ad Studio</h1>
          <p className="text-sm text-muted-foreground">Generate a static, split it into layers, edit it in the client's brand and export.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Client</span>
          <select
            data-testid="ad-studio-client"
            aria-label="Client"
            className="h-9 rounded-full border bg-background px-3"
            value={account?.account_id ?? ""}
            // Locked while a generation, split or export runs: switching then would put one
            // client's result on the canvas under the next client and export it into their history.
            disabled={!!reviewedBrief || busy}
            onChange={(e) => {
              if (adaptation) onAdaptationClientChange?.(e.target.value);
              else setAccount(accounts.find((a) => a.account_id === e.target.value) ?? null);
            }}
          >
            <option value="">No client</option>
            {accounts.map((a) => (
              <option key={a.account_id} value={a.account_id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {accountsError && <p className="text-sm text-destructive">Could not load the clients: {accountsError}</p>}
      {adaptation && (
        <div className="space-y-2 text-sm">
          {!accountsLoading && !account ? <p role="alert">The linked client is unavailable. Choose an available client to continue.</p>
            : adaptationState === "loading" ? <p role="status">Loading the Vault ad, product references, and brief…</p>
            : adaptationMessage && <p role={adaptationState === "error" ? "alert" : "status"}>{adaptationMessage}</p>}
          {adaptationState === "error" && <Button size="sm" variant="outline" onClick={() => setAdaptationAttempt((n) => n + 1)}>Retry loading</Button>}
          {(reviewedBrief || adaptationState !== "ready") && <Button size="sm" variant="ghost" onClick={() => onAdaptationClientChange?.("")}>Start from scratch</Button>}
        </div>
      )}

      {account && (
        <div className="rounded-md border p-3 text-sm" data-testid="ad-studio-brand" data-state={brandLoading ? "loading" : brand ? "loaded" : "none"}>
          {brandLoading && <span>Loading {account.name}'s brand kit…</span>}
          {brandError && <span className="text-destructive">{brandError}</span>}
          {brand && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="font-medium">{brand.clientName} brand kit</span>
              <span className="flex items-center gap-1">
                {brand.kit.colors.map((c) => (
                  <span key={c.hex} title={`${c.name} ${c.hex}`} className="inline-block h-5 w-5 rounded-full border" style={{ background: c.hex }} />
                ))}
              </span>
              <span className="text-muted-foreground">Fonts: {brand.families.join(", ") || "none"}</span>
              {brand.kit.missing_fonts.length > 0 && (
                <span className="text-amber-700" data-testid="ad-studio-missing-fonts">
                  Missing: {brand.kit.missing_fonts.map((m) => `${m.family} ${m.weight}`).join(", ")}
                </span>
              )}
              {failedFonts.length > 0 && (
                <span className="text-destructive">Could not load: {failedFonts.map((f) => `${f.font.family} ${f.font.weight}`).join(", ")}</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Three columns only on very wide screens; otherwise inputs sit above the canvas so the
          canvas keeps a usable width next to the layers panel. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[300px_minmax(0,1fr)_300px]">
        {/* Left: inputs */}
        <div className="space-y-4 lg:col-start-1 lg:row-start-1 2xl:col-start-1">
          <section className="space-y-2 rounded-md border p-3">
            <h2 className="text-sm font-semibold">Reference images</h2>
            <input ref={refInput} type="file" accept="image/*" multiple className="hidden" onChange={onAddRefs} data-testid="ad-studio-ref-input" />
            <div className="flex flex-wrap gap-2">
              {refs.map((r) => (
                <div key={r.id} className="relative" data-testid="ad-studio-ref" data-id={r.id}>
                  <img src={r.dataUrl} alt={r.name} className="h-16 w-16 rounded object-cover" />
                  <button
                    type="button"
                    aria-label={`Remove ${r.name}`}
                    className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-background text-xs shadow"
                    onClick={() => setRefs((x) => x.filter((y) => y.id !== r.id))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => refInput.current?.click()} disabled={refs.length >= 6}>
                Add images
              </Button>
              <Button variant="outline" size="sm" onClick={() => setVaultOpen(true)} disabled={refs.length >= 6} data-testid="ad-studio-add-from-vault">
                Add from Vault
              </Button>
            </div>
            <VaultReferencePicker open={vaultOpen} onOpenChange={setVaultOpen} refs={refs} max={6} onAdd={addRef} />
            {account && (
              <>
                <ReferenceSearch accountId={account.account_id} refs={refs} max={6} onAdd={addRef} />
                <ReferenceLibraryStrip accountId={account.account_id} refs={refs} max={6} onAdd={addRef} />
              </>
            )}
          </section>
          <section className="space-y-2 rounded-md border p-3">
            <h2 className="text-sm font-semibold">Brief</h2>
            <textarea
              data-testid="ad-studio-brief"
              className="min-h-[120px] w-full rounded-md border bg-background p-2 text-sm"
              placeholder="What should the ad say and show?"
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
            />
            {brand && <p className="text-xs text-muted-foreground">The brand colors and fonts are added to the brief.</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={onGenerate} disabled={busy || brandLoading || adaptationState !== "ready"} data-testid="ad-studio-generate">
                Generate
              </Button>
              <input ref={uploadInput} type="file" accept="image/*" className="hidden" onChange={onUploadFlat} />
              <Button variant="outline" onClick={() => uploadInput.current?.click()} disabled={busy || brandLoading}>
                Split an ad
              </Button>
            </div>
          </section>
          {status && (
            <p className="text-sm text-muted-foreground" data-testid="ad-studio-status" aria-live="polite">
              {status}
            </p>
          )}
        </div>

        {/* Middle: canvas */}
        <div className="flex min-w-0 flex-col items-center gap-3 lg:col-start-1 lg:row-start-2 2xl:col-start-2 2xl:row-start-1">
          <div className="flex flex-wrap items-center gap-2">
            {ASPECT_LIST.map((a) => (
              <Button key={a} size="sm" variant={composition.aspect === a ? "default" : "outline"} onClick={() => setAspect(a)} data-testid={`ad-aspect-${a.replace(":", "x")}`}>
                {a}
              </Button>
            ))}
            <Button size="sm" variant="outline" onClick={addText} data-testid="ad-studio-add-text">
              Add text
            </Button>
            <Button size="sm" variant="ghost" onClick={onUndo} disabled={!canUndo(history)}>
              Undo
            </Button>
            <Button size="sm" variant="ghost" onClick={onRedo} disabled={!canRedo(history)}>
              Redo
            </Button>
            <Button size="sm" onClick={onExport} disabled={busy} data-testid="ad-studio-export">
              Export PNG
            </Button>
          </div>
          <AdCanvas
            composition={composition}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onChange={(id, patch) => patchLayer(id, patch, false)}
            onCommit={recordCurrent}
            onRendered={onRendered}
          />
        </div>

        {/* Right: layers and inspector */}
        <div className="space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 2xl:col-start-3 2xl:row-span-1">
          <section className="rounded-md border p-3">
            <h2 className="mb-2 text-sm font-semibold">Layers</h2>
            {composition.layers.length === 0 && <p className="text-sm text-muted-foreground">No layers yet.</p>}
            <ul className="space-y-1" data-testid="ad-studio-layers">
              {[...composition.layers].reverse().map((l) => (
                <li
                  key={l.id}
                  className={`flex items-center gap-1 rounded px-2 py-1 text-sm ${l.id === selectedId ? "bg-accent" : ""}`}
                >
                  <button type="button" className="flex-1 truncate text-left" onClick={() => setSelectedId(l.id)}>
                    {l.name}
                    <span className="ml-1 text-xs text-muted-foreground">{l.kind === "text" ? "text" : l.kind === "rgba" ? "image" : "vector"}</span>
                  </button>
                  <button type="button" aria-label={`${l.visible ? "Hide" : "Show"} ${l.name}`} className="px-1 text-xs" onClick={() => patchLayer(l.id, { visible: !l.visible })}>
                    {l.visible ? "Hide" : "Show"}
                  </button>
                  <button type="button" aria-label={`Move ${l.name} up`} className="px-1" onClick={() => moveLayer(l.id, 1)}>
                    ↑
                  </button>
                  <button type="button" aria-label={`Move ${l.name} down`} className="px-1" onClick={() => moveLayer(l.id, -1)}>
                    ↓
                  </button>
                  <button type="button" aria-label={`Delete ${l.name}`} className="px-1 text-destructive" onClick={() => deleteLayer(l.id)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {vector && vectorTexts.length > 0 && (
            <section className="space-y-4 rounded-md border p-3 text-sm" data-testid="ad-studio-vector-inspector">
              <h2 className="font-semibold">Text in this layer</h2>
              {vectorTexts.map((n) => (
                <div key={n.index} className="space-y-2 border-t pt-3 first:border-t-0 first:pt-0">
                  <textarea
                    aria-label={`Vector text ${n.index + 1}`}
                    className="min-h-[56px] w-full rounded-md border bg-background p-2"
                    value={n.text}
                    onChange={(e) => patchVectorText(n.index, { text: e.target.value })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label={`Font of vector text ${n.index + 1}`}
                      className="h-9 rounded-full border bg-background px-2"
                      value={familyOf(n.fontFamily)}
                      onChange={(e) => patchVectorText(n.index, { fontFamily: e.target.value })}
                    >
                      {!fonts.some((f) => familyOf(f.value) === familyOf(n.fontFamily)) && n.fontFamily && (
                        <option value={familyOf(n.fontFamily)}>{familyOf(n.fontFamily)}</option>
                      )}
                      {fonts.map((f) => (
                        <option key={f.value} value={familyOf(f.value)}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label={`Size of vector text ${n.index + 1}`}
                      type="number"
                      min={8}
                      max={400}
                      className="h-9 rounded-md border bg-background px-2"
                      value={n.fontSize}
                      onChange={(e) => patchVectorText(n.index, { fontSize: Number(e.target.value) || n.fontSize })}
                    />
                  </div>
                  <ColorControl label={`Color of vector text ${n.index + 1}`} value={n.fill} brand={brand} onChange={(v) => patchVectorText(n.index, { fill: v })} />
                </div>
              ))}
            </section>
          )}

          {text && (
            <section className="space-y-3 rounded-md border p-3 text-sm" data-testid="ad-studio-inspector">
              <h2 className="font-semibold">Text</h2>
              <textarea
                aria-label="Text"
                className="min-h-[80px] w-full rounded-md border bg-background p-2"
                value={text.text}
                onChange={(e) => patchLayer(text.id, { text: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">Put words in [brackets] to give them a highlight box. New line for a new line.</p>
              <label className="block">
                <span className="text-muted-foreground">Font</span>
                <select
                  aria-label="Font"
                  data-testid="ad-studio-font"
                  className="mt-1 h-9 w-full rounded-full border bg-background px-3"
                  value={text.fontFamily}
                  onChange={(e) => patchLayer(text.id, { fontFamily: e.target.value })}
                >
                  {!fonts.some((f) => f.value === text.fontFamily) && <option value={text.fontFamily}>{text.fontFamily}</option>}
                  {fonts.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="text-muted-foreground">Size</span>
                  <input aria-label="Size" type="number" min={8} max={400} className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={text.fontSize} onChange={(e) => patchLayer(text.id, { fontSize: Number(e.target.value) || text.fontSize })} />
                </label>
                <label>
                  <span className="text-muted-foreground">Weight</span>
                  <select aria-label="Weight" className="mt-1 h-9 w-full rounded-full border bg-background px-2" value={text.fontWeight} onChange={(e) => patchLayer(text.id, { fontWeight: Number(e.target.value) })}>
                    {[300, 400, 500, 600, 700, 800, 900].map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex gap-1">
                {(["left", "center", "right"] as const).map((a) => (
                  <Button key={a} size="sm" variant={text.align === a ? "default" : "outline"} onClick={() => patchLayer(text.id, { align: a })}>
                    {a}
                  </Button>
                ))}
              </div>
              <ColorControl label="Text color" value={text.textColor} brand={brand} onChange={(v) => patchLayer(text.id, { textColor: v })} />
              <ColorControl label="Highlight color" value={text.highlightColor} brand={brand} onChange={(v) => patchLayer(text.id, { highlightColor: v })} />
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={text.hasFill} onChange={(e) => patchLayer(text.id, { hasFill: e.target.checked })} />
                Button fill
              </label>
              {text.hasFill && <ColorControl label="Fill color" value={text.fillColor} brand={brand} onChange={(v) => patchLayer(text.id, { fillColor: v })} />}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function ColorControl({ label, value, brand, onChange }: { label: string; value: string; brand: BrandContext | null; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">{label}</span>
        <input aria-label={label} type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} />
      </div>
      {brand && brand.kit.colors.length > 0 && (
        <div className="flex flex-wrap gap-1" data-testid="brand-swatches">
          {brand.kit.colors.map((c) => (
            <button
              key={c.hex}
              type="button"
              data-testid="brand-swatch"
              data-hex={c.hex}
              title={`${c.name} ${c.hex}`}
              aria-label={`${label}: ${c.name}`}
              className={`h-6 w-6 rounded-full border ${value.toLowerCase() === c.hex.toLowerCase() ? "ring-2 ring-sky-500" : ""}`}
              style={{ background: c.hex }}
              onClick={() => onChange(c.hex)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
