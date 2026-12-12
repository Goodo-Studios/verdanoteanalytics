import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() } } }));

import { kitFamilies, registeredFamily, type BrandFont } from "./brandKits";

const font = (family: string, role: BrandFont["role"], weight = "400"): BrandFont => ({
  family, role, weight, style: "normal", storage_path: `act/fonts/${family}-${weight}.otf`,
});

describe("brand kit fonts", () => {
  it("registers a family under the client name", () => {
    expect(registeredFamily("Bearaby", { family: "Gilroy" })).toBe("Bearaby Gilroy");
  });

  it("strips quotes so the name is safe in a CSS font string", () => {
    expect(registeredFamily('Bear"aby', { family: "Gil\\roy" })).toBe("Bearaby Gilroy");
  });

  it("lists display families first, then body, each once", () => {
    const fams = kitFamilies("Bearaby", {
      fonts: [font("Gilroy", "body", "400"), font("Gilroy", "body", "700"), font("Goudy", "display")],
    });
    expect(fams).toEqual(["Bearaby Goudy", "Bearaby Gilroy"]);
  });
});
