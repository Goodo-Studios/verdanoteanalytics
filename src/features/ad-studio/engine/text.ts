/**
 * Live text helpers: [highlight] markup parsing, canvas text measurement, layer boxes and the
 * text-layer factory. Ported from app.js L374-495.
 */
import { ASPECTS, DEFAULT_FONT_STACK, type Aspect, type Layer, type TextLayer } from "./types";
import { uid } from "./util";

export interface TextSegment {
  text: string;
  highlighted: boolean;
}

export interface MeasuredSegment extends TextSegment {
  textW: number;
  boxW: number;
  padX: number;
}

export interface LocalBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Split one line into plain and [highlighted] runs. An empty line yields one blank segment. */
export function parseTextSegments(line: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const regex = /\[([^\]]+)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: line.slice(lastIndex, match.index), highlighted: false });
    }
    segments.push({ text: match[1], highlighted: true });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < line.length) {
    segments.push({ text: line.slice(lastIndex), highlighted: false });
  }
  if (!segments.length) segments.push({ text: " ", highlighted: false });
  return segments;
}

/**
 * CSS font-family value for a layer: the brand family quoted, then the default stack.
 * An empty family, or one already equal to the default stack / already a stack, is used as-is.
 */
export function fontStackFor(family: string | null | undefined): string {
  const f = (family ?? "").trim();
  if (!f || f === DEFAULT_FONT_STACK) return DEFAULT_FONT_STACK;
  if (f.includes(",")) return f;
  return `"${f}", ${DEFAULT_FONT_STACK}`;
}

// Lazily created measuring context. `null` after a failed attempt (jsdom, SSR): we then estimate.
let measureCtx: CanvasRenderingContext2D | null = null;
let measureCtxTried = false;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtxTried) return measureCtx;
  measureCtxTried = true;
  if (typeof document === "undefined") return null;
  try {
    measureCtx = document.createElement("canvas").getContext("2d");
  } catch (_err) {
    measureCtx = null;
  }
  return measureCtx;
}

/** Rendered width of a run of text in px (estimated as chars * size * 0.55 without a canvas). */
export function measureSegmentText(
  text: string,
  fontSize: number,
  fontWeight: number,
  fontFamily?: string,
): number {
  const fs = fontSize || 48;
  const ctx = getMeasureCtx();
  if (!ctx) return text.length * fs * 0.55;
  ctx.font = `${fontWeight || 700} ${fs}px ${fontStackFor(fontFamily)}`;
  return ctx.measureText(text).width;
}

export function measureLineSegments(
  segments: TextSegment[],
  fontSize: number,
  fontWeight: number,
  fontFamily?: string,
): { totalW: number; measured: MeasuredSegment[] } {
  const padX = Math.round((fontSize || 48) * 0.22);
  let totalW = 0;
  const measured = segments.map((seg) => {
    const w = measureSegmentText(seg.text, fontSize, fontWeight, fontFamily);
    const boxW = seg.highlighted ? w + padX * 2 : w;
    totalW += boxW;
    return { ...seg, textW: w, boxW, padX };
  });
  return { totalW, measured };
}

/** Box around the layer's centre, before its transform (strips [brackets], includes padding). */
export function getLayerLocalBox(layer: Layer): LocalBox {
  if (layer.kind === "rgba" || layer.kind === "native-svg-node") {
    const w = layer.width || 440;
    const h = layer.height || 440;
    return { x: -w / 2, y: -h / 2, width: w, height: h };
  }

  const lines = (layer.text || "").split("\n");
  const fs = layer.fontSize || 48;
  const fw = layer.fontWeight || 700;
  const lh = lines.length > 1 ? 1.18 : 1.24;
  let maxLineW = 80;
  lines.forEach((line) => {
    const { totalW } = measureLineSegments(parseTextSegments(line), fs, fw, layer.fontFamily);
    if (totalW > maxLineW) maxLineW = totalW;
  });

  const textW = Math.max(96, Math.round(maxLineW));
  const textH = Math.max(fs, Math.round(lines.length * fs * lh));

  if (layer.hasFill) {
    const px = layer.paddingX ?? 34;
    const py = layer.paddingY ?? 18;
    const w = textW + px * 2;
    const h = textH + py * 2;
    return { x: -w / 2, y: -h / 2, width: w, height: h };
  }

  return { x: -textW / 2, y: -textH / 2, width: textW, height: textH };
}

export interface CreateTextLayerOptions {
  name?: string;
  text?: string;
  x?: number;
  y?: number;
  fontSize?: number;
  fontWeight?: number;
  fontFamily?: string;
  align?: TextLayer["align"];
  textColor?: string;
  hasFill?: boolean;
  fillColor?: string;
  highlightColor?: string;
  cornerRadius?: number;
  originalRgbaDataUrl?: string | null;
  originalWidth?: number | null;
  originalHeight?: number | null;
}

/** A new live text / CTA layer, centred on the canvas unless x/y are given. */
export function createTextLayer(opts: CreateTextLayerOptions = {}, aspect: Aspect = "1:1"): TextLayer {
  const {
    name = "Text",
    text = "Your headline here",
    x,
    y,
    fontSize = 64,
    fontWeight = 800,
    fontFamily = DEFAULT_FONT_STACK,
    align = "center",
    textColor = "#0F172A",
    hasFill = false,
    fillColor = "#2563EB",
    highlightColor = "#F97316",
    cornerRadius = 14,
    originalRgbaDataUrl = null,
    originalWidth = null,
    originalHeight = null,
  } = opts;
  const dim = ASPECTS[aspect];
  const layer: TextLayer = {
    id: uid("text"),
    name,
    kind: "text",
    text,
    x: x ?? Math.round(dim.width / 2),
    y: y ?? Math.round(dim.height / 2),
    scale: 1,
    rotation: 0,
    opacity: 1,
    visible: true,
    fontSize,
    fontWeight,
    fontFamily,
    align,
    textColor,
    hasFill,
    fillColor,
    highlightColor,
    cornerRadius,
    paddingX: hasFill ? 36 : 20,
    paddingY: hasFill ? 20 : 12,
  };
  if (originalRgbaDataUrl) {
    layer.originalRgbaDataUrl = originalRgbaDataUrl;
    if (originalWidth != null) layer.originalWidth = originalWidth;
    if (originalHeight != null) layer.originalHeight = originalHeight;
  }
  return layer;
}
