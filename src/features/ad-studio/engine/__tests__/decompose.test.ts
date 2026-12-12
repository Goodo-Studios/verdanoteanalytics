import { describe, expect, it } from "vitest";
import {
  applyTextDefaults,
  buildGenerateParts,
  buildLayerFromRgbaBlock,
  decomposeUpload,
  generateAd,
  nameBands,
  parseNativeSvgToLayers,
} from "../decompose";
import { createTextLayer } from "../text";
import { GeminiCallError, type GeminiCall, type GeminiResponse } from "../types";

type CallArgs = Parameters<GeminiCall>[0];

function fakeCall(responses: Array<GeminiResponse | Error>) {
  const calls: CallArgs[] = [];
  const call: GeminiCall = async (args) => {
    calls.push(args);
    const next = responses.shift();
    if (next === undefined) throw new Error("no more fake responses");
    if (next instanceof Error) throw next;
    return next;
  };
  return { call, calls };
}

const textResponse = (text: string): GeminiResponse => ({ candidates: [{ content: { parts: [{ text }] } }] });

const LAYERED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 540">
  <defs><linearGradient id="g"/></defs>
  <style>.a{fill:red}</style>
  <title>ad</title>
  <rect id="background_plate" width="540" height="540" fill="url(#g)"/>
  <g><text font-size="40">Big Sale Today</text></g>
  <circle r="4"/>
