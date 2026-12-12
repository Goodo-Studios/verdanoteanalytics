/**
 * Generate an ad and split a flat ad into editable layers.
 * Ported from app.js L1734-1968 (SVG parsing, band split, trim), L2076-2114 (block -> layer),
 * L2150-2338 (2-tier decomposition), L2341-2461 (Generate and Upload flows).
 */
import {
  ASPECTS,
  type Aspect,
  type GeminiCall,
  type Layer,
  type NativeSvgLayer,
  type ReferenceImage,
  type RgbaLayer,
  type TextLayer,
} from "./types";
import {
  callGeminiImage,
  callGeminiImages,
  callGeminiNativeSvg,
  callGeminiSvgLayering,
  extractBase64Parts,
  recognizeRgbaTextBlock,
  type GeminiImage,
  type GeminiRequestPart,
} from "./gemini";
import { extractNativeSvgTextNodes } from "./render";
import { createTextLayer } from "./text";
import { clamp, normalizeHex, uid } from "./util";

// ---------------------------------------------------------------------------
// Native SVG -> layers
// ---------------------------------------------------------------------------

/** Each top-level SVG child becomes a full-canvas native layer; <defs>/<style> go to defs. */
export function parseNativeSvgToLayers(
  svgString: string,
  aspect: Aspect,
): { defs: string; layers: NativeSvgLayer[] } | null {
  const dim = ASPECTS[aspect];
  const doc = new DOMParser().parseFromString(svgString, "image/svg+xml");
  if (doc.querySelector("parsererror")) return null;
  const svgEl = doc.querySelector("svg");
  if (!svgEl) return null;

  let vbX = 0;
  let vbY = 0;
  let vbW = dim.width;
  let vbH = dim.height;
  const vbAttr = svgEl.getAttribute("viewBox");
  if (vbAttr) {
    const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) [vbX, vbY, vbW, vbH] = parts;
  }

  const serializer = new XMLSerializer();
  const defsChunks: string[] = [];
  const layers: NativeSvgLayer[] = [];
  const skipTags = new Set(["defs", "style", "title", "desc", "metadata"]);

  Array.from(svgEl.children).forEach((child, idx) => {
    const tag = (child.tagName || "").toLowerCase().replace(/^svg:/, "");
    if (tag === "defs") {
      Array.from(child.childNodes).forEach((n) => defsChunks.push(serializer.serializeToString(n)));
      return;
    }
    if (tag === "style") {
      defsChunks.push(serializer.serializeToString(child));
      return;
    }
    if (skipTags.has(tag)) return;

    const rawId = child.getAttribute("id") || child.getAttribute("data-name") || "";
    const firstText = (child.querySelector("text")?.textContent || (tag === "text" ? child.textContent : "") || "").trim();
    const niceName = rawId
      ? rawId.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : firstText
        ? firstText.slice(0, 26)
        : `Layer ${idx + 1}`;

    layers.push({
      id: uid("nsvg"),
      name: niceName,
      kind: "native-svg-node",
      rawNodeSvg: serializer.serializeToString(child),
      sourceViewBox: { x: vbX, y: vbY, width: vbW, height: vbH },
      width: dim.width,
      height: dim.height,
      x: Math.round(dim.width / 2),
      y: Math.round(dim.height / 2),
      scale: 1,
      rotation: 0,
      opacity: 1,
      visible: true,
    });
  });

  if (!layers.length) return null;
  return { defs: defsChunks.join("\n"), layers };
}

// ---------------------------------------------------------------------------
// Canvas pixel ops
// ---------------------------------------------------------------------------

/** A cropped piece of a transparent layer, positioned in canvas pixels (centre x/y). */
export interface RgbaBlock {
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  name?: string;
  cyPct?: number;
  bhPct?: number;
  bwPct?: number;
}

export interface TrimResult extends RgbaBlock {
  /** True when the image has (almost) no visible pixels. */
  empty: boolean;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawToCanvas(
  img: HTMLImageElement,
  w: number,
  h: number,
): { canvas: HTMLCanvasElement; pixels: Uint8ClampedArray } | null {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch (_err) {
    ctx = null;
  }
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas, pixels: ctx.getImageData(0, 0, w, h).data };
}

