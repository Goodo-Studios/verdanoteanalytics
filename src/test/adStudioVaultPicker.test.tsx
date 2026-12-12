/**
 * Ad Studio US-012: use a Vault ad as a reference.
 *
 * - "Add from Vault" opens a picker listing the caller's Vault items newest first, with thumbnails
 *   from one batch of signed URLs; typing filters (the Vault's plain-text search); Load more pages
 * - a video uses its thumbnail frame; an item with no usable picture is disabled with the reason
 * - one click adds an item once, as a stored reference (source vault, the item id), and Generate
 *   then sends { storedRef } for it, never its base64
 * - picks from the library strip and the search box are stored references too; uploads stay inline
 * - listVaultPickerItems: the caller's own items, newest first, paged, filtered with the Vault's
 *   ilike helper
 * The server side is covered by supabase/functions/ad-studio-generate/stored-refs.test.ts.
 */
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultPickerItem } from "@/lib/adStudioReferences";
import type { ReferenceImage } from "@/features/ad-studio/engine/types";
import { buildGenerateParts } from "@/features/ad-studio/engine/decompose";

const h = vi.hoisted(() => ({
  listVault: vi.fn(),
  signedVault: vi.fn(),
  vaultData: vi.fn(),
  listLib: vi.fn(),
  signedLib: vi.fn(),
  libData: vi.fn(),
  search: vi.fn(),
  generate: vi.fn(),
}));

vi.mock("@/lib/adStudioReferences", async (orig) => {
  const actual = await orig<typeof import("@/lib/adStudioReferences")>();
  return {
    ...actual,
    listVaultPickerItems: h.listVault,
    signedVaultUrls: h.signedVault,
    vaultImageDataUrl: h.vaultData,
    listReferences: h.listLib,
    signedReferenceUrls: h.signedLib,
    referenceDataUrl: h.libData,
    searchReferences: h.search,
  };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/ad-studio/useBrandKit", () => ({
  useBrandKitAccounts: () => ({ accounts: [{ account_id: "act_staging_bearaby", name: "Bearaby" }], error: null }),
  useBrandKit: () => ({ brand: null, loading: false, error: null, failedFonts: [] }),
}));
vi.mock("@/features/ad-studio/AdCanvas", () => ({ AdCanvas: () => <div data-testid="ad-canvas" /> }));
vi.mock("@/features/ad-studio/engine/decompose", async (orig) => {
  const actual = await orig<typeof import("@/features/ad-studio/engine/decompose")>();
  return { ...actual, generateAd: h.generate };
});

const ACCOUNT = "act_staging_bearaby";

const item = (over: Partial<VaultPickerItem>): VaultPickerItem => ({
  id: "v-static",
  title: "Cozy bed static",
  brand_name: "Bearaby",
  platform: "upload",
  thumbnail_path: null,
  thumbnail_url: null,
  file_path: "uploads/u1/1700000000000.jpg",
  status: "ready",
  created_at: "2026-12-11T10:00:00Z",
  ...over,
});

const STATIC = item({});
const VIDEO = item({
  id: "v-video",
  title: "Napper video",
  file_path: "uploads/u1/1700000000001.mp4",
  thumbnail_url: "https://proj.supabase.co/storage/v1/object/sign/inspiration-media/thumbnails/u1/1700000000001.jpg?token=t",
});
const NO_THUMB = item({ id: "v-nothumb", title: "Video, no frame", file_path: "uploads/u1/1700000000002.mp4" });
const GIF = item({ id: "v-gif", title: "Animated", file_path: "uploads/u1/1700000000003.gif" });
const LINK_ONLY = item({ id: "v-link", title: "Link only", file_path: null, status: "error" });

