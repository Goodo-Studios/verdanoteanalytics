import { describe, expect, it } from "vitest";
import {
  FAST_VISION_MODEL,
  IMAGE_MODEL,
  callGeminiImage,
  callGeminiImages,
  callGeminiSvgLayering,
  extractBase64Parts,
  parseOcrJson,
  recognizeRgbaTextBlock,
} from "../gemini";
import { GeminiCallError, type GeminiCall, type GeminiResponse } from "../types";

type CallArgs = Parameters<GeminiCall>[0];

/** A GeminiCall that records each call and answers from a queue (Error entries are thrown). */
function fakeCall(responses: Array<GeminiResponse | Error>) {
  const calls: CallArgs[] = [];
  const call: GeminiCall = async (args) => {
    calls.push(JSON.parse(JSON.stringify(args)) as CallArgs);
    const next = responses.shift();
    if (next === undefined) throw new Error("no more fake responses");
    if (next instanceof Error) throw next;
    return next;
  };
  return { call, calls };
}

const imageResponse = (data = "AAAA", mimeType = "image/png", label?: string): GeminiResponse => ({
  candidates: [
    { content: { parts: [...(label ? [{ text: label }] : []), { inlineData: { mimeType, data } }] } },
  ],
});

const textResponse = (text: string): GeminiResponse => ({ candidates: [{ content: { parts: [{ text }] } }] });

function generationConfig(args: CallArgs): Record<string, unknown> {
  return args.request.generationConfig as Record<string, unknown>;
}

describe("extractBase64Parts", () => {
  it("splits a data URL", () => {
    expect(extractBase64Parts("data:image/jpeg;base64,QUJD")).toEqual({ mimeType: "image/jpeg", data: "QUJD" });
  });
  it("returns empty data for non data URLs", () => {
    expect(extractBase64Parts("https://x/y.png", "image/webp")).toEqual({ mimeType: "image/webp", data: "" });
  });
});

describe("callGeminiImage", () => {
  it("sends TEXT+IMAGE modalities, the aspect ratio, and the system instruction as the first part", async () => {
    const { call, calls } = fakeCall([imageResponse("ZZZZ", "image/png")]);
    const img = await callGeminiImage({
      call,
      parts: [{ text: "brief" }],
      systemInstruction: "be great",
      aspectRatio: "4:5",
      temperature: 0.2,
    });
    expect(img.dataUrl).toBe("data:image/png;base64,ZZZZ");
    expect(calls).toHaveLength(1);
    const [c] = calls;
    expect(c.kind).toBe("generate");
    expect(c.model).toBe(IMAGE_MODEL);
    expect(c.aspect).toBe("4:5");
    expect(c.request.contents).toEqual([{ role: "user", parts: [{ text: "be great\n\n" }, { text: "brief" }] }]);
    expect(generationConfig(c)).toEqual({
      responseModalities: ["TEXT", "IMAGE"],
      temperature: 0.2,
      imageConfig: { aspectRatio: "4:5" },
    });
  });

  it("asks for a transparent background and retries without it on a 400 about background", async () => {
    const { call, calls } = fakeCall([
      new GeminiCallError("Invalid value for imageConfig.background", 400),
      imageResponse(),
    ]);
    await callGeminiImage({ call, kind: "layers", parts: [{ text: "x" }], aspectRatio: "1:1", transparent: true });
    expect(calls).toHaveLength(2);
    expect(calls[0].kind).toBe("layers");
    expect(generationConfig(calls[0]).imageConfig).toEqual({ aspectRatio: "1:1", background: "TRANSPARENT" });
    expect(generationConfig(calls[1]).imageConfig).toEqual({ aspectRatio: "1:1" });
  });

  it("does not retry a 400 that isn't about background", async () => {
    const { call, calls } = fakeCall([new GeminiCallError("bad prompt", 400), imageResponse()]);
    await expect(
      callGeminiImage({ call, parts: [{ text: "x" }], aspectRatio: "1:1", transparent: true }),
    ).rejects.toThrow("bad prompt");
    expect(calls).toHaveLength(1);
  });

  it("throws the model's text when no image comes back", async () => {
    const { call } = fakeCall([textResponse("I can't draw that")]);
    await expect(callGeminiImage({ call, parts: [{ text: "x" }] })).rejects.toThrow("I can't draw that");
  });

  it("returns every image with the label written before it (snake_case parts too)", async () => {
    const { call } = fakeCall([
      {
        candidates: [
          {
            content: {
              parts: [
                { text: "**Background**" },
                { inlineData: { mimeType: "image/png", data: "BG" } },
                { text: "Hero Product" },
                { inline_data: { mime_type: "image/webp", data: "HERO" } },
                { inlineData: { mimeType: "image/png", data: "X" } },
              ],
            },
          },
        ],
      },
    ]);
    const { images } = await callGeminiImages({ call, parts: [{ text: "x" }] });
    expect(images.map((i) => [i.label, i.dataUrl])).toEqual([
      ["Background", "data:image/png;base64,BG"],
      ["Hero Product", "data:image/webp;base64,HERO"],
      ["", "data:image/png;base64,X"],
    ]);
  });
});