function cropToDataUrl(src: HTMLCanvasElement, x: number, y: number, w: number, h: number): string | null {
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(src, x, y, w, h, 0, 0, w, h);
  return out.toDataURL("image/png");
}

/**
 * Split a full-canvas transparent layer into horizontal bands of visible pixels, each cropped
 * to its own block and named by position (Brand Logo, Headline, CTA Button...).
 */
export async function splitTransparentRgbaBands(
  dataUrl: string,
  canvasW: number,
  canvasH: number,
  fallbackBaseName = "Graphic",
): Promise<RgbaBlock[]> {
  const img = await loadImage(dataUrl);
  if (!img) return [];
  const w = img.naturalWidth || canvasW;
  const h = img.naturalHeight || canvasH;
  const drawn = drawToCanvas(img, w, h);
  if (!drawn) return [];
  const { canvas, pixels } = drawn;

  const rowHasPixel = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pixels[(y * w + x) * 4 + 3] > 14) {
        rowHasPixel[y] = 1;
        break;
      }
    }
  }

  const minGap = Math.max(14, Math.round(h * 0.016));
  const bands: Array<{ y0: number; y1: number }> = [];
  let start = -1;
  let gap = 0;
  for (let y = 0; y < h; y++) {
    if (rowHasPixel[y]) {
      if (start === -1) start = y;
      gap = 0;
    } else if (start !== -1) {
      gap++;
      if (gap >= minGap) {
        bands.push({ y0: start, y1: y - gap });
        start = -1;
        gap = 0;
      }
    }
  }
  if (start !== -1) bands.push({ y0: start, y1: h - 1 - gap });

  const scaleX = canvasW / w;
  const scaleY = canvasH / h;
  const results: RgbaBlock[] = [];

  for (const band of bands) {
    let minX = w;
    let maxX = -1;
    let minY = band.y1;
    let maxY = band.y0;
    let visibleCount = 0;
    for (let y = band.y0; y <= band.y1; y++) {
      for (let x = 0; x < w; x++) {
        if (pixels[(y * w + x) * 4 + 3] > 14) {
          visibleCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || visibleCount < 60) continue;

    const px0 = Math.max(0, minX - 4);
    const py0 = Math.max(0, minY - 4);
    const px1 = Math.min(w - 1, maxX + 4);
    const py1 = Math.min(h - 1, maxY + 4);
    const bw = px1 - px0 + 1;
    const bh = py1 - py0 + 1;
    const cropped = cropToDataUrl(canvas, px0, py0, bw, bh);
    if (!cropped) continue;

    results.push({
      dataUrl: cropped,
      x: Math.round((px0 + bw / 2) * scaleX),
      y: Math.round((py0 + bh / 2) * scaleY),
      width: Math.max(32, Math.round(bw * scaleX)),
      height: Math.max(24, Math.round(bh * scaleY)),
      cyPct: (py0 + bh / 2) / h,
      bhPct: bh / h,
      bwPct: bw / w,
    });
  }

  return nameBands(results, fallbackBaseName);
}

/** Position-based names for split bands (exported for tests). */
export function nameBands(results: RgbaBlock[], fallbackBaseName: string): RgbaBlock[] {
  if (results.length === 1) {
    results[0].name = fallbackBaseName;
  } else if (results.length > 1) {
    results.forEach((r, idx) => {
      const cy = r.cyPct ?? 0.5;
      const bh = r.bhPct ?? 0;
      const bw = r.bwPct ?? 1;
      if (idx === 0 && cy < 0.22 && bw < 0.55) r.name = "Brand Logo";
      else if (cy > 0.78 && bw < 0.65) r.name = "CTA Button";
      else if (cy > 0.88) r.name = "Footer Copy";
      else if (bh >= 0.085) r.name = "Headline";
      else r.name = idx === 1 ? "Headline" : `Subcopy ${idx}`;
    });
  }
  return results;
}

/** Crop a full-canvas transparent image to its visible pixels (empty when almost nothing shows). */
export async function trimTransparentRgba(dataUrl: string, canvasW: number, canvasH: number): Promise<TrimResult> {
  const whole: TrimResult = { empty: false, dataUrl, x: canvasW / 2, y: canvasH / 2, width: canvasW, height: canvasH };
  const img = await loadImage(dataUrl);
  if (!img) return whole;
  const w = img.naturalWidth || canvasW;
  const h = img.naturalHeight || canvasH;
  const drawn = drawToCanvas(img, w, h);
  if (!drawn) return whole;
  const { canvas, pixels } = drawn;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let visibleCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pixels[(y * w + x) * 4 + 3] > 12) {
        visibleCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY || visibleCount / (w * h) < 0.002) {
    return { ...whole, empty: true };
  }

  minX = Math.max(0, minX - 4);
  minY = Math.max(0, minY - 4);
  maxX = Math.min(w - 1, maxX + 4);
  maxY = Math.min(h - 1, maxY + 4);
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const cropped = cropToDataUrl(canvas, minX, minY, bw, bh);
  if (!cropped) return whole;

  const scaleX = canvasW / w;
  const scaleY = canvasH / h;
  return {
    empty: false,
    dataUrl: cropped,
    x: Math.round((minX + bw / 2) * scaleX),
    y: Math.round((minY + bh / 2) * scaleY),
    width: Math.max(40, Math.round(bw * scaleX)),
    height: Math.max(40, Math.round(bh * scaleY)),
  };
}

