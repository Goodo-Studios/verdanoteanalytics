/**
 * Ad Studio US-012, the Vault picker's data calls in src/lib/adStudioReferences.ts.
 *
 * - listVaultPickerItems reads the caller's own items, newest first, one page at a time, and a
 *   typed filter uses the Vault library's ilike helper over the item columns
 * - the picture of an item: thumbnail, else an image file, else a video's saved thumbnail frame
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildIlikeOr, VAULT_ITEM_SEARCH_COLUMNS } from "@/features/vault/utils/textSearch";

const h = vi.hoisted(() => {
  const calls: Array<[string, ...unknown[]]> = [];
  const state = { rows: [] as unknown[], session: { user: { id: "u-staff" } } as null | { user: { id: string } } };
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "or", "order", "range"]) {
    q[m] = (...args: unknown[]) => (calls.push([m, ...args]), q);
  }
  q.then = (resolve: (r: unknown) => void) => resolve({ data: state.rows, error: null });
  const supabase = {
    from: (table: string) => (calls.push(["from", table]), q),
    auth: { getSession: async () => ({ data: { session: state.session } }) },
  };
  return { calls, state, supabase };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: h.supabase }));

import { listVaultPickerItems, vaultImagePath, vaultPathFromUrl, vaultPickerPicture, VAULT_PICKER_PAGE_SIZE } from "@/lib/adStudioReferences";

beforeEach(() => {
  h.calls.length = 0;
  h.state.rows = [];
  h.state.session = { user: { id: "u-staff" } };
});

describe("listVaultPickerItems", () => {
  it("reads the caller's own items, newest first, one page", async () => {
    h.state.rows = Array.from({ length: VAULT_PICKER_PAGE_SIZE }, (_, i) => ({ id: `v${i}` }));
    const page = await listVaultPickerItems();
    expect(h.calls).toEqual([
      ["from", "inspiration_items"],
      ["select", "id, title, brand_name, platform, thumbnail_path, thumbnail_url, file_path, status, created_at"],
      ["eq", "user_id", "u-staff"],
      ["order", "created_at", { ascending: false }],
      ["range", 0, VAULT_PICKER_PAGE_SIZE - 1],
    ]);
    expect(page.nextOffset).toBe(VAULT_PICKER_PAGE_SIZE);
  });

  it("filters with the Vault's text search and reports the last page", async () => {
    h.state.rows = [{ id: "v1" }];
    const page = await listVaultPickerItems({ query: " cozy, bed ", offset: 24 });
    expect(h.calls).toContainEqual(["or", buildIlikeOr(" cozy, bed ", VAULT_ITEM_SEARCH_COLUMNS)]);
    expect(h.calls).toContainEqual(["range", 24, 24 + VAULT_PICKER_PAGE_SIZE - 1]);
    expect(page).toEqual({ items: [{ id: "v1" }], nextOffset: null });
  });

  it("a one-letter filter does not filter, and no session is an error", async () => {
    await listVaultPickerItems({ query: "a" });
    expect(h.calls.some((c) => c[0] === "or")).toBe(false);
    h.state.session = null;
    await expect(listVaultPickerItems()).rejects.toThrow("Sign in to see the Vault.");
  });
});

describe("Vault pictures", () => {
  const base = { id: "v", title: null, brand_name: null, platform: null, status: "ready", created_at: "" };
  it("thumbnail, else an image file, else a video's saved thumbnail frame", () => {
    expect(vaultImagePath({ thumbnail_path: "thumbnails/u/1.jpg", file_path: "uploads/u/1.mp4" })).toBe("thumbnails/u/1.jpg");
    expect(vaultImagePath({ thumbnail_path: null, file_path: "uploads/u/1.webp" })).toBe("uploads/u/1.webp");
    expect(
      vaultImagePath({
        thumbnail_path: null,
        file_path: "uploads/u/2.mp4",
        thumbnail_url: "https://p.supabase.co/storage/v1/object/sign/inspiration-media/thumbnails/u/2.jpg?token=x",
      }),
    ).toBe("thumbnails/u/2.jpg");
    expect(vaultPathFromUrl("https://p.supabase.co/storage/v1/object/sign/brand-assets/a/b.png?token=x")).toBeNull();
    expect(vaultPathFromUrl("https://cdn.example.com/a.jpg")).toBeNull();
    expect(vaultPickerPicture({ ...base, thumbnail_path: null, thumbnail_url: null, file_path: "uploads/u/3.mp4" })).toEqual({
      path: null,
      reason: "This video has no thumbnail yet",
    });
  });
});
