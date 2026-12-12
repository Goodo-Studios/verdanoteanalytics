/**
 * Ad Studio editor model, ported from the HQ ad-studio pack (app/app.js, state + layer shapes).
 * Layers are drawn in array order: index 0 is the bottom.
 */
export type Aspect = "1:1" | "4:5" | "9:16";

export const ASPECTS: Record<Aspect, { width: number; height: number }> = {
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "9:16": { width: 1080, height: 1920 },
};

interface LayerBase {
  id: string;
  name: string;
  /** Centre of the layer in canvas pixels. */
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  visible: boolean;
}

export interface TextLayer extends LayerBase {
  kind: "text";
  /** Lines split by \n; words in [brackets] get a highlight box. */
  text: string;
  fontSize: number;
  fontWeight: number;
  /** CSS font family (a registered brand family, or the default stack). */
  fontFamily: string;
  align: "left" | "center" | "right";
  textColor: string;
  hasFill: boolean;
  fillColor: string;
  highlightColor: string;
  cornerRadius: number;
  paddingX: number;
  paddingY: number;
  originalRgbaDataUrl?: string;
  originalWidth?: number;
  originalHeight?: number;
}

export interface RgbaLayer extends LayerBase {
  kind: "rgba";
  dataUrl: string;
  width: number;
  height: number;
}

export interface NativeSvgLayer extends LayerBase {
  kind: "native-svg-node";
  rawNodeSvg: string;
  sourceViewBox: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
}

export type Layer = TextLayer | RgbaLayer | NativeSvgLayer;

/** A saved image the server loads by row id (US-012): a Vault item or a client library image. */
export interface StoredReference {
  source: "vault" | "library";
  id: string;
}

export interface ReferenceImage {
  id: string;
  name: string;
  /** For an upload, the image sent to Gemini; for a stored reference, only the on-screen thumbnail. */
  dataUrl: string;
  mimeType: string;
  /** Set for Vault and library picks: the request names the row and the server loads the file. */
  stored?: StoredReference;
}

/** Everything the canvas draws (also what history snapshots). */
export interface Composition {
  aspect: Aspect;
  bgDataUrl: string | null;
  bgFallbackColor: string;
  layers: Layer[];
  nativeSvgDefs: string;
}

/** The default text stack when no brand font is chosen. */
export const DEFAULT_FONT_STACK = "Inter, -apple-system, BlinkMacSystemFont, sans-serif";

/**
 * Embedded @font-face rules for export. An SVG drawn through <img> cannot fetch fonts, so the
 * export inlines each used brand face as a data: URL (font-src allows data:).
 */
export interface EmbeddedFont {
  family: string;
  weight: string;
  style: string;
  /** data:font/...;base64,... */
  dataUrl: string;
}

/**
 * One Gemini generateContent call, sent through the ad-studio-generate edge function.
 * `model` must be on the function's allow-list; `request` is the generateContent body.
 */
export type GeminiCall = (args: {
  aspect?: Aspect | null;
  request: Record<string, unknown>;
} & ({ kind: "generate" | "layers" | "recognize"; model: string } | { kind: "rewrite"; model?: undefined })) => Promise<GeminiResponse>;

export interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
}

export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  inline_data?: { mime_type: string; data: string };
}

/** Error from ad-studio-generate, with Gemini's status when it answered 400. */
export class GeminiCallError extends Error {
  constructor(message: string, readonly status: number, readonly upstreamStatus?: number) {
    super(message);
  }
}
