/**
 * Composition -> SVG markup, native SVG <text> helpers and aspect adaptation.
 * Ported from app.js L498-638 and L817-870.
 */
import {
  ASPECTS,
  type Aspect,
  type Composition,
  type EmbeddedFont,
  type Layer,
  type NativeSvgLayer,
} from "./types";
import { fontStackFor, getLayerLocalBox, measureLineSegments, parseTextSegments } from "./text";
import { escapeXml } from "./util";

export interface RenderLayerOptions {
  /** Export markup uses `id=` instead of `data-layer-id=`. */
  forExport?: boolean;
  /** Canvas aspect, used when a native SVG layer has no size. */
  aspect?: Aspect;
}

/** One layer as an SVG <g> positioned by its centre, rotation and scale. */
export function renderLayerSvg(layer: Layer, { forExport = false, aspect = "1:1" }: RenderLayerOptions = {}): string {
  const transform = `translate(${Math.round(layer.x)}, ${Math.round(layer.y)}) rotate(${layer.rotation || 0}) scale(${Number(layer.scale || 1).toFixed(3)})`;
  const dataAttr = forExport ? `id="${escapeXml(layer.id)}"` : `data-layer-id="${escapeXml(layer.id)}"`;
  let inner = "";

  if (layer.kind === "rgba") {
    const w = layer.width || 440;
    const h = layer.height || 440;
    inner = `<image href="${escapeXml(layer.dataUrl)}" x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" />`;
  } else if (layer.kind === "native-svg-node") {
    const w = layer.width || ASPECTS[aspect].width;
    const h = layer.height || ASPECTS[aspect].height;
    const vb = layer.sourceViewBox || { x: 0, y: 0, width: w, height: h };
    const sx = w / (vb.width || w);
    const sy = h / (vb.height || h);
    const tx = -w / 2 - (vb.x || 0) * sx;
    const ty = -h / 2 - (vb.y || 0) * sy;
    inner = `<g transform="translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})">${layer.rawNodeSvg || ""}</g>`;
  } else {
    // Live text / pill / CTA, with inline [highlighted words].
    const box = getLayerLocalBox(layer);
    const lines = (layer.text || "").split("\n");
    const fs = layer.fontSize || 48;
    const fw = layer.fontWeight || 700;
    const lh = lines.length > 1 ? 1.18 : 1.24;
    const align = layer.hasFill ? "center" : layer.align || "center";
    const hasBrackets = /\[[^\]]+\]/.test(layer.text || "");
    const family = escapeXml(fontStackFor(layer.fontFamily));
    // Inline style too: in SVG a presentation attribute loses to any CSS rule, and the app's
    // stylesheet sets font-family on most elements, which would hide the brand font.
    const fontStyle = `style="font-family:${family};font-weight:${fw};font-size:${fs}px"`;

    let rectMarkup = "";
    if (layer.hasFill) {
      const rx = Math.min(layer.cornerRadius ?? 14, box.height / 2);
      rectMarkup = `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${rx}" fill="${escapeXml(layer.fillColor || "#2563EB")}" filter="url(#softDropShadow)" />`;
    }

    if (!hasBrackets && lines.length === 1 && layer.hasFill) {
      inner = `${rectMarkup}<text x="0" y="0" text-anchor="middle" dominant-baseline="central" font-family="${family}" font-size="${fs}" font-weight="${fw}" ${fontStyle} fill="${escapeXml(layer.textColor || "#FFFFFF")}">${escapeXml(lines[0])}</text>`;
    } else if (!hasBrackets) {
      const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
      const tx = align === "center" ? 0 : align === "right" ? box.x + box.width : box.x;
      const totalH = lines.length * fs * lh;
      const startY = -totalH / 2 + fs * 0.84;
      const tspans = lines
        .map((line, i) => `<tspan x="${tx}" y="${Math.round(startY + i * fs * lh)}">${escapeXml(line || " ")}</tspan>`)
        .join("");
      inner = `${rectMarkup}<text text-anchor="${anchor}" font-family="${family}" font-size="${fs}" font-weight="${fw}" ${fontStyle} fill="${escapeXml(layer.textColor || "#0F172A")}">${tspans}</text>`;
    } else {
      const totalH = lines.length * fs * lh;
      const startY = -totalH / 2 + fs * 0.84;
      const hlColor = escapeXml(layer.highlightColor || "#F97316");
      const txtColor = escapeXml(layer.textColor || "#FFFFFF");
      const lineChunks = lines.map((line, i) => {
        const baselineY = Math.round(startY + i * fs * lh);
        const { totalW, measured } = measureLineSegments(parseTextSegments(line), fs, fw, layer.fontFamily);
        let cursorX = align === "center" ? -totalW / 2 : align === "right" ? box.x + box.width - totalW : box.x;

        return measured
          .map((seg) => {
            const x0 = cursorX;
            cursorX += seg.boxW;
            const textEl = (x: number) =>
              `<text x="${Math.round(x)}" y="${baselineY}" text-anchor="start" font-family="${family}" font-size="${fs}" font-weight="${fw}" ${fontStyle} fill="${txtColor}">${escapeXml(seg.text)}</text>`;
            if (seg.highlighted) {
              const rectY = Math.round(baselineY - fs * 0.88);
              const rectH = Math.round(fs * 1.16);
              const rectRx = Math.max(4, Math.round(fs * 0.14));
              return `<rect x="${Math.round(x0)}" y="${rectY}" width="${Math.round(seg.boxW)}" height="${rectH}" rx="${rectRx}" fill="${hlColor}" />${textEl(x0 + seg.padX)}`;
            }
            return textEl(x0);
          })
          .join("");
      });
      inner = `${rectMarkup}<g>${lineChunks.join("")}</g>`;
    }
  }

  return `<g ${dataAttr} transform="${transform}" opacity="${Number(layer.opacity ?? 1).toFixed(2)}">${inner}</g>`;
}

