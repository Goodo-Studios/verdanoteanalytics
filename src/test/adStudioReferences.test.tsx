/**
 * Ad Studio reference library (US-010).
 *
 * - References section (Settings > Brand): thumbnails come from one batch of signed URLs; an
 *   upload of the wrong type or over 10 MB is refused with a message and nothing is uploaded; a
 *   good upload is saved, described and shown; kind edits save; delete removes the item.
 * - Ad Studio: with a client picked, the library strip shows its images; one click adds an image
 *   to the references (named by its label), and a second click adds nothing.
 * - helpers: tags and labels are cleaned, files are checked. The storage and row calls of the lib
 *   are covered in adStudioReferencesLib.test.ts.
 * The row and storage rules are covered by supabase/tests/ad_studio_references_test.sql and the
 * server functions by their Deno tests.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReferenceRow } from "@/lib/adStudioReferences";

const h = vi.hoisted(() => ({
  list: vi.fn(),
  signed: vi.fn(),
  upload: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  describe: vi.fn(),
  importStore: vi.fn(),
  dataUrl: vi.fn(),
  unindexed: vi.fn(),
  embed: vi.fn(),
}));

vi.mock("@/lib/adStudioReferences", async (orig) => {
  const actual = await orig<typeof import("@/lib/adStudioReferences")>();
  return {
    ...actual,
    listReferences: h.list,
    signedReferenceUrls: h.signed,
    uploadReference: h.upload,
    updateReference: h.update,
    deleteReference: h.remove,
    describeReference: h.describe,
    importStoreReferences: h.importStore,
    referenceDataUrl: h.dataUrl,
    listUnindexedReferenceIds: h.unindexed,
    embedReference: h.embed,
  };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/ad-studio/useBrandKit", () => ({
  useBrandKitAccounts: () => ({ accounts: [{ account_id: "act_staging_bearaby", name: "Bearaby" }], error: null }),
  useBrandKit: () => ({ brand: null, loading: false, error: null, failedFonts: [] }),
}));
vi.mock("@/features/ad-studio/AdCanvas", () => ({ AdCanvas: () => <div data-testid="ad-canvas" /> }));
const gen = vi.hoisted(() => ({ generateAd: vi.fn() }));
vi.mock("@/features/ad-studio/engine/decompose", async (orig) => ({
  ...(await orig<typeof import("@/features/ad-studio/engine/decompose")>()),
  generateAd: gen.generateAd,
}));

const ACCOUNT = "act_staging_bearaby";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const row = (over: Partial<ReferenceRow>): ReferenceRow => ({
  id: "r1",
  account_id: ACCOUNT,
  storage_path: `${ACCOUNT}/references/r1.png`,
  label: "Cloud blanket",
  kind: "product",
  tags: ["blanket"],
  description: "A sage knit blanket on a bed.",
  source_url: null,
  created_at: "2026-12-10T10:00:00Z",
  ...over,
});
const ROWS = [row({}), row({ id: "r2", storage_path: `${ACCOUNT}/references/r2.jpg`, label: "Tree Napper", kind: "lifestyle", tags: [], description: null })];
const URLS = Object.fromEntries(ROWS.map((r) => [r.storage_path, `https://example.supabase.co/storage/v1/object/sign/brand-assets/${r.storage_path}?token=t`]));

beforeEach(() => {
  vi.clearAllMocks();
  h.list.mockResolvedValue(ROWS);
  h.unindexed.mockResolvedValue([]);
  h.embed.mockResolvedValue(undefined);
  h.signed.mockImplementation(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, URLS[p] ?? `https://signed.test/${p}`])));
});

describe("References section in Brand settings", () => {
  async function renderSection() {
    const { ReferenceLibrarySettings } = await import("@/features/ad-studio/ReferenceLibrarySettings");
    render(<ReferenceLibrarySettings accountId={ACCOUNT} />);
    await waitFor(() => expect(screen.getAllByTestId("reference-thumb")).toHaveLength(2));
  }

  it("shows thumbnails from one batch of signed URLs, with labels and descriptions", async () => {
    await renderSection();
    expect(h.list).toHaveBeenCalledWith(ACCOUNT);
    expect(h.signed).toHaveBeenCalledTimes(1);
    expect(h.signed).toHaveBeenCalledWith(ROWS.map((r) => r.storage_path));
    const thumbs = screen.getAllByTestId("reference-thumb");
    expect(thumbs[0]).toHaveAttribute("src", URLS[ROWS[0].storage_path]);
    expect(thumbs[0]).toHaveAttribute("alt", "Cloud blanket");
    expect(screen.getByText("A sage knit blanket on a bed.")).toBeInTheDocument();
    expect(screen.getByText("No description yet.")).toBeInTheDocument();
    expect(screen.getByLabelText("Kind of Tree Napper")).toHaveValue("lifestyle");
  });

  it("refuses a file of the wrong type or over 10 MB and uploads nothing", async () => {
    await renderSection();
    const input = screen.getByTestId("reference-input");
    fireEvent.change(input, { target: { files: [new File(["GIF89a"], "anim.gif", { type: "image/gif" })] } });
    expect(await screen.findByTestId("references-problem")).toHaveTextContent("anim.gif is not a png, jpeg or webp image.");
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "huge.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() => expect(screen.getByTestId("references-problem")).toHaveTextContent("huge.png is larger than 10 MB."));
    fireEvent.change(input, { target: { files: [new File(["x"], "notes.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(screen.getByTestId("references-problem")).toHaveTextContent("notes.pdf is not a png"));
    expect(h.upload).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("reference-item")).toHaveLength(2);
  });

  it("uploads a good image, describes it on the server and shows it", async () => {
    const added = row({ id: "r3", storage_path: `${ACCOUNT}/references/r3.webp`, label: "box shot", kind: "other", tags: [], description: null });
    h.upload.mockResolvedValue(added);
    h.describe.mockResolvedValue({ description: "A green box on a table.", tags: ["box", "green"] });
    await renderSection();
    const file = new File([new Uint8Array([1, 2, 3])], "box_shot.webp", { type: "image/webp" });
    fireEvent.change(screen.getByTestId("reference-input"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getAllByTestId("reference-thumb")).toHaveLength(3));
    expect(h.upload).toHaveBeenCalledWith(ACCOUNT, file);
    expect(h.describe).toHaveBeenCalledWith("r3");
    expect(await screen.findByText("A green box on a table.")).toBeInTheDocument();
    expect(screen.getByLabelText("Tags of box shot")).toHaveValue("box, green");
    expect(screen.queryByTestId("references-problem")).toBeNull();
  });

  it("keeps an upload when describing fails", async () => {
    h.upload.mockResolvedValue(row({ id: "r4", storage_path: `${ACCOUNT}/references/r4.png`, label: "mug", description: null, tags: [] }));
    h.describe.mockRejectedValue(new Error("Could not describe the image: Gemini answered 429"));
    await renderSection();
    fireEvent.change(screen.getByTestId("reference-input"), { target: { files: [new File(["x"], "mug.png", { type: "image/png" })] } });
    await waitFor(() => expect(screen.getAllByTestId("reference-item")).toHaveLength(3));
    await waitFor(() => expect(within(screen.getAllByTestId("reference-item")[0]).getByText("No description yet.")).toBeInTheDocument());
  });

  it("saves a kind change and a label edit", async () => {
    h.update.mockImplementation(async (id: string, patch: Partial<ReferenceRow>) => ({ ...ROWS.find((r) => r.id === id)!, ...patch }));
    await renderSection();
    fireEvent.change(screen.getByLabelText("Kind of Cloud blanket"), { target: { value: "packaging" } });
    await waitFor(() => expect(h.update).toHaveBeenCalledWith("r1", { kind: "packaging" }));
    fireEvent.change(screen.getByLabelText("Label of Tree Napper"), { target: { value: "Tree Napper, moss" } });
    fireEvent.change(screen.getByLabelText("Tags of Tree Napper"), { target: { value: "Moss, knit, moss" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith("r2", { label: "Tree Napper, moss", tags: ["moss", "knit"] }));
  });

  it("deletes an image (file and row) and removes it from the list", async () => {
    h.remove.mockResolvedValue(undefined);
    await renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Delete Cloud blanket" }));
    await waitFor(() => expect(screen.getAllByTestId("reference-item")).toHaveLength(1));
    expect(h.remove).toHaveBeenCalledWith(ROWS[0]);
    expect(screen.queryByLabelText("Label of Cloud blanket")).toBeNull();
  });

  it("imports in rounds while the server stops early, then describes the rows with no description", async () => {
    // Round 1 saves 20 of 45 new images, round 2 another 20, round 3 the last 5 (1 fails).
    const rounds = [
      { imported: 20, skipped: 2, failed: 0, stopped_early: true, found: 47, new_ids: [] },
      { imported: 20, skipped: 22, failed: 0, stopped_early: true, found: 47, new_ids: [] },
      { imported: 5, skipped: 42, failed: 1, stopped_early: false, found: 47, new_ids: [] },
    ];
    const gates = rounds.map(() => deferred());
    let call = 0;
    h.importStore.mockImplementation(async () => {
      const i = call++;
      await gates[i].promise;
      return rounds[i];
    });
    const imported = [row({ id: "n1", storage_path: `${ACCOUNT}/references/n1.jpg`, label: "Napper", description: null, tags: [] }), ...ROWS];
    const describeGate = deferred();
    h.describe.mockImplementation(async (id: string) => {
      await describeGate.promise;
      return { description: `Described ${id}.`, tags: ["napper"] };
    });
    await renderSection();
    h.list.mockResolvedValue(imported);
    fireEvent.change(screen.getByLabelText("Store address"), { target: { value: "bearaby.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Import from store" }));

    gates[0].resolve();
    expect(await screen.findByTestId("references-progress")).toHaveTextContent("Imported 20 of 45");
    gates[1].resolve();
    await waitFor(() => expect(screen.getByTestId("references-progress")).toHaveTextContent("Imported 40 of 45"));
    gates[2].resolve();
    // Then the two rows with no description (n1 and r2) are described; r1 already has one.
    await waitFor(() => expect(screen.getByTestId("references-progress")).toHaveTextContent("Describing 0 of 2"));
    describeGate.resolve();
    const note = await screen.findByTestId("references-import-note");
    expect(note).toHaveTextContent("Imported 45 of 45, 2 already saved, 1 failed.");
    expect(note).toHaveTextContent("Described 2 of 2.");
    expect(h.importStore).toHaveBeenCalledTimes(3);
    expect(h.importStore).toHaveBeenCalledWith(ACCOUNT, "bearaby.com");
    expect(h.describe.mock.calls.map((c) => c[0]).sort()).toEqual(["n1", "r2"]);
    expect(screen.getByText("Described n1.")).toBeInTheDocument();
    expect(screen.queryByTestId("references-progress")).toBeNull();
  });

  it("Describe missing describes only rows with no description, two at a time", async () => {
    const many = [row({}), ...["a", "b", "c", "d", "e"].map((id) => row({ id, storage_path: `${ACCOUNT}/references/${id}.png`, label: `img ${id}`, description: null, tags: [] }))];
    h.list.mockResolvedValue(many);
    let active = 0;
    let maxActive = 0;
    h.describe.mockImplementation(async (id: string) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (id === "c") throw new Error("Could not describe the image: Gemini answered 429");
      return { description: `About ${id}.`, tags: [] };
    });
    const { ReferenceLibrarySettings } = await import("@/features/ad-studio/ReferenceLibrarySettings");
    render(<ReferenceLibrarySettings accountId={ACCOUNT} />);
    await waitFor(() => expect(screen.getAllByTestId("reference-item")).toHaveLength(6));
    fireEvent.click(screen.getByRole("button", { name: "Describe missing" }));
    const note = await screen.findByTestId("references-import-note");
    expect(note).toHaveTextContent("Described 4 of 5. 1 could not be described: Could not describe the image: Gemini answered 429");
    expect(h.describe).toHaveBeenCalledTimes(5);
    expect(h.describe).not.toHaveBeenCalledWith("r1");
    expect(maxActive).toBe(2);
    expect(screen.getByText("About a.")).toBeInTheDocument();
    expect(h.importStore).not.toHaveBeenCalled();
  });

  it("Describe missing is off when every image has a description and is indexed", async () => {
    h.list.mockResolvedValue([row({})]);
    const { ReferenceLibrarySettings } = await import("@/features/ad-studio/ReferenceLibrarySettings");
    render(<ReferenceLibrarySettings accountId={ACCOUNT} />);
    await waitFor(() => expect(screen.getAllByTestId("reference-item")).toHaveLength(1));
    expect(h.unindexed).toHaveBeenCalledWith(ACCOUNT);
    expect(screen.getByRole("button", { name: "Describe missing" })).toBeDisabled();
  });

  it("Describe missing indexes described images that are not searchable yet, without describing them again", async () => {
    const described = ["a", "b", "c"].map((id) => row({ id, storage_path: `${ACCOUNT}/references/${id}.png`, label: `img ${id}` }));
    h.list.mockResolvedValue(described);
    // Before: all three need indexing. After the run: c is still left (its call failed).
    h.unindexed.mockResolvedValueOnce(["a", "b", "c"]).mockResolvedValueOnce(["a", "b", "c"]).mockResolvedValue(["c"]);
    h.embed.mockImplementation(async (id: string) => {
      if (id === "c") throw new Error("Could not index the image for search: The embedding service answered 402.");
    });
    const { ReferenceLibrarySettings } = await import("@/features/ad-studio/ReferenceLibrarySettings");
    render(<ReferenceLibrarySettings accountId={ACCOUNT} />);
    await waitFor(() => expect(screen.getAllByTestId("reference-item")).toHaveLength(3));
    const button = screen.getByRole("button", { name: "Describe missing" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const note = await screen.findByTestId("references-import-note");
    expect(note).toHaveTextContent("Every image has a description. Indexed 2 of 3 for search. 1 could not be indexed: Could not index the image for search");
    expect(h.describe).not.toHaveBeenCalled();
    expect(h.embed.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b", "c"]);
    // c is still not indexed, so the button stays on for another try.
    await waitFor(() => expect(screen.getByRole("button", { name: "Describe missing" })).toBeEnabled());
  });

  it("an upload whose search index step failed says so and can be indexed later", async () => {
    const { toast } = await import("sonner");
    h.list.mockResolvedValue([row({})]);
    h.upload.mockResolvedValue(row({ id: "r9", storage_path: `${ACCOUNT}/references/r9.png`, label: "New", description: null, tags: [] }));
    h.describe.mockResolvedValue({
      description: "A box.",
      tags: ["box"],
      embedded: false,
      note: "Saved the description, but it could not be indexed for search: The embedding service answered 500.",
    });
    const { ReferenceLibrarySettings } = await import("@/features/ad-studio/ReferenceLibrarySettings");
    render(<ReferenceLibrarySettings accountId={ACCOUNT} />);
    await waitFor(() => expect(screen.getAllByTestId("reference-item")).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Describe missing" })).toBeDisabled();
    fireEvent.change(screen.getByTestId("reference-input"), { target: { files: [new File([new Uint8Array([1])], "new.png", { type: "image/png" })] } });
    expect(await screen.findByText("A box.")).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith("Saved the description, but it could not be indexed for search: The embedding service answered 500.");
    expect(screen.getByRole("button", { name: "Describe missing" })).toBeEnabled();
  });
});

describe("import rounds", () => {
  it("stops after 10 rounds, and after a round that saved nothing", async () => {
    const { importInRounds, MAX_IMPORT_ROUNDS } = await import("@/features/ad-studio/referenceLoops");
    expect(MAX_IMPORT_ROUNDS).toBe(10);
    h.importStore.mockResolvedValue({ imported: 1, skipped: 0, failed: 0, stopped_early: true, found: 60, new_ids: ["x"] });
    const progress: string[] = [];
    const capped = await importInRounds(ACCOUNT, "bearaby.com", (n, m) => progress.push(`${n}/${m}`));
    expect(h.importStore).toHaveBeenCalledTimes(10);
    expect(capped).toMatchObject({ imported: 10, total: 60, rounds: 10, finished: false });
    expect(capped.newIds).toHaveLength(10);
    expect(progress.at(-1)).toBe("10/60");

    h.importStore.mockReset();
    h.importStore
      .mockResolvedValueOnce({ imported: 3, skipped: 0, failed: 20, stopped_early: true, found: 40, new_ids: [] })
      .mockResolvedValueOnce({ imported: 0, skipped: 3, failed: 20, stopped_early: true, found: 40, new_ids: [] });
    const stuck = await importInRounds(ACCOUNT, "bearaby.com");
    expect(h.importStore).toHaveBeenCalledTimes(2);
    expect(stuck).toMatchObject({ imported: 3, total: 40, failed: 20, finished: false });
  });
});

describe("Ad Studio library strip", () => {
  it("adds a library image to the references once", async () => {
    h.dataUrl.mockResolvedValue({ dataUrl: "data:image/png;base64,iVBORw0KGgo=", mimeType: "image/png" });
    const { default: AdStudioPage } = await import("@/features/ad-studio/AdStudioPage");
    render(<AdStudioPage />);
    expect(screen.queryByTestId("ad-studio-library")).toBeNull();
    fireEvent.change(screen.getByTestId("ad-studio-client"), { target: { value: ACCOUNT } });
    const add = await screen.findByRole("button", { name: "Add Cloud blanket" });
    expect(h.list).toHaveBeenCalledWith(ACCOUNT);
    expect(screen.getAllByTestId("ad-studio-library-item")).toHaveLength(2);

    fireEvent.click(add);
    await waitFor(() => expect(screen.getAllByTestId("ad-studio-ref")).toHaveLength(1));
    const ref = screen.getAllByTestId("ad-studio-ref")[0];
    expect(within(ref).getByRole("img")).toHaveAttribute("alt", "Cloud blanket");
    expect(within(ref).getByRole("img")).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo=");
    expect(h.dataUrl).toHaveBeenCalledWith(ROWS[0]);

    // The same image again: the button is marked added and a click adds nothing.
    const again = screen.getByRole("button", { name: "Cloud blanket (added)" });
    expect(again).toBeDisabled();
    fireEvent.click(again);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByTestId("ad-studio-ref")).toHaveLength(1);
    expect(h.dataUrl).toHaveBeenCalledTimes(1);

    // Removing it makes it addable again.
    fireEvent.click(screen.getByRole("button", { name: "Remove Cloud blanket" }));
    expect(await screen.findByRole("button", { name: "Add Cloud blanket" })).toBeEnabled();
  });
});

describe("Ad Studio client picker during a run", () => {
  it("is locked while a generation runs, so one client's result cannot be exported under another", async () => {
    const gate = deferred();
    gen.generateAd.mockImplementation(async () => {
      await gate.promise;
      throw new Error("stopped for the test");
    });
    const { default: AdStudioPage } = await import("@/features/ad-studio/AdStudioPage");
    render(<AdStudioPage />);
    const picker = screen.getByTestId("ad-studio-client");
    fireEvent.change(picker, { target: { value: ACCOUNT } });
    expect(picker).toBeEnabled();
    fireEvent.click(screen.getByTestId("ad-studio-generate"));
    await waitFor(() => expect(gen.generateAd).toHaveBeenCalledTimes(1));
    expect(picker).toBeDisabled();
    gate.resolve();
    await waitFor(() => expect(picker).toBeEnabled());
  });
});

describe("reference library helpers", () => {
  it("cleans tags and labels and checks files", async () => {
    const { parseTags, labelFromFileName, referenceFileProblem } = await vi.importActual<typeof import("@/lib/adStudioReferences")>("@/lib/adStudioReferences");
    expect(parseTags(" Sage, knit ,, SAGE, bed ")).toEqual(["sage", "knit", "bed"]);
    expect(labelFromFileName("cloud_blanket-sage.JPG")).toBe("cloud blanket sage");
    expect(referenceFileProblem({ name: "a.png", type: "image/png", size: 10 })).toBeNull();
    expect(referenceFileProblem({ name: "a.jpeg", type: "", size: 10 })).toBeNull();
    expect(referenceFileProblem({ name: "a.svg", type: "image/svg+xml", size: 10 })).toBe("a.svg is not a png, jpeg or webp image.");
    expect(referenceFileProblem({ name: "a.webp", type: "image/webp", size: 10 * 1024 * 1024 + 1 })).toBe("a.webp is larger than 10 MB.");
  });
});