describe("callGeminiSvgLayering", () => {
  it("tries the three config variants on 400 and returns the SVG", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
    const { call, calls } = fakeCall([
      new GeminiCallError("unknown task", 400),
      new GeminiCallError("unknown task", 400),
      { candidates: [{ content: { parts: [{ text: `Here you go:\n${svg}` }] } }] },
    ]);
    const res = await callGeminiSvgLayering({ call, parts: [{ text: "brief" }], aspectRatio: "9:16" });
    expect(res?.svgStr).toBe(svg);
    expect(calls.map((c) => (generationConfig(c).imageConfig as Record<string, unknown>).task)).toEqual([
      "svg_layering",
      "svg_layering",
      "SVG_LAYERING",
    ]);
    expect(generationConfig(calls[0]).thinkingConfig).toEqual({ thinkingLevel: "HIGH" });
    expect(generationConfig(calls[1]).thinkingConfig).toBeUndefined();
  });

  it("returns null when every variant is rejected", async () => {
    const e = () => new GeminiCallError("nope", 400);
    const { call } = fakeCall([e(), e(), e()]);
    expect(await callGeminiSvgLayering({ call, parts: [], aspectRatio: "1:1" })).toBeNull();
  });

  it("throws non-400 errors", async () => {
    const { call } = fakeCall([new GeminiCallError("server down", 502)]);
    await expect(callGeminiSvgLayering({ call, parts: [], aspectRatio: "1:1" })).rejects.toThrow("server down");
  });
});

describe("recognizeRgbaTextBlock", () => {
  const block = "data:image/png;base64,QUJD";

  it("asks flash for JSON and parses a fenced answer", async () => {
    const { call, calls } = fakeCall([textResponse('```json\n{"isText": true, "text": "SHOP NOW", "hasFill": true}\n```')]);
    const res = await recognizeRgbaTextBlock({ call, blockDataUrl: block, blockWidth: 200, blockHeight: 80, canvasHeight: 1080 });
    expect(res).toEqual({ isText: true, text: "SHOP NOW", hasFill: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: "recognize", model: FAST_VISION_MODEL, aspect: null });
    expect(generationConfig(calls[0])).toEqual({ temperature: 0, responseMimeType: "application/json" });
    const parts = (calls[0].request.contents as Array<{ parts: Array<Record<string, unknown>> }>)[0].parts;
    expect(parts[0]).toEqual({ inlineData: { mimeType: "image/png", data: "QUJD" } });
    expect(String(parts[1].text)).toContain("(80px on a 1080px canvas)");
  });

  it("falls back from flash to nano-banana when flash fails", async () => {
    const { call, calls } = fakeCall([
      new GeminiCallError("model overloaded", 503),
      textResponse('Sure! {"isText": false, "name": "Brand Logo"} hope that helps'),
    ]);
    const res = await recognizeRgbaTextBlock({ call, blockDataUrl: block, blockWidth: 1, blockHeight: 1, canvasHeight: 1350 });
    expect(res).toEqual({ isText: false, name: "Brand Logo" });
    expect(calls.map((c) => c.model)).toEqual([FAST_VISION_MODEL, IMAGE_MODEL]);
    expect(generationConfig(calls[1])).toEqual({ temperature: 0, responseModalities: ["TEXT"] });
  });

  it("falls back when flash answers without valid JSON, and returns null when both fail", async () => {
    const { call, calls } = fakeCall([textResponse("no idea"), textResponse('{"text": "missing isText"}')]);
    const res = await recognizeRgbaTextBlock({ call, blockDataUrl: block, blockWidth: 1, blockHeight: 1, canvasHeight: 1080 });
    expect(res).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("makes no call for a non data URL", async () => {
    const { call, calls } = fakeCall([]);
    expect(await recognizeRgbaTextBlock({ call, blockDataUrl: "blob:x", blockWidth: 1, blockHeight: 1, canvasHeight: 1 })).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("parseOcrJson", () => {
  it("parses a bare object and rejects junk", () => {
    expect(parseOcrJson('{"isText":true,"text":"Hi"}')).toEqual({ isText: true, text: "Hi" });
    expect(parseOcrJson("{not json}")).toBeNull();
    expect(parseOcrJson("")).toBeNull();
  });
});
