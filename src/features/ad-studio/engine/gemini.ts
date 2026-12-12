/**
 * Gemini calls for the ad studio. Every request goes through an injected GeminiCall (the
 * ad-studio-generate edge function); nothing here knows about API keys or endpoints.
 * Ported from app.js L1562-1732 and L2002-2073.
 */
import { GeminiCallError, type Aspect, type GeminiCall, type GeminiPart, type GeminiResponse, type StoredReference } from "./types";

/** Image model (generation, transparent layers, svg_layering). */
export const IMAGE_MODEL = "gemini-nano-banana-3";
/** Text/vision model for OCR. Replaces the source's model discovery. */
export const FAST_VISION_MODEL = "gemini-2.5-flash";

/**
 * A part of a generateContent request. `storedRef` names a saved image by row id; the
 * ad-studio-generate function replaces it with the image before the request reaches Gemini.
 */
export type GeminiRequestPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { storedRef: StoredReference };

export interface GeminiImage {
  dataUrl: string;
  mimeType: string;
  /** The short text line the model wrote just before this image, if any. */
  label: string;
}

// ---------------------------------------------------------------------------
// base64 / data URL helpers
// ---------------------------------------------------------------------------

/** `{ mimeType, data }` of a base64 data URL; empty data when it isn't one. */
export function extractBase64Parts(
  dataUrl: string | null | undefined,
  fallbackMime = "image/png",
): { mimeType: string; data: string } {
  if (!dataUrl || !dataUrl.startsWith("data:")) return { mimeType: fallbackMime, data: "" };
  const comma = dataUrl.indexOf(",");
  const header = comma === -1 ? dataUrl : dataUrl.slice(0, comma);
  const data = comma === -1 ? "" : dataUrl.slice(comma + 1);
  const match = header.match(/data:([^;]+);base64/);
  return { mimeType: match ? match[1] : fallbackMime, data };
}

export function toDataUrl(mimeType: string, base64: string): string {
  return `data:${mimeType};base64,${base64}`;
}

export function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

/** Inline data of a response part, from either the camelCase or snake_case shape. */
export function getInlineData(part: GeminiPart): { mimeType: string; data: string } | null {
  if (part.inlineData?.data) {
    return { mimeType: part.inlineData.mimeType || "", data: part.inlineData.data };
  }
  if (part.inline_data?.data) {
    return { mimeType: part.inline_data.mime_type || "", data: part.inline_data.data };
  }
  return null;
}

export function getResponseParts(response: GeminiResponse | null | undefined): GeminiPart[] {
  return response?.candidates?.[0]?.content?.parts || [];
}

function isGemini400(err: unknown): err is GeminiCallError {
  return err instanceof GeminiCallError && (err.status === 400 || err.upstreamStatus === 400);
}

// ---------------------------------------------------------------------------
// Image generation
// ---------------------------------------------------------------------------

export interface CallGeminiImageArgs {
  call: GeminiCall;
  parts: GeminiRequestPart[];
  /** Sent as the first text part (the source's convention). */
  systemInstruction?: string;
  aspectRatio?: Aspect | null;
  /** Ask for a transparent background; retried without it if Gemini rejects the flag. */
  transparent?: boolean;
  temperature?: number;
  /** 'generate' for new ads, 'layers' for decomposition. */
  kind?: "generate" | "layers";
}

/** The generateContent body callGeminiImage sends. */
export function buildImageRequest(
  args: Pick<CallGeminiImageArgs, "parts" | "systemInstruction" | "aspectRatio" | "temperature">,
  useTransparentFlag: boolean,
): Record<string, unknown> {
  const { parts, systemInstruction, aspectRatio, temperature } = args;
  const mergedParts: GeminiRequestPart[] = systemInstruction
    ? [{ text: `${systemInstruction}\n\n` }, ...parts]
    : parts;
  const imageConfig: Record<string, unknown> = {};
  if (aspectRatio) imageConfig.aspectRatio = aspectRatio;
  if (useTransparentFlag) imageConfig.background = "TRANSPARENT";
  const generationConfig: Record<string, unknown> = {
    responseModalities: ["TEXT", "IMAGE"],
    ...(temperature !== undefined ? { temperature } : {}),
    ...(Object.keys(imageConfig).length ? { imageConfig } : {}),
  };
  return { contents: [{ role: "user", parts: mergedParts }], generationConfig };
}

