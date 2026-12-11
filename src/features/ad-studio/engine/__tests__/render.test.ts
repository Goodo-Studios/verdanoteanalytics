import { describe, expect, it } from "vitest";
import {
  adaptLayersForAspect,
  buildCompositionSvg,
  classFontSizes,
  extractNativeSvgTextNodes,
  inlineTextUses,
  pinNativeTextFonts,
  updateNativeSvgTextNode,
} from "../render";
import { createTextLayer } from "../text";
import { DEFAULT_FONT_STACK, type Composition, type Layer, type NativeSvgLayer } from "../types";

function comp(layers: Layer[], extra: Partial<Composition> = {}): Composition {
  return { aspect: "1:1", bgDataUrl: null, bgFallbackColor: "#F3EFE6", layers, nativeSvgDefs: "", ...extra };
}

function parseSvg(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc;
}

describe("buildCompositionSvg", () => {
  it("exports a well-formed SVG at the aspect size with the layer text", () => {
    const layer = createTextLayer({ text: "Big Sale\nToday" }, "4:5");
    const svg = buildCompositionSvg(comp([layer], { aspect: "4:5" }), { forExport: true });
    expect(svg.startsWith("<?xml")).toBe(true);
    const doc = parseSvg(svg);
    const root = doc.documentElement;
    expect(root.getAttribute("width")).toBe("1080");
    expect(root.getAttribute("height")).toBe("1350");
    expect(doc.getElementById(layer.id)).not.toBeNull();
    expect(root.textContent).toContain("Big Sale");
    expect(root.textContent).toContain("Today");
    expect(svg).toContain('fill="#F3EFE6"');
  });

  it("uses the layer's font family followed by the default stack", () => {
    const layer = createTextLayer({ text: "Hello", fontFamily: "Brand Sans" });
    const doc = parseSvg(buildCompositionSvg(comp([layer]), { forExport: true }));
    const text = doc.querySelector("text");
    expect(text?.getAttribute("font-family")).toBe(`"Brand Sans", ${DEFAULT_FONT_STACK}`);
  });

  it("pins vector text to the brand font, or to its own font, as an inline style", () => {
    const layer = {
      id: "n1", name: "Layer Headline", kind: "native-svg-node" as const, x: 540, y: 540, scale: 1, rotation: 0, opacity: 1, visible: true,
      rawNodeSvg: '<g><text x="10" y="40" font-family="Georgia, serif" style="fill:#fff;font-size:48px">Hi</text><text x="10" y="90" class="sub">Sub</text></g>',
      sourceViewBox: { x: 0, y: 0, width: 1080, height: 1080 }, width: 1080, height: 1080,
    };
    const branded = pinNativeTextFonts(layer, "Bearaby Goudy");
    const nodes = extractNativeSvgTextNodes(branded.rawNodeSvg);
    expect(nodes.map((n) => n.fontFamily.startsWith('"Bearaby Goudy"'))).toEqual([true, true]);
    expect(branded.rawNodeSvg).toContain("font-size:48px");
    const own = extractNativeSvgTextNodes(pinNativeTextFonts(layer).rawNodeSvg);
    expect(own[0].fontFamily).toBe("Georgia, serif");
    expect(own[1].fontFamily).toBe("");
    const edited = extractNativeSvgTextNodes(updateNativeSvgTextNode(layer, 1, { fontFamily: "Bearaby Gilroy", text: "Shop now" }).rawNodeSvg);
    expect(edited[1].text).toBe("Shop now");
    expect(edited[1].fontFamily.startsWith('"Bearaby Gilroy"')).toBe(true);
  });

  it("gives headline-size vector text the display font and smaller text the body font", () => {
    const layer = {
      id: "n2", name: "Layer Hero Typography", kind: "native-svg-node" as const, x: 540, y: 675, scale: 1, rotation: 0, opacity: 1, visible: true,
      rawNodeSvg: '<g><text font-size="88">Sleep deeper</text><text style="font-size:28px">Free shipping</text></g>',
      sourceViewBox: { x: 0, y: 0, width: 1080, height: 1350 }, width: 1080, height: 1350,
    };
    const nodes = extractNativeSvgTextNodes(pinNativeTextFonts(layer, { headline: "Bearaby Goudy", body: "Bearaby Gilroy" }).rawNodeSvg);
    expect(nodes[0].fontFamily.startsWith('"Bearaby Goudy"')).toBe(true);
    expect(nodes[1].fontFamily.startsWith('"Bearaby Gilroy"')).toBe(true);
  });

  it("inlines text a layer draws through <use> from <defs>, so it can be styled and edited", () => {
    const defs = '<text id="hl" font-size="80" font-family="Goudy Bookletter 1911">Sleep deeper tonight.</text><linearGradient id="g1"/>';
    const layer = {
      id: "n4", name: "Layer Hero Copy", kind: "native-svg-node" as const, x: 540, y: 675, scale: 1, rotation: 0, opacity: 1, visible: true,
      rawNodeSvg: '<g><use href="#hl" x="540" y="254"/><rect fill="url(#g1)" width="10" height="10"/><text font-size="21">Hand-knit</text></g>',
      sourceViewBox: { x: 0, y: 0, width: 1080, height: 1350 }, width: 1080, height: 1350,
    };
    const inlined = inlineTextUses(layer, defs);
    expect(inlined.rawNodeSvg).not.toContain("<use");
    expect(inlined.rawNodeSvg).toContain('translate(540 254)');
    expect(inlined.rawNodeSvg).not.toContain('id="hl"');
    const nodes = extractNativeSvgTextNodes(inlined.rawNodeSvg);
    expect(nodes.map((n) => n.text)).toEqual(["Sleep deeper tonight.", "Hand-knit"]);
    const pinned = extractNativeSvgTextNodes(pinNativeTextFonts(inlined, { headline: "Bearaby Goudy", body: "Bearaby Gilroy" }).rawNodeSvg);
    expect(pinned[0].fontFamily.startsWith('"Bearaby Goudy"')).toBe(true);
    expect(pinned[1].fontFamily.startsWith('"Bearaby Gilroy"')).toBe(true);
    // A layer with no text uses is returned unchanged.
    const plain = { ...layer, rawNodeSvg: '<g><use href="#g1"/></g>' };
    expect(inlineTextUses(plain, defs)).toBe(plain);
  });

  it("reads headline size from the model's class rules", () => {
    const css = '<style>.hl{font-family:Georgia,serif;font-size:96px}.sub, text.tiny{font-size:24px}</style>';
    expect([...classFontSizes(css)]).toEqual([["hl", 96], ["sub", 24], ["tiny", 24]]);
    const layer = {
      id: "n3", name: "Layer Copy", kind: "native-svg-node" as const, x: 540, y: 675, scale: 1, rotation: 0, opacity: 1, visible: true,
      rawNodeSvg: '<g><text class="hl">Sleep deeper</text><text class="sub">Free shipping</text></g>',
      sourceViewBox: { x: 0, y: 0, width: 1080, height: 1350 }, width: 1080, height: 1350,
    };
    const nodes = extractNativeSvgTextNodes(pinNativeTextFonts(layer, { headline: "Bearaby Goudy", body: "Bearaby Gilroy" }, css).rawNodeSvg);
    expect(nodes[0].fontFamily.startsWith('"Bearaby Goudy"')).toBe(true);
    expect(nodes[1].fontFamily.startsWith('"Bearaby Gilroy"')).toBe(true);
  });

  it("also sets the font in an inline style, so page CSS cannot override it", () => {
    const layer = createTextLayer({ text: "Hello", fontFamily: "Brand Sans", fontWeight: 700, fontSize: 64 });
    const doc = parseSvg(buildCompositionSvg(comp([layer]), { forExport: true }));
    const style = doc.querySelector("text")?.getAttribute("style") ?? "";
    // The on-screen markup carries the same text element.
    expect(buildCompositionSvg(comp([layer]))).toContain('style="font-family:&quot;Brand Sans&quot;');
    expect(style).toContain(`font-family:"Brand Sans", ${DEFAULT_FONT_STACK}`);
    expect(style).toContain("font-weight:700");
    expect(style).toContain("font-size:64px");
  });

  it("uses the family on highlighted and button text too", () => {
    const hl = createTextLayer({ text: "Your [wallet]", fontFamily: "Brand Sans" });
    const btn = createTextLayer({ text: "SHOP", hasFill: true, fontFamily: "Brand Sans" });
    const doc = parseSvg(buildCompositionSvg(comp([hl, btn]), { forExport: true }));
    const families = Array.from(doc.querySelectorAll("text")).map((t) => t.getAttribute("font-family"));
    expect(families.length).toBe(3);
    families.forEach((f) => expect(f).toBe(`"Brand Sans", ${DEFAULT_FONT_STACK}`));
    expect(doc.querySelectorAll("rect").length).toBeGreaterThanOrEqual(3); // bg + highlight + button
  });

  it("embeds one @font-face per font in <defs>", () => {
    const layer = createTextLayer({ text: "Hi", fontFamily: "Brand Sans" });
    const svg = buildCompositionSvg(comp([layer]), {
      forExport: true,
      embeddedFonts: [
        { family: "Brand Sans", weight: "700", style: "normal", dataUrl: "data:font/woff2;base64,AAAA" },
        { family: "Brand Sans", weight: "400", style: "italic", dataUrl: "data:font/woff2;base64,BBBB" },
      ],
    });
    const doc = parseSvg(svg);
    const style = doc.querySelector("defs style");
    expect(style).not.toBeNull();
    const css = style?.textContent || "";
    expect(css.match(/@font-face/g)?.length).toBe(2);
    expect(css).toContain('font-family: "Brand Sans"');
    expect(css).toContain("src: url(data:font/woff2;base64,AAAA)");
    expect(css).toContain("font-weight: 700");
    expect(css).toContain("font-style: italic");
  });

  it("emits no <style> without embedded fonts", () => {
    expect(buildCompositionSvg(comp([]), { forExport: true })).not.toContain("<style");
  });

  it("escapes < and & in text", () => {
    const plain = createTextLayer({ text: "Tom & Jerry <3" });
    const hl = createTextLayer({ text: "a < b & [c & d]" });
    const svg = buildCompositionSvg(comp([plain, hl]), { forExport: true });
    expect(svg).toContain("Tom &amp; Jerry &lt;3");
    expect(svg).not.toContain("Tom & Jerry");
    const doc = parseSvg(svg);
    expect(doc.documentElement.textContent).toContain("Tom & Jerry <3");
    expect(doc.documentElement.textContent).toContain("c & d");
  });

  it("skips hidden layers and returns inner markup when not exporting", () => {
    const shown = createTextLayer({ text: "Shown" });
    const hidden = { ...createTextLayer({ text: "Hidden" }), visible: false };
    const inner = buildCompositionSvg(comp([shown, hidden]));
    expect(inner.startsWith("<defs>")).toBe(true);
    expect(inner).toContain(`data-layer-id="${shown.id}"`);
    expect(inner).toContain("Shown");
    expect(inner).not.toContain("Hidden");
  });

  it("draws the background image and leaves it out in checkerboard mode", () => {
    const c = comp([], { bgDataUrl: "data:image/png;base64,QQ==" });
    expect(buildCompositionSvg(c, { forExport: true })).toContain('href="data:image/png;base64,QQ=="');
    expect(buildCompositionSvg(c, { forExport: true, checkerboard: true })).not.toContain("<image");
  });
});

