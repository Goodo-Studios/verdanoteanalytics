import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

const stubs = vi.hoisted(() => ({
  source: vi.fn(), search: vi.fn(), call: vi.fn(),
  client: { account_id: "act_bearaby", name: "Bearaby" },
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: stubs.source }) }) }) },
}));
vi.mock("@/lib/brandKits", () => ({ getBrandKit: async () => null }));
vi.mock("@/lib/adStudioReferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/adStudioReferences")>(),
  searchReferences: stubs.search,
  signedVaultUrls: async () => ({ "source.png": "https://assets.test/source.png" }),
  signedReferenceUrls: async () => ({ "blanket.png": "https://assets.test/blanket.png" }),
}));
vi.mock("@/features/ad-studio/geminiClient", () => ({ makeGeminiCall: () => stubs.call }));
vi.mock("@/features/ad-studio/useBrandKit", () => ({
  useBrandKitAccounts: () => ({ accounts: [stubs.client], error: null, loading: false }),
}));

import { AdaptVaultAdControl } from "@/features/ad-studio/AdaptVaultAdControl";
import { adaptationBriefText, loadVaultAdaptation } from "@/features/ad-studio/vaultAdaptation";

it("selects a client at the Vault entry point and provides a reusable Ad Studio URL", () => {
  render(<MemoryRouter><AdaptVaultAdControl itemId="vault-id" prefix="/employee" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Do this for…" }));
  fireEvent.change(screen.getByLabelText("Client"), { target: { value: "act_bearaby" } });
  expect(screen.getByRole("link", { name: "Open in Ad Studio" })).toHaveAttribute("href", "/employee/ad-studio?vault=vault-id&client=act_bearaby");
});

it("uses the ad analysis to load the Vault still and best matching client product, then rewrites the brief", async () => {
  stubs.source.mockResolvedValue({ data: {
    id: "vault-id", title: "Reference layout", thumbnail_path: "source.png", visual_analysis: "Product wrapped on a couch",
    inspiration_frameworks: { hook_text: "Make tonight cozy", value_structure: "Hero then CTA" },
  } });
  stubs.search.mockResolvedValue({ references: [
    { id: "logo", kind: "logo" },
    { id: "product-id", kind: "product", label: "Cotton blanket", storage_path: "blanket.png" },
  ] });
  const brief = { hook: "Settle in with Bearaby", key_message: "Meet the cotton blanket", cta: "Explore Bearaby", format_specs: "Center the blanket" };
  stubs.call.mockResolvedValue({ candidates: [{ content: { parts: [{ text: JSON.stringify(brief) }] } }] });

  const draft = await loadVaultAdaptation("vault-id", stubs.client);
  expect(stubs.search).toHaveBeenCalledWith(expect.objectContaining({ accountId: "act_bearaby", query: expect.stringContaining("Product wrapped on a couch"), includeVault: false }));
  expect(draft.refs.map((ref) => ref.stored)).toEqual([{ source: "vault", id: "vault-id" }, { source: "library", id: "product-id" }]);
  expect(stubs.call.mock.calls[0][0].request.contents[0].parts[0].text).toContain("Make tonight cozy");
  expect(adaptationBriefText(draft.brief)).toContain("Explore Bearaby");
});