/** Every image the model returned, each labelled by the text line before it, plus all text. */
export async function callGeminiImages(args: CallGeminiImageArgs): Promise<{ images: GeminiImage[]; text: string }> {
  const { call, aspectRatio, transparent = false, kind = "generate" } = args;
  const sendOnce = (useTransparentFlag: boolean) =>
    call({ kind, model: IMAGE_MODEL, aspect: aspectRatio ?? null, request: buildImageRequest(args, useTransparentFlag) });

  let payload: GeminiResponse;
  try {
    payload = await sendOnce(transparent);
  } catch (err) {
    if (transparent && isGemini400(err) && /background/i.test(err.message || "")) {
      payload = await sendOnce(false);
    } else {
      throw err;
    }
  }

  const images: GeminiImage[] = [];
  const textChunks: string[] = [];
  let lastLabel = "";
  for (const p of getResponseParts(payload)) {
    if (p.text) {
      const cleaned = p.text.trim();
      if (cleaned) {
        textChunks.push(cleaned);
        const firstLine = cleaned.split("\n")[0].replace(/[*#`]/g, "").trim();
        if (firstLine && firstLine.length <= 64) lastLabel = firstLine;
      }
    }
    const inline = getInlineData(p);
    if (inline) {
      const mime = inline.mimeType || "image/png";
      images.push({ dataUrl: toDataUrl(mime, inline.data), mimeType: mime, label: lastLabel || "" });
      lastLabel = "";
    }
  }
  if (!images.length && !textChunks.length && payload?.promptFeedback?.blockReason) {
    textChunks.push(`Blocked: ${payload.promptFeedback.blockReason}`);
  }
  return { images, text: textChunks.join("\n") };
}

/** The first image the model returned; throws with the model's text when there is none. */
export async function callGeminiImage(args: CallGeminiImageArgs): Promise<GeminiImage> {
  const { images, text } = await callGeminiImages(args);
  if (images.length) return images[0];
  throw new Error(text.split("\n").join(" ").slice(0, 180) || "Model returned no image output.");
}

// ---------------------------------------------------------------------------
// Native SVG layering (task: svg_layering)
// ---------------------------------------------------------------------------

/** The three generationConfig variants tried in order; a 400 moves on to the next. */
export function svgLayeringConfigs(aspectRatio: Aspect | null | undefined): Record<string, unknown>[] {
  return [
    {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: { aspectRatio, imageSize: "1K", task: "svg_layering" },
      thinkingConfig: { thinkingLevel: "HIGH" },
    },
    {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: { aspectRatio, imageSize: "1K", task: "svg_layering" },
    },
    {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: { aspectRatio, task: "SVG_LAYERING" },
    },
  ];
}

export interface SvgLayeringResult {
  svgStr: string;
  previewDataUrl: string | null;
}

/**
 * Layered SVG from Gemini, or null when every variant was rejected (400) or returned no SVG.
 * Other errors are thrown.
 */
export async function callGeminiSvgLayering(args: {
  call: GeminiCall;
  parts: GeminiRequestPart[];
  aspectRatio: Aspect;
  kind?: "generate" | "layers";
}): Promise<SvgLayeringResult | null> {
  const { call, parts, aspectRatio, kind = "generate" } = args;
  const contents = [{ role: "user", parts }];

  for (const generationConfig of svgLayeringConfigs(aspectRatio)) {
    let payload: GeminiResponse;
    try {
      payload = await call({ kind, model: IMAGE_MODEL, aspect: aspectRatio, request: { contents, generationConfig } });
    } catch (err) {
      if (isGemini400(err)) continue;
      throw err;
    }

    let svgStr: string | null = null;
    let previewDataUrl: string | null = null;
    for (const p of getResponseParts(payload)) {
      const inline = getInlineData(p);
      const mime = (inline?.mimeType || "").toLowerCase();
      if (inline && mime.includes("svg")) {
        const decoded = decodeBase64Utf8(inline.data);
        if (/<svg[\s\S]*?<\/svg>/i.test(decoded)) svgStr = decoded;
      } else if (inline && (mime.includes("png") || mime.includes("jpeg") || mime.includes("webp"))) {
        previewDataUrl = toDataUrl(mime, inline.data);
      }
      if (!svgStr && p.text) {
        const match = p.text.match(/<svg[\s\S]*?<\/svg>/i);
        if (match) svgStr = match[0];
      }
    }
    if (svgStr) return { svgStr, previewDataUrl };
  }
  return null;
}

/** Convert a flat ad to layered SVG markup (null when Gemini can't). */
export async function callGeminiNativeSvg(args: {
  call: GeminiCall;
  flatBase64: string;
  flatMime: string;
  aspectRatio: Aspect;
}): Promise<string | null> {
  const prompt =
    "Convert this flat advertisement into a layered SVG with separate named layers for the background, hero product, badges/buttons, and live editable text preserving the exact typography, colors, glows, and layout.";
  const res = await callGeminiSvgLayering({
    call: args.call,
    kind: "layers",
    aspectRatio: args.aspectRatio,
    parts: [{ inlineData: { mimeType: args.flatMime, data: args.flatBase64 } }, { text: prompt }],
  });
  return res ? res.svgStr : null;
}

// ---------------------------------------------------------------------------
// OCR of a transparent block
// ---------------------------------------------------------------------------

export interface OcrResult {
  isText: boolean;
  name?: string;
  text?: string;
  textColor?: string;
  hasFill?: boolean;
  fillColor?: string;
  highlightColor?: string;
  fontSize?: number;
  fontWeight?: number;
  align?: string;
}

export function buildOcrPrompt(blockHeight: number, canvasHeight: number): string {
  return `Inspect this cropped transparent graphic element from an advertisement.
Determine if it is primarily text (headline, subcopy, CTA button, feature bar, or text badge) vs a photo/product/icon-only graphic.
Return ONLY valid JSON:
{
  "isText": true,
  "name": "Headline" | "Subcopy" | "CTA Button" | "Brand Logo" | "Features" | "Badge",
  "text": "EXACT TEXT WITH \\n LINE BREAKS (wrap any words that sit inside a colored highlight box in [square brackets] like YOUR [BULKY WALLET?])",
  "textColor": "#FFFFFF",
  "hasFill": false,
  "fillColor": "#FF5500",
  "highlightColor": "#FF5500",
  "fontSize": 68,
  "fontWeight": 800,
  "align": "center" | "left" | "right"
}
Rules:
- Set isText: false for photos, products, standalone icons, or stylized graphic-only logos that shouldn't be replaced by plain font text.
- Set isText: true for headlines, subheadlines, callouts, feature text, pills, and CTA buttons.
- If part of a line has a colored highlight rectangle behind specific words (e.g. orange box behind "BULKY WALLET?"), wrap ONLY those words in [brackets] and set highlightColor to that box's HEX, with hasFill: false.
- If the ENTIRE block is a solid button or pill badge (e.g. "SHOP NOW ->"), set hasFill: true and fillColor to the button's HEX (do NOT wrap in brackets).
- Estimate fontSize in 1080px canvas pixels based on this block's rendered height (${Math.round(blockHeight)}px on a ${canvasHeight}px canvas).`;
}

/** Parse model text (optionally ```json fenced) into an OcrResult; null if it isn't one. */
export function parseOcrJson(raw: string): OcrResult | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s === -1 || e === -1 || e < s) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(s, e + 1));
    if (parsed && typeof parsed === "object" && typeof (parsed as { isText?: unknown }).isText === "boolean") {
      return parsed as OcrResult;
    }
  } catch (_err) {
    return null;
  }
  return null;
}