</svg>`;

describe("parseNativeSvgToLayers", () => {
  it("turns top-level children into full-canvas layers and collects defs", () => {
    const res = parseNativeSvgToLayers(LAYERED_SVG, "4:5");
    expect(res).not.toBeNull();
    const { defs, layers } = res!;
    expect(defs).toContain("linearGradient");
    expect(defs).toContain(".a{fill:red}");
    expect(layers.map((l) => l.name)).toEqual(["Background Plate", "Big Sale Today", "Layer 6"]);
    expect(layers[0]).toMatchObject({
      kind: "native-svg-node",
      sourceViewBox: { x: 0, y: 0, width: 540, height: 540 },
      width: 1080,
      height: 1350,
      x: 540,
      y: 675,
    });
  });

  it("returns null for broken or empty SVG", () => {
    expect(parseNativeSvgToLayers("<svg", "1:1")).toBeNull();
    expect(parseNativeSvgToLayers('<svg xmlns="http://www.w3.org/2000/svg"><defs/></svg>', "1:1")).toBeNull();
  });
});

describe("nameBands", () => {
  it("names a single band with the fallback and several by position", () => {
    expect(nameBands([{ dataUrl: "", x: 0, y: 0, width: 1, height: 1 }], "Overlay")[0].name).toBe("Overlay");
    const named = nameBands(
      [
        { dataUrl: "", x: 0, y: 0, width: 1, height: 1, cyPct: 0.1, bhPct: 0.05, bwPct: 0.3 },
        { dataUrl: "", x: 0, y: 0, width: 1, height: 1, cyPct: 0.3, bhPct: 0.12, bwPct: 0.9 },
        { dataUrl: "", x: 0, y: 0, width: 1, height: 1, cyPct: 0.5, bhPct: 0.03, bwPct: 0.9 },
        { dataUrl: "", x: 0, y: 0, width: 1, height: 1, cyPct: 0.85, bhPct: 0.06, bwPct: 0.4 },
      ],
      "x",
    );
    expect(named.map((n) => n.name)).toEqual(["Brand Logo", "Headline", "Subcopy 2", "CTA Button"]);
  });
});

describe("buildLayerFromRgbaBlock", () => {
  const blk = { dataUrl: "data:image/png;base64,QUJD", x: 100, y: 200, width: 300, height: 90, name: "Headline" };

  it("makes a text layer from OCR, clamped, with the default family and brand colour fallback", async () => {
    const { call } = fakeCall([
      textResponse('{"isText":true,"name":"Headline","text":" BIG [SALE] ","textColor":"nope","fontSize":400,"fontWeight":900,"align":"left"}'),
    ]);
    const layer = await buildLayerFromRgbaBlock(blk, {
      call,
      canvasHeight: 1080,
      aspect: "1:1",
      textDefaults: { fontFamily: "Brand Sans", textColor: "#112233" },
    });
    expect(layer).toMatchObject({
      kind: "text",
      name: "Headline",
      text: "BIG [SALE]",
      x: 100,
      y: 200,
      fontSize: 150,
      fontWeight: 800,
      align: "left",
      fontFamily: "Brand Sans",
      textColor: "#112233",
      originalRgbaDataUrl: blk.dataUrl,
      originalWidth: 300,
      originalHeight: 90,
    });
  });

  it("keeps the block as an image layer when it isn't text", async () => {
    const { call } = fakeCall([textResponse('{"isText":false,"name":"Brand Logo"}')]);
    const layer = await buildLayerFromRgbaBlock(blk, { call, canvasHeight: 1080, aspect: "1:1" });
    expect(layer).toMatchObject({ kind: "rgba", name: "Brand Logo", dataUrl: blk.dataUrl, width: 300, height: 90 });
  });
});

describe("applyTextDefaults", () => {
  it("puts the headline family on the largest block and *Headline* names, body family elsewhere", () => {
    const big = createTextLayer({ name: "Offer", fontSize: 120 });
    const head = createTextLayer({ name: "Sub Headline", fontSize: 40 });
    const body = createTextLayer({ name: "Subcopy", fontSize: 30 });
    const out = applyTextDefaults([big, head, body], { fontFamily: "Body", headlineFamily: "Display" });
    expect(out.map((l) => (l.kind === "text" ? l.fontFamily : null))).toEqual(["Display", "Display", "Body"]);
  });

  it("falls back to fontFamily for headlines and leaves layers alone without defaults", () => {
    const big = createTextLayer({ fontSize: 120 });
    expect(applyTextDefaults([big], { fontFamily: "Body" })[0]).toMatchObject({ fontFamily: "Body" });
    expect(applyTextDefaults([big])[0]).toBe(big);
  });
});

describe("generateAd", () => {
  it("builds reference + brief parts", () => {
    const parts = buildGenerateParts("1:1", "  red shoes ", [
      { id: "r", name: "shoe.png", dataUrl: "data:image/png;base64,UA==", mimeType: "image/png" },
      { id: "s", name: "bad", dataUrl: "", mimeType: "image/png" },
    ]);
    expect(parts).toEqual([
      { text: "Reference image: shoe.png" },
      { inlineData: { mimeType: "image/png", data: "UA==" } },
      { text: "Create a polished 1:1 (1080x1080) commercial static advertisement.\nBrief: red shoes" },
    ]);
  });

  it("uses the one-shot layered SVG when Gemini returns one", async () => {
    const { call, calls } = fakeCall([
      {
        candidates: [
          {
            content: {
              parts: [{ text: LAYERED_SVG }, { inlineData: { mimeType: "image/png", data: "PREVIEW" } }],
            },
          },
        ],
      },
    ]);
    const statuses: string[] = [];
    const res = await generateAd({ call, aspect: "1:1", brief: "sale", refs: [], onStatus: (s) => statuses.push(s) });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: "generate", aspect: "1:1" });
    expect(res.layers).toHaveLength(3);
    expect(res.bgDataUrl).toBeNull();
    expect(res.originalFlatAdUrl).toBe("data:image/png;base64,PREVIEW");
    expect(res.nativeSvgDefs).toContain("linearGradient");
    expect(res.selectedId).toBe(res.layers[1].id); // first layer holding a <text>
    expect(statuses[0]).toMatch(/layered ad/i);
  });

  it("propagates the flat generation error when the SVG path and flat ad both fail", async () => {
    const e400 = () => new GeminiCallError("unsupported", 400);
    const { call, calls } = fakeCall([e400(), e400(), e400(), textResponse("blocked by policy")]);
    await expect(generateAd({ call, aspect: "1:1", brief: "", refs: [] })).rejects.toThrow("blocked by policy");
    expect(calls).toHaveLength(4);
    expect(calls[3]).toMatchObject({ kind: "generate", model: "gemini-nano-banana-3" });
    const firstPart = (calls[3].request.contents as Array<{ parts: Array<{ text?: string }> }>)[0].parts[0];
    expect(firstPart.text).toMatch(/^You are a world-class performance creative director/);
  });
});

describe("decomposeUpload", () => {
  it("returns native layers from the SVG conversion tier and keeps the upload as the original", async () => {
    const svgB64 = btoa(LAYERED_SVG);
    const { call, calls } = fakeCall([
      { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/svg+xml", data: svgB64 } }] } }] },
    ]);
    const upload = "data:image/jpeg;base64,QUJD";
    const res = await decomposeUpload({ call, aspect: "1:1", dataUrl: upload, mimeType: "image/jpeg" });
    expect(calls[0].kind).toBe("layers");
    expect(res.layers).toHaveLength(3);
    expect(res.summary).toBe("Split into 3 native vector layers");
    expect(res.originalFlatAdUrl).toBe(upload);
  });

  it("rejects an upload that isn't a data URL", async () => {
    const { call } = fakeCall([]);
    await expect(decomposeUpload({ call, aspect: "1:1", dataUrl: "blob:abc" })).rejects.toThrow(/flat ad image data/);
  });
});
