/**
 * Ad Studio reference search box (US-011).
 *
 * - typing searches once, half a second after the last key; short typing does not search on its
 *   own; Enter searches at once
 * - "Also search the Vault" is off by default; turning it on searches again with the Vault
 * - results from both sources show, labeled Library and Vault, with thumbnails from one batch of
 *   signed URLs per bucket; a Vault item with no picture is left out
 * - one click adds a result to the references once (library from brand-assets, Vault from
 *   inspiration-media); a library image already added from the strip counts as added
 * - "No matches" and errors are shown plainly
 * The server side is covered by supabase/functions/ad-studio-reference-search/index.test.ts.
 */
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReferenceSearchResult } from "@/lib/adStudioReferences";
import type { ReferenceImage } from "@/features/ad-studio/engine/types";
import { ReferenceSearch } from "@/features/ad-studio/ReferenceSearch";

const h = vi.hoisted(() => ({
  search: vi.fn(),
  signedLib: vi.fn(),
  signedVault: vi.fn(),
  libData: vi.fn(),
  vaultData: vi.fn(),
}));

vi.mock("@/lib/adStudioReferences", async (orig) => {
  const actual = await orig<typeof import("@/lib/adStudioReferences")>();
  return {
    ...actual,
    searchReferences: h.search,
    signedReferenceUrls: h.signedLib,
    signedVaultUrls: h.signedVault,
    referenceDataUrl: h.libData,
    vaultImageDataUrl: h.vaultData,
  };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ACCOUNT = "act_staging_bearaby";

const RESULT: ReferenceSearchResult = {
  references: [
    {
      id: "r1",
      label: "Tree Napper",
      kind: "lifestyle",
      tags: ["sage", "bed"],
      description: "A sage knit blanket on a bed.",
      storage_path: `${ACCOUNT}/references/r1.jpg`,
      similarity: 0.72,
    },
    {
      id: "r2",
      label: "Cloud blanket",
      kind: "product",
      tags: [],
      description: null,
      storage_path: `${ACCOUNT}/references/r2.png`,
      similarity: 0.6,
    },
  ],
  vault: [
    { id: "v1", title: "Cozy bed ad", brand: "Bearaby", thumbnail_path: "u1/v1/thumb.jpg", file_path: "u1/v1/video.mp4", similarity: 0.5 },
    { id: "v2", title: null, brand: "Other", thumbnail_path: null, file_path: "u1/v2/static.png", similarity: 0.45 },
    { id: "v3", title: "Video only", brand: null, thumbnail_path: null, file_path: "u1/v3/video.mp4", similarity: 0.4 },
  ],
};

function Harness({ initial = [] as ReferenceImage[] }) {
  const [refs, setRefs] = useState<ReferenceImage[]>(initial);
  return (
    <>
      <ReferenceSearch accountId={ACCOUNT} refs={refs} max={6} onAdd={(r) => setRefs((x) => (x.some((y) => y.id === r.id) ? x : [...x, r]))} />
      <ul>
        {refs.map((r) => (
          <li key={r.id} data-testid="ref" data-id={r.id}>
            {r.name}
          </li>
        ))}
      </ul>
    </>
  );
}

async function renderSearch(initial: ReferenceImage[] = []) {
  render(<Harness initial={initial} />);
  return screen.getByLabelText("Find references");
}

beforeEach(() => {
  vi.clearAllMocks();
  // Like the server: Vault items only when asked for.
  h.search.mockImplementation(async (args: { includeVault: boolean }) => (args.includeVault ? RESULT : { ...RESULT, vault: [] }));
  h.signedLib.mockImplementation(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed.test/brand-assets/${p}`])));
  h.signedVault.mockImplementation(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed.test/inspiration-media/${p}`])));
  h.libData.mockResolvedValue({ dataUrl: "data:image/jpeg;base64,/9j/", mimeType: "image/jpeg" });
  h.vaultData.mockResolvedValue({ dataUrl: "data:image/png;base64,iVBORw0KGgo=", mimeType: "image/png" });
});