/**
 * Ask a vision model whether a cropped block is text, and what it says and looks like.
 * Tries FAST_VISION_MODEL (JSON mode), then IMAGE_MODEL; any failure moves to the next model.
 */
export async function recognizeRgbaTextBlock(args: {
  call: GeminiCall;
  blockDataUrl: string;
  blockWidth: number;
  blockHeight: number;
  canvasHeight: number;
}): Promise<OcrResult | null> {
  const { call, blockDataUrl, blockHeight, canvasHeight } = args;
  if (!blockDataUrl) return null;
  const { mimeType, data } = extractBase64Parts(blockDataUrl, "image/png");
  if (!data) return null;

  const prompt = buildOcrPrompt(blockHeight, canvasHeight);
  for (const model of [FAST_VISION_MODEL, IMAGE_MODEL]) {
    const isNanoBanana = model === IMAGE_MODEL;
    try {
      const payload = await call({
        kind: "recognize",
        model,
        aspect: null,
        request: {
          contents: [{ role: "user", parts: [{ inlineData: { mimeType, data } }, { text: prompt }] }],
          generationConfig: isNanoBanana
            ? { temperature: 0.0, responseModalities: ["TEXT"] }
            : { temperature: 0.0, responseMimeType: "application/json" },
        },
      });
      const raw = getResponseParts(payload)
        .map((p) => p.text || "")
        .join("");
      const parsed = parseOcrJson(raw);
      if (parsed) return parsed;
    } catch (_err) {
      // Try the next model.
    }
  }
  return null;
}
