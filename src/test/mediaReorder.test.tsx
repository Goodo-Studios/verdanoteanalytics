/**
 * Drag to reorder photos and videos (US-038). The database is replaced by a small in-memory one
 * that enforces the same unique position per owner the video tables have
 * (creator_videos_creator_id_sort_order_key, actor_videos_actor_id_sort_order_key), so a save
 * that would collide fails here the way it would on production.
 *
 * Includes the PRD case: a creator with three videos, staff drag the third to first, reload, and
 * it stays first.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string; sort_order: number };
const store = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, writes: 0 }));
const UNIQUE_OWNER: Record<string, string> = { creator_videos: "creator_id", actor_videos: "actor_id" };

vi.mock("@/integrations/supabase/client", () => {
  function from(table: string) {
    let values: Record<string, unknown> | null = null;
    const filters: [string, unknown][] = [];
    const run = () => {
      const rows = (store.tables[table] ??= []);
      const hit = rows.filter((r) => filters.every(([c, v]) => r[c] === v));
      if (values) {
        const owner = UNIQUE_OWNER[table];
        for (const r of hit) {
          const next = { ...r, ...values } as Row;
          if (owner && rows.some((o) => o !== r && o[owner] === next[owner] && o.sort_order === next.sort_order)) {
            return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint "${table}_${owner}_sort_order_key"` } };
          }
          Object.assign(r, values);
          store.writes++;
        }
      }
      return { data: hit.map((r) => ({ id: r.id })), error: null };
    };
    const q = {
      update(v: Record<string, unknown>) { values = v; return q; },
      select() { return q; },
      eq(c: string, v: unknown) { filters.push([c, v]); return q; },
      maybeSingle() {
        return { then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
          const r = run();
          return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error }).then(ok, bad);
        } };
      },
      then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) { return Promise.resolve(run()).then(ok, bad); },
    };
    return q;
  }
  return { supabase: { from, storage: { from: () => ({}) } } };
});

vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/dashboard/api", async (orig) => ({
  ...(await orig<typeof import("@/features/dashboard/api")>()),
  loadBrandsAndTeam: async () => ({ brands: [], users: [] }),
  addCreatorsToBrand: vi.fn(),
}));
vi.mock("@/features/dashboard/creatorShipmentLogApi", () => ({ loadCreatorShipments: async () => [] }));
// The page reads the creator from the same in-memory tables, ordered by position (as the real read does).
vi.mock("@/features/dashboard/rosterApi", () => ({
  loadCreatorDetail: async (id: string) => ({
    creator: { id, name: "Avery Stone", email: null, website: null, portfolio_url: null, gender: null, scale: null, categories: [], age_range: [], location: null,
      shipping_address: null, contact_notes: null, trialed: false, do_not_use_again: false, alcohol_ok: false, cbd_ok: false, thc_ok: false,
      family_inclusive_ok: false, categories_needs_review: false, source: "manual", headshot_path: null, import_notes: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
    brands: [],
    videos: [...(store.tables.creator_videos ?? [])].filter((v) => v.creator_id === id).sort((a, b) => a.sort_order - b.sort_order),
    photos: [], locations: [], links: new Map(),
  }),
  saveCreator: vi.fn(),
}));

import CreatorDetailPage from "@/features/dashboard/CreatorDetailPage";
import { reorderChanges, saveMediaOrder } from "@/features/dashboard/media/mediaApi";
import { MediaSection } from "@/features/dashboard/media/MediaSection";
import { MEDIA_KINDS, moveId } from "@/features/dashboard/media/mediaModel";

const video = (id: string, creator: string, sort: number, title: string): Row =>
  ({ id, creator_id: creator, storage_path: `${creator}/video-${id}.mp4`, thumbnail_path: null, title, format: null, sort_order: sort });
const positions = (table: string) => Object.fromEntries((store.tables[table] ?? []).map((r) => [r.id, r.sort_order]));
const asItems = (table: string) => (store.tables[table] ?? []).map((r) => ({ id: r.id, sort_order: r.sort_order }));

beforeEach(() => {
  store.writes = 0;
  store.tables = {
    creator_videos: [video("v1", "c1", 0, "First take"), video("v2", "c1", 1, "Second take"), video("v3", "c1", 2, "Third take"), video("x1", "c2", 0, "Other creator")],
    actor_photos: [
      { id: "p1", actor_id: "a1", storage_path: "a1/p1.jpg", caption: null, sort_order: 0 },
      { id: "p2", actor_id: "a1", storage_path: "a1/p2.jpg", caption: null, sort_order: 0 },
      { id: "p3", actor_id: "a1", storage_path: "a1/p3.jpg", caption: null, sort_order: 0 },
    ],
  };
});

describe("saving a new order", () => {
  it("moves the third video to first without breaking the unique position, and leaves other creators alone", async () => {
    const mine = asItems("creator_videos").filter((v) => v.id !== "x1");
    await saveMediaOrder(MEDIA_KINDS["creator-video"], "c1", mine, ["v3", "v1", "v2"]);
    expect(positions("creator_videos")).toEqual({ v3: 0, v1: 1, v2: 2, x1: 0 });
  });

  it("writes nothing when the order did not change", async () => {
    await saveMediaOrder(MEDIA_KINDS["creator-video"], "c1", asItems("creator_videos").filter((v) => v.id !== "x1"), ["v1", "v2", "v3"]);
    expect(store.writes).toBe(0);
  });

  it("gives photos that shared one position their own positions", async () => {
    await saveMediaOrder(MEDIA_KINDS["actor-photo"], "a1", asItems("actor_photos"), ["p2", "p3", "p1"]);
    expect(positions("actor_photos")).toEqual({ p2: 0, p3: 1, p1: 2 });
  });

  it("works from positions left negative by an earlier save that stopped half way", async () => {
    store.tables.creator_videos = [video("v1", "c1", -1, "A"), video("v2", "c1", 1, "B"), video("v3", "c1", -2, "C")];
    await saveMediaOrder(MEDIA_KINDS["creator-video"], "c1", asItems("creator_videos"), ["v1", "v2", "v3"]);
    expect(positions("creator_videos")).toEqual({ v1: 0, v2: 1, v3: 2 });
  });

  it("refuses an order that does not match the list (a file was added or removed meanwhile)", () => {
    const items = [{ id: "v1", sort_order: 0 }, { id: "v2", sort_order: 1 }];
    expect(() => reorderChanges(items, ["v2"])).toThrow(/Reload the page/);
    expect(() => reorderChanges(items, ["v2", "v2"])).toThrow(/Reload the page/);
    expect(() => reorderChanges(items, ["v2", "zz"])).toThrow(/Reload the page/);
    expect(reorderChanges(items, ["v2", "v1"])).toEqual([{ id: "v2", sort_order: 0 }, { id: "v1", sort_order: 1 }]);
  });

  it("says so when a row could not be moved (gone, or not this owner's)", async () => {
    await expect(saveMediaOrder(MEDIA_KINDS["creator-video"], "c1", [{ id: "x1", sort_order: 0 }, { id: "v1", sort_order: 1 }], ["v1", "x1"]))
      .rejects.toThrow(/could not be moved/);
  });

  it("moves an id to a new place", () => {
    expect(moveId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveId(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveId(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
  });
});

describe("drag to reorder on the page", () => {
  const renderPage = () => render(
    <MemoryRouter initialEntries={["/creators/c1"]}>
      <Routes><Route path="/creators/:id" element={<CreatorDetailPage />} /></Routes>
    </MemoryRouter>,
  );
  const tileLabels = () => within(screen.getByRole("region", { name: "Videos" })).getAllByTestId("media-tile").map((t) => t.getAttribute("data-id"));

  it("PRD: given a creator with three videos, when staff drag the third to first and reload, then it stays first", async () => {
    const first = renderPage();
    await screen.findByRole("region", { name: "Videos" });
    expect(tileLabels()).toEqual(["v1", "v2", "v3"]);
    const tiles = within(screen.getByRole("region", { name: "Videos" })).getAllByTestId("media-tile");
    fireEvent.dragStart(tiles[2]);
    fireEvent.dragOver(tiles[0]);
    fireEvent.drop(tiles[0]);
    expect(await screen.findByText("Order saved.")).toBeTruthy();
    await waitFor(() => expect(tileLabels()).toEqual(["v3", "v1", "v2"]));
    first.unmount();

    renderPage();
    await screen.findByRole("region", { name: "Videos" });
    expect(tileLabels()).toEqual(["v3", "v1", "v2"]);
    expect(positions("creator_videos")).toMatchObject({ v3: 0, v1: 1, v2: 2 });
  });

  it("moves a video with the Earlier and Later buttons too", async () => {
    renderPage();
    await screen.findByRole("region", { name: "Videos" });
    expect(screen.getByRole("button", { name: "Move First take earlier" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move First take later" }));
    await waitFor(() => expect(tileLabels()).toEqual(["v2", "v1", "v3"]));
    expect(positions("creator_videos")).toMatchObject({ v2: 0, v1: 1, v3: 2 });
  });
});

describe("MediaSection reorder states", () => {
  const items = [
    { id: "a", storage_path: "x/a.jpg", label: "Alpha", sort_order: 0 },
    { id: "b", storage_path: "x/b.jpg", label: "Beta", sort_order: 1 },
  ];

  it("offers no reordering unless the page asks for it, or for a single file", () => {
    const { rerender } = render(<MediaSection cfg={MEDIA_KINDS["actor-photo"]} ownerId="a1" title="Photos" items={items} links={new Map()} onChanged={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Move Alpha/ })).toBeNull();
    expect(screen.getAllByTestId("media-tile")[0].getAttribute("draggable")).toBe("false");
    rerender(<MediaSection cfg={MEDIA_KINDS["actor-photo"]} ownerId="a1" title="Photos" items={items.slice(0, 1)} links={new Map()} onChanged={vi.fn()} reorderable />);
    expect(screen.queryByRole("button", { name: /Move Alpha/ })).toBeNull();
  });

  it("shows why a save failed and puts the old order back", async () => {
    store.tables.actor_photos = [];
    const onChanged = vi.fn();
    render(<MediaSection cfg={MEDIA_KINDS["actor-photo"]} ownerId="a1" title="Photos" items={items} links={new Map()} onChanged={onChanged} reorderable />);
    fireEvent.click(screen.getByRole("button", { name: "Move Beta earlier" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be moved/);
    expect(screen.getAllByTestId("media-tile").map((t) => t.getAttribute("data-id"))).toEqual(["a", "b"]);
    expect(onChanged).not.toHaveBeenCalled();
  });
});