// ---------------------------------------------------------------------------
// Block -> layer
// ---------------------------------------------------------------------------

export interface TextDefaults {
  /** Family for recognized body text (subcopy, CTA...). */
  fontFamily?: string;
  /** Family for the largest recognized text block and layers named *Headline*. */
  headlineFamily?: string;
  /** Text colour used when OCR gives no valid colour. */
  textColor?: string;
}

function rgbaLayer(name: string, blk: Pick<RgbaBlock, "dataUrl" | "x" | "y" | "width" | "height">, prefix = "rgba"): RgbaLayer {
  return {
    id: uid(prefix),
    name,
    kind: "rgba",
    dataUrl: blk.dataUrl,
    width: blk.width,
    height: blk.height,
    x: blk.x,
    y: blk.y,
    scale: 1,
    rotation: 0,
    opacity: 1,
    visible: true,
  };
}

/** OCR a block: a live text layer when it's text, else an image layer. */
export async function buildLayerFromRgbaBlock(
  blk: RgbaBlock,
  opts: { call: GeminiCall; canvasHeight: number; aspect: Aspect; textDefaults?: TextDefaults },
): Promise<Layer> {
  const { call, canvasHeight, aspect, textDefaults } = opts;
  const ocr = await recognizeRgbaTextBlock({
    call,
    blockDataUrl: blk.dataUrl,
    blockWidth: blk.width,
    blockHeight: blk.height,
    canvasHeight,
  });
  if (ocr && ocr.isText && ocr.text && String(ocr.text).trim()) {
    const cleanName = ocr.name || blk.name || "Text";
    const isPill = /pill|badge/i.test(cleanName);
    const align = ocr.align === "left" || ocr.align === "center" || ocr.align === "right" ? ocr.align : "center";
    return createTextLayer(
      {
        name: cleanName,
        text: String(ocr.text).trim(),
        x: blk.x,
        y: blk.y,
        fontSize: clamp(Number(ocr.fontSize) || 48, 14, 150),
        fontWeight: clamp(Number(ocr.fontWeight) || 700, 400, 800),
        fontFamily: textDefaults?.fontFamily || undefined,
        align,
        textColor: normalizeHex(ocr.textColor, normalizeHex(textDefaults?.textColor, "#FFFFFF")),
        hasFill: Boolean(ocr.hasFill),
        fillColor: normalizeHex(ocr.fillColor, "#2563EB"),
        highlightColor: normalizeHex(ocr.highlightColor, "#F97316"),
        cornerRadius: isPill ? 999 : 14,
        originalRgbaDataUrl: blk.dataUrl,
        originalWidth: blk.width,
        originalHeight: blk.height,
      },
      aspect,
    );
  }
  return rgbaLayer((ocr && ocr.name) || blk.name || "Graphic", blk);
}

/**
 * Brand fonts for recognized text: headlineFamily on the largest text layer and any layer named
 * *Headline*, fontFamily on the rest. Layers keep their family when no default applies.
 */