beforeEach(() => {
  vi.clearAllMocks();
  h.listVault.mockImplementation(async ({ query = "", offset = 0 }: { query?: string; offset?: number }) => {
    if (query.trim().toLowerCase() === "napper") return { items: [VIDEO], nextOffset: null };
    if (offset === 0) return { items: [STATIC, VIDEO, NO_THUMB, GIF], nextOffset: 4 };
    return { items: [LINK_ONLY], nextOffset: null };
  });
  h.signedVault.mockImplementation(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed.test/inspiration-media/${p}`])));
  h.vaultData.mockResolvedValue({ dataUrl: "data:image/jpeg;base64,/9j/", mimeType: "image/jpeg" });
  h.listLib.mockResolvedValue([
    { id: "r1", account_id: ACCOUNT, storage_path: `${ACCOUNT}/references/r1.png`, label: "Cloud blanket", kind: "product", tags: [], description: null, source_url: null, created_at: "2026-12-10T10:00:00Z" },
  ]);
  h.signedLib.mockImplementation(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed.test/brand-assets/${p}`])));
  h.libData.mockResolvedValue({ dataUrl: "data:image/png;base64,iVBORw0KGgo=", mimeType: "image/png" });
  h.search.mockResolvedValue({
    references: [{ id: "r1", label: "Cloud blanket", kind: "product", tags: [], description: null, storage_path: `${ACCOUNT}/references/r1.png`, similarity: 0.7 }],
    vault: [{ id: "v9", title: "Vault match", brand: null, thumbnail_path: "thumbnails/u1/9.jpg", file_path: null, similarity: 0.5 }],
  });
  h.generate.mockResolvedValue({ bgDataUrl: null, layers: [], nativeSvgDefs: "", selectedId: null, summary: "done" });
});

async function openPicker() {
  const { default: AdStudioPage } = await import("@/features/ad-studio/AdStudioPage");
  render(<AdStudioPage />);
  fireEvent.click(screen.getByTestId("ad-studio-add-from-vault"));
  const dialog = await screen.findByTestId("vault-picker");
  await waitFor(() => expect(within(dialog).getAllByTestId("vault-picker-item")).toHaveLength(4));
  return dialog;
}

describe("Add from Vault picker", () => {
  it("lists the caller's items newest first with signed thumbnails; a video uses its thumbnail frame", async () => {
    const dialog = await openPicker();
    expect(h.listVault).toHaveBeenCalledWith({ query: "", offset: 0 });
    const cards = within(dialog).getAllByTestId("vault-picker-item");
    expect(cards.map((c) => c.dataset.id)).toEqual(["v-static", "v-video", "v-nothumb", "v-gif"]);
    // One batch of signed URLs for the page: the static's file and the video's thumbnail frame.
    expect(h.signedVault).toHaveBeenCalledTimes(1);
    expect(h.signedVault).toHaveBeenCalledWith(["uploads/u1/1700000000000.jpg", "thumbnails/u1/1700000000001.jpg"]);
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Add Napper video" }).querySelector("img")).toHaveAttribute(
        "src",
        "https://signed.test/inspiration-media/thumbnails/u1/1700000000001.jpg",
      ),
    );
    expect(within(dialog).getByRole("button", { name: "Add Cozy bed static" }).querySelector("img")).toHaveAttribute(
      "src",
      "https://signed.test/inspiration-media/uploads/u1/1700000000000.jpg",
    );
  });

  it("items with no usable picture are disabled with a short reason", async () => {
    const dialog = await openPicker();
    const noThumb = within(dialog).getByRole("button", { name: "Video, no frame: This video has no thumbnail yet" });
    expect(noThumb).toBeDisabled();
    expect(within(noThumb).getByTestId("vault-picker-reason")).toHaveTextContent("This video has no thumbnail yet");
    expect(within(dialog).getByRole("button", { name: "Animated: Only png, jpeg or webp images can be used" })).toBeDisabled();
    fireEvent.click(noThumb);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(h.vaultData).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(within(dialog).getAllByTestId("vault-picker-item")).toHaveLength(5));
    expect(h.listVault).toHaveBeenLastCalledWith({ query: "", offset: 4 });
    expect(within(dialog).getByRole("button", { name: "Link only: No saved image" })).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("typing filters the list", async () => {
    const dialog = await openPicker();
    fireEvent.change(within(dialog).getByLabelText("Filter the Vault"), { target: { value: "napper" } });
    await waitFor(() => expect(within(dialog).getAllByTestId("vault-picker-item")).toHaveLength(1));
    expect(h.listVault).toHaveBeenLastCalledWith({ query: "napper", offset: 0 });
    expect(within(dialog).getByRole("button", { name: "Add Napper video" })).toBeEnabled();

    h.listVault.mockResolvedValueOnce({ items: [], nextOffset: null });
    fireEvent.change(within(dialog).getByLabelText("Filter the Vault"), { target: { value: "spaceship" } });
    expect(await within(dialog).findByTestId("vault-picker-empty")).toHaveTextContent("No Vault items match.");
  });

  it("a click adds the item once as a stored reference, and Generate sends its id, not its bytes", async () => {
    const dialog = await openPicker();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add Napper video" }));
    await waitFor(() => expect(screen.getAllByTestId("ad-studio-ref")).toHaveLength(1));
    expect(h.vaultData).toHaveBeenCalledWith(VIDEO);
    const ref = screen.getAllByTestId("ad-studio-ref")[0];
    expect(ref).toHaveAttribute("data-id", "vault-v-video");
    // The page behind the open dialog is hidden from the accessibility tree, so look up the img directly.
    expect(ref.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,/9j/");
    expect(ref.querySelector("img")).toHaveAttribute("alt", "Napper video");

    const again = within(dialog).getByRole("button", { name: "Napper video (added)" });
    expect(again).toBeDisabled();
    fireEvent.click(again);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.getAllByTestId("ad-studio-ref")).toHaveLength(1);
    expect(h.vaultData).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("vault-picker")).toBeNull());
    fireEvent.click(screen.getByTestId("ad-studio-generate"));
    await waitFor(() => expect(h.generate).toHaveBeenCalledTimes(1));
    const refs = h.generate.mock.calls[0][0].refs as ReferenceImage[];
    expect(refs).toHaveLength(1);
    expect(refs[0].stored).toEqual({ source: "vault", id: "v-video" });
    const parts = buildGenerateParts("1:1", "brief", refs);
    expect(parts.slice(0, 2)).toEqual([{ text: "Reference image: Napper video" }, { storedRef: { source: "vault", id: "v-video" } }]);
    expect(JSON.stringify(parts)).not.toContain("base64");
    expect(parts.some((p) => "inlineData" in p)).toBe(false);
  });
});

