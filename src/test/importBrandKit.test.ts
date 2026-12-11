// Pure parts of scripts/import-brand-kit.mjs (Ad Studio US-003). The upload and database steps run
// against staging; these tests pin how a kit is read.
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script without types
import * as imp from "../../scripts/import-brand-kit.mjs";

const bearabyLike = {
  client: "bearaby",
  colors: { primary_text: "#003057", link: "#003057", background: "#F8F5F2", palette_by_frequency: [["#003057", 917]] },
  typography: {
    display_font: "Goudy",
    body_font: "Gilroy, arial",
    scale: {
      h1: { font: "Goudy", weight: "700" },
      h2: { font: "Gilroy, arial", weight: "800", note: "Homepage section headings are Gilroy 800 at 32 to 44px." },
      h3: { font: "Gilroy, arial", weight: "600" },
      body: { font: "Gilroy, arial", weight: "400" },
    },
  },
};

const gilroy = (w: string) => ({ family: "Gilroy", weight: w, style: "normal", storage_path: `a/fonts/G-${w}.otf` });

describe("import-brand-kit helpers", () => {
  it("reads weights from file names", () => {
    expect(imp.weightFromFileName("Gilroy-Light.otf")).toBe("300");
    expect(imp.weightFromFileName("Gilroy-Regular.otf")).toBe("400");
    expect(imp.weightFromFileName("Gilroy-Medium.otf")).toBe("500");
    expect(imp.weightFromFileName("Gilroy-SemiBold.otf")).toBe("600");
    expect(imp.weightFromFileName("Gilroy-Bold.otf")).toBe("700");
    expect(imp.weightFromFileName("Gilroy-ExtraBold.otf")).toBe("800");
    expect(imp.weightFromFileName("inter_n5.woff2")).toBe(null);
  });

  it("matches files to kit families by prefix", () => {
    expect(imp.familyForFile("GoudyStd-Heavyface.otf", ["Gilroy", "Goudy"])).toBe("Goudy");
    expect(imp.familyForFile("Gilroy-Bold.otf", ["Gilroy", "Goudy"])).toBe("Gilroy");
    expect(imp.familyForFile("Other.otf", ["Gilroy", "Goudy"])).toBe(null);
  });

  it("reports Gilroy 800 as missing and does not substitute", () => {
    const fonts = ["300", "400", "500", "600", "700"].map(gilroy).concat([{ family: "Goudy", weight: "100 900", style: "normal", storage_path: "a/fonts/Goudy.otf" }]);
    expect(imp.missingFonts(bearabyLike, fonts)).toEqual([{ family: "Gilroy", weight: "800", note: "No Gilroy 800 file saved; not substituted." }]);
  });

  it("lists a family with no file at all", () => {
    expect(imp.missingFonts({ typography: { scale: { h1: { font: "P22Mackinac", weight: "400" } } } }, [])).toEqual([
      { family: "P22Mackinac", weight: "400", note: "No P22Mackinac file saved." },
    ]);
  });

  it("matches a kit name to the file family that extends it (Mikado -> MikadoLP)", () => {
    expect(imp.aliasFamily("Mikado", ["MikadoLP", "Inter"])).toBe("MikadoLP");
    expect(imp.aliasFamily("Inter", ["MikadoLP", "Inter"])).toBe("Inter");
    expect(imp.aliasFamily("Poppins", ["MikadoLP", "Inter"])).toBe("Poppins");
    const kit = { typography: { scale: { h1: { font: "Mikado", weight: "700" }, h2: { font: "Mikado", weight: "600" } } } };
    const fonts = [
      { family: "MikadoLP", weight: "600", style: "normal", storage_path: "a/fonts/m6.otf" },
      { family: "MikadoLP", weight: "800", style: "normal", storage_path: "a/fonts/m8.otf" },
    ];
    expect(imp.missingFonts(kit, fonts)).toEqual([{ family: "MikadoLP", weight: "700", note: "No MikadoLP 700 file saved; not substituted." }]);
  });

  it("keeps named colors once and skips the frequency palette", () => {
    expect(imp.kitColors(bearabyLike)).toEqual([
      { name: "Primary text", hex: "#003057" },
      { name: "Background", hex: "#f8f5f2" },
    ]);
  });

  it("finds the logo svg by viewBox", () => {
    const html = '<svg viewBox="0 0 24 24"><path/></svg><p>x</p><svg class="logo" viewBox="0 0 138 38"><path d="M0"/></svg>';
    expect(imp.svgFromHtml(html, "0 0 138 38")).toBe('<svg class="logo" viewBox="0 0 138 38"><path d="M0"/></svg>');
  });

  it("normalizes weights and parses args", () => {
    expect(imp.normalizeWeight("bold")).toBe("700");
    expect(imp.normalizeWeight("100 900")).toBe("100 900");
    expect(imp.parseArgs(["--kit", "k.json", "--fonts-dir", "f", "--dry-run"])).toEqual({ kit: "k.json", fontsDir: "f", dryRun: true, production: false });
  });
});