export function applyTextDefaults(layers: Layer[], textDefaults?: TextDefaults): Layer[] {
  if (!textDefaults || (!textDefaults.fontFamily && !textDefaults.headlineFamily)) return layers;
  const texts = layers.filter((l): l is TextLayer => l.kind === "text");
  const largest = texts.reduce<TextLayer | null>((a, l) => (!a || l.fontSize > a.fontSize ? l : a), null);
  return layers.map((l) => {
    if (l.kind !== "text") return l;
    const isHeadline = l === largest || /headline/i.test(l.name);
    const family = isHeadline ? textDefaults.headlineFamily || textDefaults.fontFamily : textDefaults.fontFamily;
    return family ? { ...l, fontFamily: family } : l;
  });
}

// ---------------------------------------------------------------------------
// Decomposition
// ---------------------------------------------------------------------------

export interface DecomposeResult {
  bgDataUrl: string | null;
  layers: Layer[];
  nativeSvgDefs: string;
  /** The layer the editor should select first. */
  selectedId: string | null;
  /** Human summary, e.g. "Split into 5 layers (3 live editable text)". */
  summary: string;
}

export interface AdBuildResult extends DecomposeResult {
  /** The flat image the layers came from (for "compare with original"). */
  originalFlatAdUrl: string | null;
}

export type StatusCallback = (status: string) => void;

function summarize(layers: Layer[]): Pick<DecomposeResult, "selectedId" | "summary"> {
  const firstText = layers.find((l) => l.kind === "text");
  const textCount = layers.filter((l) => l.kind === "text").length;
  return {
    selectedId: firstText?.id || layers[layers.length - 1]?.id || null,
    summary: textCount
      ? `Split into ${layers.length} layers (${textCount} live editable text)`
      : `Split into ${layers.length} editable layers`,
  };
}

/**
 * Flat ad -> layers. Tier 1: native layered SVG. Tier 2a: one call returning 4-6 transparent
 * layers (first is the background). Tier 2b: three parallel calls (background, hero, overlay).
 * Non-product overlays are split into bands and OCR'd into live text.
 */