describe("adaptLayersForAspect", () => {
  it("scales y by the height ratio and leaves x alone", () => {
    const layer = createTextLayer({ x: 300, y: 540 }, "1:1");
    const [moved] = adaptLayersForAspect([layer], "1:1", "9:16");
    expect(moved.y).toBe(Math.round(540 * (1920 / 1080)));
    expect(moved.x).toBe(300);
    expect(layer.y).toBe(540);
  });

  it("returns copies when the aspect is unchanged", () => {
    const layer = createTextLayer({ y: 100 });
    const [same] = adaptLayersForAspect([layer], "4:5", "4:5");
    expect(same).toEqual(layer);
    expect(same).not.toBe(layer);
  });
});

describe("native SVG text nodes", () => {
  const layer: NativeSvgLayer = {
    id: "n1",
    name: "Headline",
    kind: "native-svg-node",
    rawNodeSvg:
      '<g id="headline"><text font-size="64" fill="#ff0000">Hello</text><text style="font-size: 20px; fill: #00ff00"><tspan>World</tspan></text></g>',
    sourceViewBox: { x: 0, y: 0, width: 1080, height: 1080 },
    width: 1080,
    height: 1080,
    x: 540,
    y: 540,
    scale: 1,
    rotation: 0,
    opacity: 1,
    visible: true,
  };

  it("reads text, size and fill", () => {
    expect(extractNativeSvgTextNodes(layer.rawNodeSvg)).toEqual([
      { index: 0, text: "Hello", fontSize: 64, fill: "#FF0000", fontFamily: "" },
      { index: 1, text: "World", fontSize: 20, fill: "#00FF00", fontFamily: "" },
    ]);
  });

  it("updates a node and returns a new layer", () => {
    const next = updateNativeSvgTextNode(layer, 1, { text: "Earth", fontSize: 30, fill: "#0000FF" });
    expect(next).not.toBe(layer);
    expect(extractNativeSvgTextNodes(next.rawNodeSvg)[1]).toEqual({
      index: 1,
      text: "Earth",
      fontSize: 30,
      fill: "#0000FF",
      fontFamily: "",
    });
    expect(layer.rawNodeSvg).toContain("World");
  });

  it("returns the same layer for a missing node", () => {
    expect(updateNativeSvgTextNode(layer, 9, { text: "x" })).toBe(layer);
  });
});
