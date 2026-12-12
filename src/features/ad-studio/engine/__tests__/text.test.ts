import { describe, expect, it } from "vitest";
import { createTextLayer, fontStackFor, getLayerLocalBox, measureSegmentText, parseTextSegments } from "../text";
import { DEFAULT_FONT_STACK } from "../types";

describe("parseTextSegments", () => {
  it("splits plain and [highlighted] runs in order", () => {
    expect(parseTextSegments("YOUR [BULKY WALLET?] IS DONE")).toEqual([
      { text: "YOUR ", highlighted: false },
      { text: "BULKY WALLET?", highlighted: true },
      { text: " IS DONE", highlighted: false },
    ]);
  });

  it("handles several highlights and a leading highlight", () => {
    expect(parseTextSegments("[A] b [C]")).toEqual([
      { text: "A", highlighted: true },
      { text: " b ", highlighted: false },
      { text: "C", highlighted: true },
    ]);
  });

  it("returns one blank segment for an empty line", () => {
    expect(parseTextSegments("")).toEqual([{ text: " ", highlighted: false }]);
  });

  it("leaves empty brackets as plain text", () => {
    expect(parseTextSegments("a [] b")).toEqual([{ text: "a [] b", highlighted: false }]);
  });
});

describe("fontStackFor", () => {
  it("quotes a brand family ahead of the default stack", () => {
    expect(fontStackFor("Brand Sans")).toBe(`"Brand Sans", ${DEFAULT_FONT_STACK}`);
  });
  it("uses the default stack for empty or default values", () => {
    expect(fontStackFor("")).toBe(DEFAULT_FONT_STACK);
    expect(fontStackFor(undefined)).toBe(DEFAULT_FONT_STACK);
    expect(fontStackFor(DEFAULT_FONT_STACK)).toBe(DEFAULT_FONT_STACK);
  });
});

describe("measurement without a canvas (jsdom)", () => {
  it("estimates width as chars * fontSize * 0.55", () => {
    expect(measureSegmentText("abcd", 100, 700, "Brand")).toBeCloseTo(4 * 100 * 0.55);
  });

  it("sizes a text layer box from the estimate", () => {
    const layer = createTextLayer({ text: "Hello world", fontSize: 50 });
    const box = getLayerLocalBox(layer);
    expect(box.width).toBe(Math.round(11 * 50 * 0.55));
    expect(box.height).toBe(Math.round(50 * 1.24));
    expect(box.x).toBe(-box.width / 2);
  });

  it("adds fill padding for buttons", () => {
    const layer = createTextLayer({ text: "SHOP NOW", fontSize: 40, hasFill: true });
    const box = getLayerLocalBox(layer);
    const textW = Math.max(96, Math.round(8 * 40 * 0.55));
    expect(box.width).toBe(textW + 36 * 2);
  });
});

describe("createTextLayer", () => {
  it("fills defaults, centres on the aspect and uses the default font stack", () => {
    const layer = createTextLayer({}, "9:16");
    expect(layer).toMatchObject({
      kind: "text",
      name: "Text",
      text: "Your headline here",
      x: 540,
      y: 960,
      scale: 1,
      rotation: 0,
      opacity: 1,
      visible: true,
      fontSize: 64,
      fontWeight: 800,
      fontFamily: DEFAULT_FONT_STACK,
      align: "center",
      textColor: "#0F172A",
      hasFill: false,
      paddingX: 20,
      paddingY: 12,
    });
    expect(layer.id).toMatch(/^text-/);
    expect(layer.originalRgbaDataUrl).toBeUndefined();
  });

  it("keeps a given font family and button padding", () => {
    const layer = createTextLayer({ fontFamily: "Brand Serif", hasFill: true, x: 10, y: 20 });
    expect(layer.fontFamily).toBe("Brand Serif");
    expect(layer.paddingX).toBe(36);
    expect(layer.paddingY).toBe(20);
    expect([layer.x, layer.y]).toEqual([10, 20]);
  });

  it("gives each layer a unique id", () => {
    expect(createTextLayer().id).not.toBe(createTextLayer().id);
  });
});