/** CSS for embedded faces, one @font-face per font. */
export function buildFontFaceCss(fonts: EmbeddedFont[]): string {
  return fonts
    .map(
      (f) =>
        `@font-face { font-family: "${f.family.replace(/["\\]/g, "")}"; src: url(${f.dataUrl}); font-weight: ${f.weight}; font-style: ${f.style}; }`,
    )
    .join("\n");
}

export interface BuildCompositionOptions {
  /** A standalone SVG document (with XML prolog and <svg> root) instead of inner markup. */
  forExport?: boolean;
  /** Inline brand faces as @font-face in <defs> (needed for SVG drawn through <img>). */
  embeddedFonts?: EmbeddedFont[];
  /** Leave out the background (editor checkerboard view). */
  checkerboard?: boolean;
}

/** The whole composition. Without forExport this is inner markup for an existing <svg>. */
export function buildCompositionSvg(
  composition: Composition,
  { forExport = false, embeddedFonts, checkerboard = false }: BuildCompositionOptions = {},
): string {
  const dim = ASPECTS[composition.aspect];
  let bgMarkup = "";
  if (!checkerboard) {
    if (composition.bgDataUrl) {
      bgMarkup = `<image href="${escapeXml(composition.bgDataUrl)}" x="0" y="0" width="${dim.width}" height="${dim.height}" preserveAspectRatio="xMidYMid slice" />`;
    } else {
      bgMarkup = `<rect width="${dim.width}" height="${dim.height}" fill="${escapeXml(composition.bgFallbackColor)}" />`;
    }
  }

  const layersMarkup = composition.layers
    .filter((l) => l.visible !== false)
    .map((l) => renderLayerSvg(l, { forExport, aspect: composition.aspect }))
    .join("\n  ");

  const fontStyle =
    embeddedFonts && embeddedFonts.length
      ? `<style type="text/css"><![CDATA[\n${buildFontFaceCss(embeddedFonts)}\n]]></style>`
      : "";

  const defs = [
    "<defs>",
    fontStyle,
    `<filter id="softDropShadow" x="-25%" y="-25%" width="150%" height="150%">`,
    `<feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#0F172A" flood-opacity="0.14" />`,
    `</filter>`,
    composition.nativeSvgDefs || "",
    "</defs>",
  ]
    .filter(Boolean)
    .join("\n");

  if (!forExport) {
    return `${defs}${bgMarkup}${layersMarkup}`;
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${dim.width}" height="${dim.height}" viewBox="0 0 ${dim.width} ${dim.height}">`,
    defs,
    bgMarkup,
    layersMarkup,
    `</svg>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Layers moved for a new aspect: y scales with the canvas height, x stays. */
export function adaptLayersForAspect(layers: Layer[], fromAspect: Aspect, toAspect: Aspect): Layer[] {
  if (fromAspect === toAspect) return layers.map((l) => ({ ...l }));
  const ratioY = ASPECTS[toAspect].height / ASPECTS[fromAspect].height;
  return layers.map((l) => ({ ...l, y: Math.round(l.y * ratioY) }));
}

// ---------------------------------------------------------------------------
// Native SVG <text> node helpers
// ---------------------------------------------------------------------------

export interface NativeSvgTextNode {
  index: number;
  text: string;
  fontSize: number;
  /** #RRGGBB, or #FFFFFF when the node's fill isn't a plain hex. */
  fill: string;
  /** The node's own font-family (inline style first, then the attribute), or "" when unset. */
  fontFamily: string;
}

function parseFragment(rawNodeSvg: string): Document | null {
  const doc = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg">${rawNodeSvg}</svg>`,
    "image/svg+xml",
  );
  if (doc.querySelector("parsererror")) return null;
  return doc;
}