export async function decomposeFlatAdIntoLayers(args: {
  call: GeminiCall;
  flatDataUrl: string;
  flatMime: string;
  aspect: Aspect;
  textDefaults?: TextDefaults;
  onStatus?: StatusCallback;
}): Promise<DecomposeResult> {
  const { call, flatDataUrl, flatMime, aspect, textDefaults, onStatus } = args;
  const { mimeType, data } = extractBase64Parts(flatDataUrl, flatMime);
  if (!data) throw new Error("Could not read flat ad image data.");
  const dim = ASPECTS[aspect];
  const toLayer = (blk: RgbaBlock) =>
    buildLayerFromRgbaBlock(blk, { call, canvasHeight: dim.height, aspect, textDefaults });

  // Tier 1: native layered SVG.
  let nativeSvgResult: ReturnType<typeof parseNativeSvgToLayers> = null;
  try {
    const svgStr = await callGeminiNativeSvg({ call, flatBase64: data, flatMime: mimeType, aspectRatio: aspect });
    if (svgStr) nativeSvgResult = parseNativeSvgToLayers(svgStr, aspect);
  } catch (_err) {
    nativeSvgResult = null;
  }
  if (nativeSvgResult && nativeSvgResult.layers.length) {
    const layers = nativeSvgResult.layers;
    return {
      bgDataUrl: null,
      layers,
      nativeSvgDefs: nativeSvgResult.defs || "",
      selectedId: layers[layers.length - 1]?.id || null,
      summary: `Split into ${layers.length} native vector layers`,
    };
  }

  // Tier 2a: single call, several transparent layers.
  let multiImages: GeminiImage[] = [];
  try {
    const multiRes = await callGeminiImages({
      call,
      kind: "layers",
      aspectRatio: aspect,
      transparent: true,
      temperature: 0.0,
      parts: [
        { inlineData: { mimeType, data } },
        {
          text: "Decompose this flat advertisement into 4 to 6 pixel-registered full-canvas layers. Return Layer 0 as the clean inpainted background plate, and separate transparent RGBA layers for the Brand Logo, hero product, headline/typography, badges/icons, and CTA button — preserving the EXACT original scale, fonts, shadows, glows, and pixel coordinates so stacking all layers recreates the original ad identically.",
        },
      ],
    });
    multiImages = multiRes.images || [];
  } catch (_err) {
    multiImages = [];
  }

  if (multiImages.length >= 2) {
    const productLayers: Layer[] = [];
    const nonProductBlocks: RgbaBlock[] = [];
    const fallbackNames = ["Hero Product", "Brand Logo", "Headline", "Subcopy", "CTA Button"];

    for (let i = 1; i < multiImages.length; i++) {
      const part = multiImages[i];
      const label = part.label || fallbackNames[i - 1] || `Layer ${i}`;
      const isProduct = /product|hero/i.test(label);
      if (!isProduct) {
        const bands = await splitTransparentRgbaBands(part.dataUrl, dim.width, dim.height, label);
        if (bands.length) {
          nonProductBlocks.push(...bands);
          continue;
        }
      }
      const trimmed = await trimTransparentRgba(part.dataUrl, dim.width, dim.height);
      if (!trimmed.empty) {
        if (isProduct) productLayers.push(rgbaLayer(label, trimmed));
        else nonProductBlocks.push({ ...trimmed, name: label });
      }
    }

    let recognizedLayers: Layer[] = [];
    if (nonProductBlocks.length) {
      onStatus?.("Recognizing editable text layers…");
      recognizedLayers = applyTextDefaults(await Promise.all(nonProductBlocks.map(toLayer)), textDefaults);
    }
    const layers = [...productLayers, ...recognizedLayers];
    return { bgDataUrl: multiImages[0].dataUrl, layers, nativeSvgDefs: "", ...summarize(layers) };
  }

  // Tier 2b: three pixel-locked calls in parallel.
  const asResult = (p: Promise<GeminiImage>) => p.then((img) => img as GeminiImage | null).catch(() => null);
  const [bgRes, heroRes, overlayRes] = await Promise.all([
    asResult(
      callGeminiImage({
        call,
        kind: "layers",
        aspectRatio: aspect,
        temperature: 0.0,
        systemInstruction:
          "Inpaint and return ONLY the clean background plate of this advertisement. Remove the hero product, brand logo, all typography, headlines, pills, icons, and CTA buttons completely while keeping exact original lighting and textures.",
        parts: [
          { inlineData: { mimeType, data } },
          { text: "Return ONLY the clean inpainted background plate with all product and graphic overlays removed." },
        ],
      }),
    ),
    asResult(
      callGeminiImage({
        call,
        kind: "layers",
        aspectRatio: aspect,
        transparent: true,
        temperature: 0.0,
        systemInstruction:
          "Isolate ONLY the main hero product from this advertisement on a fully transparent RGBA PNG background. CRITICAL: Preserve the EXACT original size, scale, lighting, and pixel coordinates on the full canvas — DO NOT zoom in, crop, re-center, or enlarge. Remove the background and ALL text, brand logos, badges, icons, and CTA buttons.",
        parts: [
          { inlineData: { mimeType, data } },
          {
            text: "Return ONLY the isolated hero product at its exact original full-canvas scale and pixel position on a transparent RGBA background.",
          },
        ],
      }),
    ),
    asResult(
      callGeminiImage({
        call,
        kind: "layers",
        aspectRatio: aspect,
        transparent: true,
        temperature: 0.0,
        systemInstruction:
          "Isolate ONLY the graphic overlay layer (Brand Logo, headlines, subcopy, outlined pills, feature icons, badges, and glowing CTA buttons) on a fully transparent RGBA PNG background. CRITICAL: Keep EVERY letter, logo, font, color, glow, shadow, pill border, and button in its EXACT original pixel coordinates and scale — remove ONLY the background and the hero product.",
        parts: [
          { inlineData: { mimeType, data } },
          {
            text: "Return ONLY the exact original brand logo, typography, pills, icons, and CTA buttons at their exact pixel coordinates on a transparent RGBA background (remove background and hero product).",
          },
        ],
      }),
    ),
  ]);

  const layers: Layer[] = [];
  if (heroRes?.dataUrl) {
    const trimmedHero = await trimTransparentRgba(heroRes.dataUrl, dim.width, dim.height);
    if (!trimmedHero.empty) layers.push(rgbaLayer("Hero Product", trimmedHero, "hero"));
  }
  if (overlayRes?.dataUrl) {
    const bands = await splitTransparentRgbaBands(overlayRes.dataUrl, dim.width, dim.height, "Typography & CTA");
    if (bands.length) {
      onStatus?.("Recognizing editable text layers…");
      layers.push(...applyTextDefaults(await Promise.all(bands.map(toLayer)), textDefaults));
    }
  }
  return { bgDataUrl: bgRes?.dataUrl || null, layers, nativeSvgDefs: "", ...summarize(layers) };
}