describe("reference search box", () => {
  it("searches once, half a second after typing stops; short typing does not search on its own", async () => {
    const input = await renderSearch();
    expect(input).toHaveAttribute("placeholder", "Find references, e.g. Napper on a bed, cozy");
    fireEvent.change(input, { target: { value: "na" } });
    fireEvent.change(input, { target: { value: "napper" } });
    fireEvent.change(input, { target: { value: "napper on a bed" } });
    expect(h.search).not.toHaveBeenCalled();
    await waitFor(() => expect(h.search).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(h.search).toHaveBeenCalledWith({ accountId: ACCOUNT, query: "napper on a bed", includeVault: false });
    await act(() => new Promise((r) => setTimeout(r, 700)));
    expect(h.search).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "ab" } });
    await act(() => new Promise((r) => setTimeout(r, 700)));
    expect(h.search).toHaveBeenCalledTimes(1);
  });

  it("Enter searches at once, even a short query", async () => {
    const input = await renderSearch();
    fireEvent.change(input, { target: { value: "ab" } });
    fireEvent.submit(input.closest("form")!);
    expect(h.search).toHaveBeenCalledTimes(1);
    expect(h.search).toHaveBeenCalledWith({ accountId: ACCOUNT, query: "ab", includeVault: false });
    // A blank Enter does nothing.
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);
    expect(h.search).toHaveBeenCalledTimes(1);
  });

  it("the Vault is off by default; turning it on searches again and shows both sources, labeled", async () => {
    const input = await renderSearch();
    const vault = screen.getByLabelText("Also search the Vault");
    expect(vault).not.toBeChecked();
    h.search.mockResolvedValueOnce({ references: RESULT.references, vault: [] });
    fireEvent.change(input, { target: { value: "weighted blanket on a bed" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(screen.getAllByTestId("ad-studio-search-result")).toHaveLength(2));
    expect(screen.getAllByTestId("ad-studio-search-result").every((b) => b.dataset.source === "library")).toBe(true);

    fireEvent.click(vault);
    expect(h.search).toHaveBeenLastCalledWith({ accountId: ACCOUNT, query: "weighted blanket on a bed", includeVault: true });
    await waitFor(() => expect(screen.getAllByTestId("ad-studio-search-result")).toHaveLength(4));
    const results = screen.getAllByTestId("ad-studio-search-result");
    expect(results.map((b) => b.dataset.source)).toEqual(["library", "library", "vault", "vault"]);
    expect(results.map((b) => b.textContent)).toEqual(["Library", "Library", "Vault", "Vault"]);
    expect(screen.getByRole("button", { name: "Add Tree Napper from Library" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Cozy bed ad from Vault" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Other from Vault" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Video only/ })).toBeNull();

    // One batch of signed URLs per bucket: the Vault thumbnail, or the file when it is an image.
    expect(h.signedLib).toHaveBeenLastCalledWith(RESULT.references.map((r) => r.storage_path));
    expect(h.signedVault).toHaveBeenLastCalledWith(["u1/v1/thumb.jpg", "u1/v2/static.png"]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add Cozy bed ad from Vault" }).querySelector("img")).toHaveAttribute(
        "src",
        "https://signed.test/inspiration-media/u1/v1/thumb.jpg",
      ),
    );
    expect(screen.getByRole("button", { name: "Add Tree Napper from Library" }).querySelector("img")).toHaveAttribute(
      "src",
      `https://signed.test/brand-assets/${ACCOUNT}/references/r1.jpg`,
    );
  });

  it("one click adds a library result once; a Vault result is added from the Vault bucket", async () => {
    const input = await renderSearch();
    fireEvent.click(screen.getByLabelText("Also search the Vault"));
    fireEvent.change(input, { target: { value: "napper" } });
    fireEvent.submit(input.closest("form")!);
    const add = await screen.findByRole("button", { name: "Add Tree Napper from Library" });
    fireEvent.click(add);
    await waitFor(() => expect(screen.getAllByTestId("ref")).toHaveLength(1));
    expect(screen.getAllByTestId("ref")[0]).toHaveAttribute("data-id", "library-r1");
    expect(screen.getAllByTestId("ref")[0]).toHaveTextContent("Tree Napper");
    expect(h.libData).toHaveBeenCalledWith(RESULT.references[0]);

    const again = screen.getByRole("button", { name: "Tree Napper from Library (added)" });
    expect(again).toBeDisabled();
    fireEvent.click(again);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(h.libData).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("ref")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Add Cozy bed ad from Vault" }));
    await waitFor(() => expect(screen.getAllByTestId("ref")).toHaveLength(2));
    expect(screen.getAllByTestId("ref")[1]).toHaveAttribute("data-id", "vault-v1");
    expect(h.vaultData).toHaveBeenCalledWith(RESULT.vault[0]);
    expect(screen.getByRole("button", { name: "Cozy bed ad from Vault (added)" })).toBeDisabled();
  });

  it("a library image already added from the strip shows as added", async () => {
    const input = await renderSearch([{ id: "library-r2", name: "Cloud blanket", dataUrl: "data:image/png;base64,x", mimeType: "image/png" }]);
    fireEvent.change(input, { target: { value: "blanket" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByRole("button", { name: "Cloud blanket from Library (added)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add Tree Napper from Library" })).toBeEnabled();
  });

  it("shows No matches when nothing matches", async () => {
    h.search.mockResolvedValue({ references: [], vault: [] });
    const input = await renderSearch();
    fireEvent.change(input, { target: { value: "spaceship" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByTestId("ad-studio-search-empty")).toHaveTextContent("No matches");
    expect(screen.queryByTestId("ad-studio-search-result")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an error plainly and clears it on the next good search", async () => {
    h.search.mockRejectedValueOnce(new Error("Search failed: The embedding service answered 502."));
    const input = await renderSearch();
    fireEvent.change(input, { target: { value: "napper" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Search failed: The embedding service answered 502.");
    expect(screen.queryByTestId("ad-studio-search-empty")).toBeNull();
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(screen.getAllByTestId("ad-studio-search-result")).toHaveLength(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a slow earlier search does not overwrite a newer one", async () => {
    let release!: (r: ReferenceSearchResult) => void;
    h.search
      .mockImplementationOnce(() => new Promise<ReferenceSearchResult>((r) => (release = r)))
      .mockResolvedValueOnce({ references: [RESULT.references[1]], vault: [] });
    const input = await renderSearch();
    fireEvent.change(input, { target: { value: "first" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.change(input, { target: { value: "second" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(screen.getAllByTestId("ad-studio-search-result")).toHaveLength(1));
    await act(async () => release(RESULT));
    expect(screen.getAllByTestId("ad-studio-search-result")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Add Cloud blanket from Library" })).toBeInTheDocument();
  });
});
