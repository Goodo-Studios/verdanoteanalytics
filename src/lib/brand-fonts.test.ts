import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: vi.fn() } } }));

import { brandFontKey, clearBrandFontCache, loadBrandFont, type BrandFontDeps } from "./brand-fonts";

function fakeDeps(overrides: Partial<BrandFontDeps> = {}) {
  const face = { load: vi.fn().mockResolvedValue(undefined) } as unknown as FontFace;
  const deps: BrandFontDeps = {
    download: vi.fn().mockResolvedValue(new ArrayBuffer(8)),
    createFace: vi.fn().mockReturnValue(face),
    addFace: vi.fn(),
    ...overrides,
  };
  return { deps, face };
}

describe("loadBrandFont", () => {
  beforeEach(() => clearBrandFontCache());

  it("downloads the file and registers a FontFace built from its bytes", async () => {
    const { deps, face } = fakeDeps();
    const loaded = await loadBrandFont("Gilroy", "acct/fonts/Gilroy-Bold.otf", { weight: "700" }, deps);
    expect(deps.download).toHaveBeenCalledWith("acct/fonts/Gilroy-Bold.otf");
    expect(deps.createFace).toHaveBeenCalledWith("Gilroy", expect.any(ArrayBuffer), expect.objectContaining({ weight: "700", style: "normal" }));
    expect(face.load).toHaveBeenCalled();
    expect(deps.addFace).toHaveBeenCalledWith(face);
    expect(loaded.family).toBe("Gilroy");
  });

  it("loads the same face once for repeated calls", async () => {
    const { deps } = fakeDeps();
    await Promise.all([
      loadBrandFont("Gilroy", "acct/fonts/a.otf", { weight: "700" }, deps),
      loadBrandFont("Gilroy", "acct/fonts/a.otf", { weight: "700" }, deps),
    ]);
    expect(deps.download).toHaveBeenCalledTimes(1);
  });

  it("does not register anything when the download is refused, and can retry", async () => {
    const { deps } = fakeDeps({ download: vi.fn().mockRejectedValueOnce(new Error("not allowed")).mockResolvedValue(new ArrayBuffer(4)) });
    await expect(loadBrandFont("Gilroy", "acct/fonts/a.otf", {}, deps)).rejects.toThrow("not allowed");
    expect(deps.addFace).not.toHaveBeenCalled();
    await loadBrandFont("Gilroy", "acct/fonts/a.otf", {}, deps);
    expect(deps.addFace).toHaveBeenCalledTimes(1);
  });

  it("keys weights apart", () => {
    expect(brandFontKey("G", "p", { weight: "700" })).not.toBe(brandFontKey("G", "p", { weight: "400" }));
  });
});
