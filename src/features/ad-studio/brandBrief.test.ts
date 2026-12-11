import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() } } }));

import type { BrandKit } from "@/lib/brandKits";
import { brandContext, fontMenu, withBrandBrief } from "./brandBrief";
import { DEFAULT_FONT_STACK } from "./engine/types";

const kit: BrandKit = {
  account_id: "act_b",
  colors: [{ name: "Primary text", hex: "#003057" }, { name: "Background", hex: "#f8f5f2" }],
  fonts: [
    { family: "Gilroy", role: "body", weight: "400", style: "normal", storage_path: "act_b/fonts/Gilroy-Regular.otf" },
    { family: "Gilroy", role: "body", weight: "700", style: "normal", storage_path: "act_b/fonts/Gilroy-Bold.otf" },
    { family: "Goudy", role: "display", weight: "100 900", style: "normal", storage_path: "act_b/fonts/GoudyStd-Heavyface.otf" },
  ],
  missing_fonts: [{ family: "Gilroy", weight: "800" }],
  logo_path: null,
  buttons: {},
  source: "extractor",
  source_ref: null,
};

describe("brand context", () => {
  const brand = brandContext("act_b", "Bearaby", kit);

  it("uses the display font for headlines and the body font for the rest", () => {
    expect(brand.headlineFamily).toBe("Bearaby Goudy");
    expect(brand.bodyFamily).toBe("Bearaby Gilroy");
  });

  it("lists the client's families first in the font menu", () => {
    expect(fontMenu(brand).map((f) => f.value)).toEqual(["Bearaby Goudy", "Bearaby Gilroy", DEFAULT_FONT_STACK]);
    expect(fontMenu(null).map((f) => f.value)).toEqual([DEFAULT_FONT_STACK]);
  });

  it("adds the brand colors and real font names to the brief", () => {
    const brief = withBrandBrief("Launch the Napper.", brand);
    expect(brief).toContain("Launch the Napper.");
    expect(brief).toContain("#003057");
    expect(brief).toContain("#f8f5f2");
    expect(brief).toContain("headlines in Goudy");
    expect(brief).toContain("body text in Gilroy");
    expect(withBrandBrief("Plain.", null)).toBe("Plain.");
  });
});
