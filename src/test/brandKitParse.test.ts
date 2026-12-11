// The browser (src/lib/brandKitParse.ts) and the Node import script (scripts/import-brand-kit.mjs)
// read kits the same way. Both run on the same cases here so they cannot drift apart.
import { describe, expect, it } from "vitest";
import * as web from "@/lib/brandKitParse";
// @ts-expect-error plain .mjs script without types
import * as node from "../../scripts/import-brand-kit.mjs";

const KIT = {
  colors: { primary_text: "#003057", link: "#003057", background: "#F8F5F2", palette_by_frequency: [["#003057", 917]] },
  typography: {
    display_font: "Goudy",
    body_font: "Gilroy, arial",
    scale: {
      h1: { font: "Goudy", weight: "700" },
      h2: { font: "Gilroy, arial", weight: "800", note: "Homepage section headings are Gilroy 800." },
      body: { font: "Gilroy, arial", weight: "400" },
    },
  },
};
const FONTS = [
  { family: "Gilroy", weight: "400", style: "normal", storage_path: "a/fonts/r.otf" },
  { family: "Gilroy", weight: "700", style: "normal", storage_path: "a/fonts/b.otf" },
  { family: "Goudy", weight: "100 900", style: "normal", storage_path: "a/fonts/g.otf" },
];

describe("browser and script read kits the same way", () => {
  for (const name of ["Gilroy-Light.otf", "Gilroy-SemiBold.otf", "Gilroy-ExtraBold.woff2", "Inter-700.woff2", "inter_n5.woff2", "GoudyStd-Heavyface.otf"]) {
    it(`weight of ${name}`, () => expect(web.weightFromFileName(name)).toBe(node.weightFromFileName(name)));
  }
  it("colors", () => expect(web.kitColors(KIT)).toEqual(node.kitColors(KIT)));
  it("missing weights", () => {
    expect(web.missingFonts(KIT, FONTS)).toEqual(node.missingFonts(KIT, FONTS));
    expect(web.missingFonts(KIT, FONTS)).toEqual([{ family: "Gilroy", weight: "800", note: "No Gilroy 800 file saved; not substituted." }]);
  });
  it("aliases", () => expect(web.aliasFamily("Mikado", ["MikadoLP", "Inter"])).toBe(node.aliasFamily("Mikado", ["MikadoLP", "Inter"])));
});

describe("browser-only checks", () => {
  it("refuses a file that is not a font, with a clear message", () => {
    expect(web.fontFileProblem({ name: "logo.png", size: 10 })).toBe("logo.png is not a font file. Upload .woff2, .woff, .otf or .ttf.");
    expect(web.fontFileProblem({ name: "Gilroy-Bold.woff2", size: 10 })).toBeNull();
    expect(web.fontFileProblem({ name: "Big.otf", size: 21 * 1024 * 1024 })).toBe("Big.otf is larger than 20 MB.");
    expect(web.logoFileProblem({ name: "font.otf", size: 10 })).toBe("font.otf is not a logo file. Upload .svg, .png, .jpg or .webp.");
  });
  it("guesses the family from a font file name", () => {
    expect(web.familyFromFileName("Gilroy-SemiBold.otf")).toBe("Gilroy");
    expect(web.familyFromFileName("GoudyStd-Heavyface.otf")).toBe("Goudy");
  });
  it("parses a brand-kit.json and refuses anything else", () => {
    const parsed = web.parseKitJson(JSON.stringify(KIT));
    expect(parsed.display).toBe("Goudy");
    expect(parsed.body).toBe("Gilroy");
    expect(parsed.colors.map((c) => c.hex)).toEqual(["#003057", "#f8f5f2"]);
    expect(() => web.parseKitJson("{not json")).toThrow("not valid JSON");
    expect(() => web.parseKitJson('{"name":"x"}')).toThrow("no colors or typography");
  });
});
