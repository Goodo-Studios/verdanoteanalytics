// Tests for fetchComments in os-clickup-sync.ts. No test reaches the real ClickUp API: every request
// goes to fakeClickUp.
//
// ClickUp's GET /task/{id}/comment returns the newest 25 comments; older ones come from the same
// call with start (date) and start_id (id) of the oldest comment already received.
//
//   deno test -A supabase/functions/_shared/os-clickup-sync.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fakeClickUp } from "./testing/os-sync-fakes.ts";
import { clickupReader, COMMENT_PAGE_SIZE, fetchComments, MAX_COMMENT_PAGES } from "./os-clickup-sync.ts";

const NOW = "2026-12-12T00:00:00.000Z";
const FAKE_TOKEN = "fake-clickup-token";
const BASE_MS = Date.parse("2026-11-01T00:00:00Z");

/** n comments, newest first, ids c{n-1}..c0, one minute apart. */
function thread(n: number) {
  return Array.from({ length: n }, (_, i) => n - 1 - i).map((k) => ({
    id: `c${k}`,
    comment_text: `comment ${k}`,
    user: { id: 1, username: "sam", email: "Sam@goodo.test" },
    date: String(BASE_MS + k * 60_000),
  }));
}

/** Serves a thread the way ClickUp does: 25 per page, older pages from start/start_id. */
function pagedRoute(all: ReturnType<typeof thread>) {
  return (path: string) => {
    const q = new URL(`https://x${path}`).searchParams;
    const startId = q.get("start_id");
    const from = startId ? all.findIndex((c) => c.id === startId) + 1 : 0;
    return { comments: all.slice(from, from + COMMENT_PAGE_SIZE) };
  };
}

Deno.test("fetchComments pages back past the newest 25 until a short page", async () => {
  const all = thread(60);
  const cu = fakeClickUp({ "/task/t1/comment": pagedRoute(all) });
  const rows = await fetchComments(clickupReader(FAKE_TOKEN,cu.fetch), "t1", "app-t1", NOW);
  assertEquals(rows.length, 60, "every comment is imported, not just the newest 25");
  assertEquals(new Set(rows.map((r) => r.clickup_comment_id)).size, 60);
  assertEquals(cu.calls.length, 3, "25 + 25 + 10");
  // The second page starts at the oldest comment of the first page (c35), by date and id.
  const second = new URL(cu.calls[1].url).searchParams;
  assertEquals([second.get("start"), second.get("start_id")], [String(BASE_MS + 35 * 60_000), "c35"]);
  assertEquals(rows[0].author.email, "sam@goodo.test");
});

Deno.test("fetchComments makes one call when the task has fewer than 25 comments", async () => {
  const cu = fakeClickUp({ "/task/t1/comment": pagedRoute(thread(3)) });
  const rows = await fetchComments(clickupReader(FAKE_TOKEN,cu.fetch), "t1", "app-t1", NOW);
  assertEquals(rows.length, 3);
  assertEquals(cu.calls.length, 1);
});

Deno.test("fetchComments stops at the page cap and when ClickUp repeats the same page", async () => {
  // A ClickUp that ignores start/start_id would loop forever without the repeat check.
  const page = thread(COMMENT_PAGE_SIZE);
  const repeat = fakeClickUp({ "/task/t1/comment": { comments: page } });
  const rows = await fetchComments(clickupReader(FAKE_TOKEN,repeat.fetch), "t1", "app-t1", NOW);
  assertEquals(rows.length, COMMENT_PAGE_SIZE);
  assertEquals(repeat.calls.length, 2);

  // A thread longer than the cap stops at the cap.
  const huge = fakeClickUp({ "/task/t1/comment": pagedRoute(thread(COMMENT_PAGE_SIZE * (MAX_COMMENT_PAGES + 2))) });
  const capped = await fetchComments(clickupReader(FAKE_TOKEN,huge.fetch), "t1", "app-t1", NOW);
  assertEquals(huge.calls.length, MAX_COMMENT_PAGES);
  assert(capped.length === COMMENT_PAGE_SIZE * MAX_COMMENT_PAGES);
});