export function extractNativeSvgTextNodes(rawNodeSvg: string | null | undefined): NativeSvgTextNode[] {
  if (!rawNodeSvg) return [];
  const doc = parseFragment(rawNodeSvg);
  if (!doc) return [];
  return Array.from(doc.querySelectorAll("text")).map((el, idx) => {
    const style = el.getAttribute("style") || "";
    const styleSize = style.match(/font-size\s*:\s*([\d.]+)/i)?.[1];
    const styleFill = style.match(/(?:^|;)\s*fill\s*:\s*(#[0-9a-fA-F]{3,6})/i)?.[1];
    const rawSize = parseFloat(el.getAttribute("font-size") || styleSize || "32");
    const rawFill = el.getAttribute("fill") || styleFill || "#FFFFFF";
    const styleFamily = style.match(/font-family\s*:\s*([^;]+)/i)?.[1]?.trim();
    return {
      index: idx,
      text: el.textContent || "",
      fontSize: Number.isFinite(rawSize) ? Math.round(rawSize) : 32,
      fill: /^#[0-9a-fA-F]{6}$/.test(rawFill) ? rawFill.toUpperCase() : "#FFFFFF",
      fontFamily: styleFamily || el.getAttribute("font-family") || "",
    };
  });
}

export interface NativeSvgTextPatch {
  text?: string;
  fontSize?: number;
  fill?: string;
  /** A family name or a full CSS stack; written as an attribute and as an inline style. */
  fontFamily?: string;
}

/**
 * Set the font on a <text> element so it holds both on screen and in the export: the attribute,
 * plus an inline style, because in SVG an attribute loses to any CSS rule (the app's stylesheet,
 * or a class rule in the model's own <defs>).
 */
function setTextFont(target: Element, family: string): void {
  const stack = fontStackFor(family);
  target.setAttribute("font-family", stack);
  const rest = (target.getAttribute("style") || "").replace(/(^|;)\s*font-family\s*:[^;]*;?/gi, "$1").replace(/^;+|;+$/g, "");
  target.setAttribute("style", `font-family:${stack}${rest ? `;${rest}` : ""}`);
}

/** A copy of the layer with one <text> node changed (the same layer if the node isn't found). */
export function updateNativeSvgTextNode(
  layer: NativeSvgLayer,
  textIndex: number,
  patch: NativeSvgTextPatch,
): NativeSvgLayer {
  const doc = parseFragment(layer.rawNodeSvg || "");
  if (!doc) return layer;
  const target = doc.querySelectorAll("text")[textIndex];
  if (!target) return layer;

  if (patch.text !== undefined) {
    const tspans = target.querySelectorAll("tspan");
    if (tspans.length === 1) tspans[0].textContent = patch.text;
    else target.textContent = patch.text;
  }
  if (patch.fontSize !== undefined) {
    target.setAttribute("font-size", String(patch.fontSize));
    const style = target.getAttribute("style");
    if (style !== null) target.setAttribute("style", style.replace(/font-size\s*:[^;]+;?/gi, ""));
  }
  if (patch.fontFamily !== undefined) setTextFont(target, patch.fontFamily);
  if (patch.fill !== undefined) {
    target.setAttribute("fill", patch.fill);
    const style = target.getAttribute("style");
    if (style !== null) target.setAttribute("style", style.replace(/(^|;)\s*fill\s*:[^;]+;?/gi, "$1"));
  }

  const serializer = new XMLSerializer();
  const rawNodeSvg = Array.from(doc.documentElement.childNodes)
    .map((n) => serializer.serializeToString(n))
    .join("");
  return { ...layer, rawNodeSvg };
}

/** Brand fonts for vector text: headline-size text (in canvas pixels) gets `headline`, the rest `body`. */
export interface NativeFontChoice {
  headline: string;
  body: string;
  /** Font size at or above which a node counts as headline text. Default 56 (on a 1080 wide canvas). */
  headlineMinSize?: number;
  /**
   * Sizes measured in the browser, in canvas pixels, per text node in document order. They win
   * over sizes read from the markup, which misses sizes set by transforms or nested CSS.
   */
  sizes?: (number | undefined)[];
}

/**
 * Pin the font of every <text> in a native layer. With a choice, each node gets the brand font by
 * its size (a single family applies to every node); without one, each node keeps its own family.
 * Either way the font is written so page CSS cannot replace it. Sizes are the node's own
 * font-size, which the layer's viewBox scales the same way for every node.
 */
/** font-size per class from the model's <style> rules (".hl{font-size:96px}" and ".a, .b {...}"). */
export function classFontSizes(cssText: string | null | undefined): Map<string, number> {
  const sizes = new Map<string, number>();
  // <defs> markup: drop the tags (and CDATA markers) so only the CSS text is left.
  const css = (cssText || "").replace(/<!\[CDATA\[|\]\]>/g, " ").replace(/<[^>]*>/g, " ");
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const size = parseFloat(m[2].match(/font-size\s*:\s*([\d.]+)/i)?.[1] ?? "");
    if (!Number.isFinite(size)) continue;
    for (const sel of m[1].split(",")) {
      const cls = sel.trim().match(/^(?:text)?\.([\w-]+)$/)?.[1];
      if (cls) sizes.set(cls, size);
    }
  }
  return sizes;
}

export function pinNativeTextFonts(
  layer: NativeSvgLayer,
  choice?: NativeFontChoice | string | null,
  /** The model's <defs> markup, to read sizes set through classes. */
  defsCss?: string | null,
): NativeSvgLayer {
  const doc = parseFragment(layer.rawNodeSvg || "");
  if (!doc) return layer;
  const nodes = Array.from(doc.querySelectorAll("text"));
  if (nodes.length === 0) return layer;
  const scale = layer.sourceViewBox?.width ? (layer.width || layer.sourceViewBox.width) / layer.sourceViewBox.width : 1;
  const classSizes = classFontSizes(defsCss);
  nodes.forEach((el, index) => {
    const style = el.getAttribute("style") || "";
    const own = style.match(/font-family\s*:\s*([^;]+)/i)?.[1]?.trim() || el.getAttribute("font-family") || "";
    let chosen = own;
    if (typeof choice === "string" && choice) chosen = choice;
    else if (choice && typeof choice === "object") {
      const fromClass = (el.getAttribute("class") || "").split(/\s+/).map((c) => classSizes.get(c)).find((v) => v !== undefined);
      const raw = parseFloat(style.match(/font-size\s*:\s*([\d.]+)/i)?.[1] || el.getAttribute("font-size") || String(fromClass ?? 32));
      const measured = choice.sizes?.[index];
      const size = measured !== undefined && Number.isFinite(measured) ? measured : (Number.isFinite(raw) ? raw : 32) * scale;
      chosen = size >= (choice.headlineMinSize ?? 56) ? choice.headline : choice.body;
    }
    if (chosen) setTextFont(el, chosen);
  });
  const serializer = new XMLSerializer();
  const rawNodeSvg = Array.from(doc.documentElement.childNodes)
    .map((n) => serializer.serializeToString(n))
    .join("");
  return { ...layer, rawNodeSvg };
}

/**
 * Copy text that a layer draws through <use href="#id"> (with the text kept in <defs>) into the
 * layer itself, so the brand font, size measuring and the text inspector reach it. Only uses whose
 * target is or contains a <text> are inlined; other uses (shapes, gradients) stay as they are.
 */
export function inlineTextUses(layer: NativeSvgLayer, defsMarkup: string | null | undefined): NativeSvgLayer {
  if (!defsMarkup || !/<use\b/i.test(layer.rawNodeSvg || "")) return layer;
  const defs = parseFragment(defsMarkup);
  const doc = parseFragment(layer.rawNodeSvg || "");
  if (!defs || !doc) return layer;
  const byId = new Map<string, Element>();
  for (const el of Array.from(defs.documentElement.querySelectorAll("[id]"))) byId.set(el.getAttribute("id") as string, el);
  let changed = false;
  for (const use of Array.from(doc.querySelectorAll("use"))) {
    const ref = (use.getAttribute("href") || use.getAttributeNS("http://www.w3.org/1999/xlink", "href") || use.getAttribute("xlink:href") || "").trim();
    if (!ref.startsWith("#")) continue;
    const target = byId.get(ref.slice(1));
    if (!target || !(target.tagName.toLowerCase() === "text" || target.querySelector("text"))) continue;
    const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
    const x = parseFloat(use.getAttribute("x") || "0") || 0;
    const y = parseFloat(use.getAttribute("y") || "0") || 0;
    const transform = [use.getAttribute("transform") || "", x || y ? `translate(${x} ${y})` : ""].filter(Boolean).join(" ");
    if (transform) g.setAttribute("transform", transform);
    for (const attr of ["class", "style", "fill", "opacity", "font-family", "font-size", "font-weight"]) {
      const v = use.getAttribute(attr);
      if (v !== null) g.setAttribute(attr, v);
    }
    const source = target.tagName.toLowerCase() === "symbol" ? Array.from(target.childNodes) : [target];
    for (const node of source) {
      const copy = doc.importNode(node, true) as Element;
      if (copy.nodeType === 1) {
        copy.removeAttribute("id");
        copy.querySelectorAll?.("[id]").forEach((el) => el.removeAttribute("id"));
      }
      g.appendChild(copy);
    }
    use.replaceWith(g);
    changed = true;
  }
  if (!changed) return layer;
  const serializer = new XMLSerializer();
  const rawNodeSvg = Array.from(doc.documentElement.childNodes)
    .map((n) => serializer.serializeToString(n))
    .join("");
  return { ...layer, rawNodeSvg };
}