/**
 * Parts for the Generate request: each reference (label + image), then the brief. A Vault or
 * library pick is sent by row id (the server loads the file); an upload is sent inline.
 */
export function buildGenerateParts(aspect: Aspect, brief: string, refs: ReferenceImage[]): GeminiRequestPart[] {
  const parts: GeminiRequestPart[] = [];
  refs.forEach((ref) => {
    if (ref.stored) {
      parts.push({ text: `Reference image: ${ref.name}` });
      parts.push({ storedRef: { source: ref.stored.source, id: ref.stored.id } });
      return;
    }
    const { mimeType, data } = extractBase64Parts(ref.dataUrl, ref.mimeType);
    if (data) {
      parts.push({ text: `Reference image: ${ref.name}` });
      parts.push({ inlineData: { mimeType, data } });
    }
  });
  const dim = ASPECTS[aspect];
  parts.push({
    text: `Create a polished ${aspect} (${dim.width}x${dim.height}) commercial static advertisement.\nBrief: ${brief.trim() || "Clean, modern DTC product static ad with crisp headline, offer badge, and CTA button."}`,
  });
  return parts;
}

/**
 * Generate: try a one-shot layered SVG; otherwise generate a flat ad and decompose it.
 * Errors from the flat generation are thrown.
 */
export async function generateAd(args: {
  call: GeminiCall;
  aspect: Aspect;
  brief: string;
  refs: ReferenceImage[];
  textDefaults?: TextDefaults;
  onStatus?: StatusCallback;
}): Promise<AdBuildResult> {
  const { call, aspect, brief, refs, textDefaults, onStatus } = args;
  const parts = buildGenerateParts(aspect, brief, refs);

  onStatus?.("Generating layered ad (Nano Banana 3 SVG)…");
  let oneShot: Awaited<ReturnType<typeof callGeminiSvgLayering>> = null;
  try {
    oneShot = await callGeminiSvgLayering({ call, parts, aspectRatio: aspect, kind: "generate" });
  } catch (_err) {
    oneShot = null;
  }
  if (oneShot?.svgStr) {
    const parsed = parseNativeSvgToLayers(oneShot.svgStr, aspect);
    if (parsed && parsed.layers.length) {
      const firstText = parsed.layers.find((l) => extractNativeSvgTextNodes(l.rawNodeSvg).length > 0);
      return {
        bgDataUrl: null,
        layers: parsed.layers,
        nativeSvgDefs: parsed.defs || "",
        originalFlatAdUrl: oneShot.previewDataUrl || null,
        selectedId: firstText?.id || parsed.layers[parsed.layers.length - 1]?.id || null,
        summary: `Generated native layered SVG (${parsed.layers.length} editable layers)`,
      };
    }
  }

  onStatus?.("Generating ad…");
  const flat = await callGeminiImage({
    call,
    kind: "generate",
    parts,
    aspectRatio: aspect,
    systemInstruction:
      "You are a world-class performance creative director. Generate a clean, studio-grade static advertisement with crisp typography, balanced negative space, and clear foreground/background separation.",
  });

  onStatus?.("Splitting into layers…");
  const result = await decomposeFlatAdIntoLayers({
    call,
    flatDataUrl: flat.dataUrl,
    flatMime: flat.mimeType,
    aspect,
    textDefaults,
    onStatus,
  });
  return { ...result, originalFlatAdUrl: flat.dataUrl };
}

/** Upload: decompose a flat ad image the user supplied (as a data URL). */
export async function decomposeUpload(args: {
  call: GeminiCall;
  aspect: Aspect;
  dataUrl: string;
  mimeType?: string;
  textDefaults?: TextDefaults;
  onStatus?: StatusCallback;
}): Promise<AdBuildResult> {
  const { call, aspect, dataUrl, mimeType, textDefaults, onStatus } = args;
  onStatus?.("Splitting into layers…");
  const result = await decomposeFlatAdIntoLayers({
    call,
    flatDataUrl: dataUrl,
    flatMime: mimeType || "image/png",
    aspect,
    textDefaults,
    onStatus,
  });
  return { ...result, originalFlatAdUrl: dataUrl };
}
