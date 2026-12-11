/**
 * PNG export: composition SVG -> Blob URL -> <img> -> canvas at the aspect's exact size -> PNG.
 * Ported from app.js L2503-2543. Brand fonts must be embedded (SVG in <img> can't load fonts).
 */
import { ASPECTS, type Composition, type EmbeddedFont } from "./types";
import { buildCompositionSvg } from "./render";

/** base64 data URL for a font file, e.g. fontFileToDataUrl(buf, "font/woff2"). */
export function fontFileToDataUrl(buffer: ArrayBuffer, mime: string): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

/** Standalone SVG document for the composition (what exportPng rasterizes). */
export function exportSvg(composition: Composition, { embeddedFonts }: { embeddedFonts?: EmbeddedFont[] } = {}): string {
  return buildCompositionSvg(composition, { forExport: true, embeddedFonts });
}

export async function exportPng(
  composition: Composition,
  { embeddedFonts }: { embeddedFonts?: EmbeddedFont[] } = {},
): Promise<Blob> {
  const dim = ASPECTS[composition.aspect];
  const svgText = exportSvg(composition, { embeddedFonts });
  const url = URL.createObjectURL(new Blob([svgText], { type: "image/svg+xml;charset=utf-8" }));

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not render the ad for export."));
      el.src = url;
    });
    // Embedded fonts finish decoding after onload in some browsers; wait so text isn't drawn in a fallback face.
    if (typeof img.decode === "function") {
      try {
        await img.decode();
      } catch (_err) {
        // Already loaded; drawing still works.
      }
    }

    const c = document.createElement("canvas");
    c.width = dim.width;
    c.height = dim.height;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("PNG export failed: no canvas context.");
    ctx.clearRect(0, 0, dim.width, dim.height);
    ctx.drawImage(img, 0, 0, dim.width, dim.height);

    return await new Promise<Blob>((resolve, reject) => {
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