describe("library and search picks are stored references; uploads stay inline", () => {
  it("the library strip adds a stored library reference", async () => {
    const { default: AdStudioPage } = await import("@/features/ad-studio/AdStudioPage");
    render(<AdStudioPage />);
    fireEvent.change(screen.getByTestId("ad-studio-client"), { target: { value: ACCOUNT } });
    fireEvent.click(await screen.findByRole("button", { name: "Add Cloud blanket" }));
    await waitFor(() => expect(screen.getAllByTestId("ad-studio-ref")).toHaveLength(1));
    fireEvent.click(screen.getByTestId("ad-studio-generate"));
    await waitFor(() => expect(h.generate).toHaveBeenCalledTimes(1));
    const refs = h.generate.mock.calls[0][0].refs as ReferenceImage[];
    expect(refs[0]).toMatchObject({ id: "library-r1", stored: { source: "library", id: "r1" } });
    expect(buildGenerateParts("1:1", "b", refs).slice(0, 2)).toEqual([
      { text: "Reference image: Cloud blanket" },
      { storedRef: { source: "library", id: "r1" } },
    ]);
  });

  it("search results add stored library and Vault references", async () => {
    const { ReferenceSearch } = await import("@/features/ad-studio/ReferenceSearch");
    const added: ReferenceImage[] = [];
    function Harness() {
      const [refs, setRefs] = useState<ReferenceImage[]>([]);
      return <ReferenceSearch accountId={ACCOUNT} refs={refs} max={6} onAdd={(r) => (added.push(r), setRefs((x) => [...x, r]))} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByLabelText("Also search the Vault"));
    const input = screen.getByLabelText("Find references");
    fireEvent.change(input, { target: { value: "blanket" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.click(await screen.findByRole("button", { name: "Add Cloud blanket from Library" }));
    await waitFor(() => expect(added).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Add Vault match from Vault" }));
    await waitFor(() => expect(added).toHaveLength(2));
    expect(added.map((r) => r.stored)).toEqual([
      { source: "library", id: "r1" },
      { source: "vault", id: "v9" },
    ]);
  });

  it("an uploaded file is still sent inline", () => {
    const parts = buildGenerateParts("1:1", "b", [{ id: "u", name: "shoe.png", dataUrl: "data:image/png;base64,UA==", mimeType: "image/png" }]);
    expect(parts.slice(0, 2)).toEqual([{ text: "Reference image: shoe.png" }, { inlineData: { mimeType: "image/png", data: "UA==" } }]);
  });
});
