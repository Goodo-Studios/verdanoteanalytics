// Tests for the vault actions of push-brief-to-clickup (US-042): send a vault item to ClickUp as a
// new task or as a link comment on an existing task, and record where it went.
//
// Every ClickUp call is a stubbed fetch and the database is an in-memory stand-in.
//
//   deno test -A supabase/functions/push-brief-to-clickup/vault.test.ts

import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildVaultItemComment,
  buildVaultItemDescription,
  HTML_TAG,
  MAX_VAULT_ANALYSIS_CHARS,
  vaultItemLabel,
} from "../_shared/clickup-brief.ts";
import type { Caller } from "../_shared/internal-auth.ts";

Deno.env.set("PUSH_BRIEF_TO_CLICKUP_NO_SERVE", "1");
const { handler, NOT_RECORDED_NOTE } = await import("./index.ts");

const FAKE_TOKEN = "pk_vault_test";
const SPACE = "90146671303";
const LIST = "901420386269";
const OTHER_LIST = "901418527654";
const ITEM_ID = "11111111-2222-4333-8444-555555555555";
const MISSING_ITEM = "99999999-2222-4333-8444-555555555555";

const staff = (roles: string[]): Caller => ({ kind: "user", userId: "u-staff", roles, isStaff: true });
const employee = () => Promise.resolve(staff(["employee"]));

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, opts: { failInsert?: boolean } = {}) {
  const inserts: { table: string; row: Row }[] = [];
  const db = {
    from(table: string) {
      const filters: [string, unknown][] = [];
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        insert: (row: Row) => {
          if (opts.failInsert) return Promise.resolve({ error: { message: "permission denied" } });
          inserts.push({ table, row });
          return Promise.resolve({ error: null });
        },
        then(resolve: (r: { data: Row[]; error: null }) => unknown) {
          const rows = (tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v));
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return builder;
    },
  };
  return { db: () => db as never, inserts };
}

const ITEM = {
  id: ITEM_ID,
  title: "Weighted blanket <b>morning</b> hook",
  source_url: "https://www.tiktok.com/@bear/video/123",
  platform: "tiktok",
  brand_name: "Bearaby",
  creator_handle: "@bear",
  script_analysis: "Opens on a <i>problem</i>: waking at 3am.",
  visual_analysis: "Handheld, warm light.",
};

const TABLES: Record<string, Row[]> = {
  clients: [
    { slug: "smokeshow", name: "Smokeshow", active: true },
    { slug: "bearaby", name: "Bearaby", active: true },
  ],
  client_ad_accounts: [],
  ad_accounts: [],
  source_mappings: [],
  inspiration_items: [ITEM],
};

interface Seen {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

const FOLDERS = {
  folders: [
    { id: "f-smoke", name: "Smokeshow", lists: [{ id: LIST, name: "Smokeshow Project View" }] },
    { id: "f-bear", name: "Bearaby", lists: [{ id: OTHER_LIST, name: "Bearaby Project View" }] },
  ],
};

const task = (id: string, name: string, list = LIST, status = "assigned") => ({
  id,
  name,
  url: `https://app.clickup.com/t/${id}`,
  status: { status },
  list: { id: list },
  description: "Strategist notes",
});

const LIST_TASKS = [
  task("86bc00t09", "November Asset 9"),
  task("86bc00t12", "November Asset 12", LIST, "editing"),
  task("86bcshoot", "Shoot day - November"),
];

const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 });
function routes(extra: Record<string, (s: Seen) => Response> = {}): Record<string, (s: Seen) => Response> {
  return {
    [`GET /space/${SPACE}/folder`]: ok(FOLDERS),
    [`GET /list/${LIST}/task`]: ok({ tasks: LIST_TASKS, last_page: true }),
    [`GET /team`]: ok({ teams: [{ id: "9014" }] }),
    [`GET /team/9014/custom_item`]: ok({ custom_items: [{ id: 1001, name: "Asset" }] }),
    [`POST /list/${LIST}/task`]: (s) =>
      new Response(JSON.stringify({ id: "86bcnew01", name: s.body?.name, url: "https://app.clickup.com/t/86bcnew01" })),
    [`GET /task/86bc00t12`]: ok(task("86bc00t12", "November Asset 12", LIST, "editing")),
    [`GET /task/86bcother`]: ok(task("86bcother", "November Asset 3", OTHER_LIST)),
    [`POST /task/86bc00t12/comment`]: ok({ id: 555 }),
    ...extra,
  };
}

async function run(body: unknown, opts: {
  routes?: Record<string, (s: Seen) => Response>;
  caller?: () => Promise<Caller | Response>;
  failInsert?: boolean;
  extraEnv?: Record<string, string>;
} = {}) {
  const seen: Seen[] = [];
  const table = opts.routes ?? routes();
  const fetch = (url: string, init: RequestInit) => {
    const path = url.replace("https://api.clickup.com/api/v2", "").split("?")[0];
    const s: Seen = { method: String(init.method), path, body: init.body ? JSON.parse(String(init.body)) : null };
    seen.push(s);
    const route = table[`${s.method} ${path}`];
    return Promise.resolve(route ? route(s) : new Response("no route", { status: 599 }));
  };
  const db = fakeDb(TABLES, { failInsert: opts.failInsert });
  const res = await handler(
    new Request("https://fn.test/push-brief-to-clickup", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer x" },
      body: JSON.stringify(body),
    }),
    {
      resolveCaller: opts.caller ?? employee,
      env: (name: string) => opts.extraEnv?.[name] ?? (name === "CLICKUP_API_TOKEN" ? FAKE_TOKEN : undefined),
      fetch,
      db: db.db,
      now: () => new Date("2026-12-11T18:00:00Z"),
    },
  );
  return { res, json: await res.json().catch(() => null), seen, inserts: db.inserts };
}

const writes = (seen: Seen[]) => seen.filter((s) => s.method !== "GET");
const SEND = { action: "vault_send", client_slug: "smokeshow", item_id: ITEM_ID };

// ── pure helpers ────────────────────────────────────────────────────────────

Deno.test("vault description has the title, link and both analyses, with no HTML tags", () => {
  const d = buildVaultItemDescription(ITEM);
  assertStringIncludes(d, "Weighted blanket morning hook");
  assertStringIncludes(d, "https://www.tiktok.com/@bear/video/123");
  assertStringIncludes(d, "**Script analysis**");
  assertStringIncludes(d, "**Visual analysis**");
  assertStringIncludes(d, `https://www.verdanote.com/builder/ad-library/${ITEM_ID}`);
  assert(!HTML_TAG.test(d));
});

Deno.test("vault description cuts a long analysis and skips a non-http link", () => {
  const d = buildVaultItemDescription({ ...ITEM, source_url: "javascript:alert(1)", script_analysis: "x".repeat(10_000) });
  assert(!d.includes("javascript:"));
  assert(d.includes(`${"x".repeat(MAX_VAULT_ANALYSIS_CHARS)}...`));
  assert(!d.includes("x".repeat(MAX_VAULT_ANALYSIS_CHARS + 1)));
});

Deno.test("vault label falls back to brand, then link", () => {
  assertEquals(vaultItemLabel({ id: ITEM_ID, title: " ", brand_name: "Bearaby" }), "Bearaby");
  assertEquals(vaultItemLabel({ id: ITEM_ID, source_url: "https://x.test/a" }), "https://x.test/a");
  assertEquals(vaultItemLabel({ id: ITEM_ID }), "Vault item");
});

Deno.test("vault comment carries the item link and the vault page", () => {
  const c = buildVaultItemComment(ITEM);
  assertStringIncludes(c, "Link: https://www.tiktok.com/@bear/video/123");
  assertStringIncludes(c, `/builder/ad-library/${ITEM_ID}`);
});

// ── gate and input ──────────────────────────────────────────────────────────

Deno.test("vault actions are staff only", async () => {
  const r = await run({ ...SEND, target: "new" }, { caller: () => Promise.resolve(staff(["client"])) });
  assertEquals(r.res.status, 403);
  assertEquals(r.seen.length, 0);
});

Deno.test("vault actions need a client slug, a valid item id and a target", async () => {
  for (
    const body of [
      { action: "vault_tasks" },
      { action: "vault_send", account_id: "act_1", item_id: ITEM_ID, target: "new" },
      { ...SEND, item_id: "not-a-uuid", target: "new" },
      { ...SEND, target: "../../x" },
    ]
  ) {
    const r = await run(body);
    assertEquals(r.res.status, 400, JSON.stringify(body));
    assertEquals(r.seen.length, 0);
  }
});

// ── vault_tasks ─────────────────────────────────────────────────────────────

Deno.test("vault_tasks lists every asset task in the client's list, newest number first", async () => {
  const r = await run({ action: "vault_tasks", client_slug: "smokeshow" });
  assertEquals(r.res.status, 200);
  assertEquals(r.json.tasks.map((t: { id: string }) => t.id), ["86bc00t12", "86bc00t09"]);
  assertEquals(writes(r.seen).length, 0);
});

// ── vault_send: new task ────────────────────────────────────────────────────

Deno.test("vault_send new creates an asset task with the item's link and analysis, and records it", async () => {
  const r = await run({ ...SEND, target: "new" });
  assertEquals(r.res.status, 200);
  const w = writes(r.seen);
  assertEquals(w.length, 1);
  assertEquals(w[0].path, `/list/${LIST}/task`);
  assertEquals(w[0].body?.name, "December Asset 13 - Weighted blanket morning hook");
  assertStringIncludes(String(w[0].body?.markdown_content), "https://www.tiktok.com/@bear/video/123");
  assertStringIncludes(String(w[0].body?.markdown_content), "waking at 3am");
  assertEquals(w[0].body?.custom_item_id, 1001);
  assertEquals(r.json.mode, "task");
  assertEquals(r.json.recorded, true);
  assertEquals(r.json.url, "https://app.clickup.com/t/86bcnew01");
  assertEquals(r.inserts.length, 1);
  assertEquals(r.inserts[0].table, "vault_clickup_sends");
  assertEquals(r.inserts[0].row.item_id, ITEM_ID);
  assertEquals(r.inserts[0].row.client_slug, "smokeshow");
  assertEquals(r.inserts[0].row.task_id, "86bcnew01");
  assertEquals(r.inserts[0].row.mode, "task");
  assertEquals(r.inserts[0].row.sent_by, "u-staff");
});

Deno.test("vault_send new uses a typed title when given", async () => {
  const r = await run({ ...SEND, target: "new", title: "Morning hook ref" });
  assertEquals(writes(r.seen)[0].body?.name, "December Asset 13 - Morning hook ref");
});

Deno.test("an unknown vault item is refused before any ClickUp write", async () => {
  const r = await run({ ...SEND, item_id: MISSING_ITEM, target: "new" });
  assertEquals(r.res.status, 404);
  assertEquals(writes(r.seen).length, 0);
  assertEquals(r.inserts.length, 0);
});

// ── vault_send: link on an existing task ────────────────────────────────────

Deno.test("vault_send to a task adds a comment and never touches the description", async () => {
  const r = await run({ ...SEND, target: "86bc00t12" });
  assertEquals(r.res.status, 200);
  const w = writes(r.seen);
  assertEquals(w.length, 1);
  assertEquals(w[0].method, "POST");
  assertEquals(w[0].path, "/task/86bc00t12/comment");
  assertStringIncludes(String(w[0].body?.comment_text), "https://www.tiktok.com/@bear/video/123");
  assertEquals(w[0].body?.notify_all, false);
  assertEquals(r.json.mode, "link");
  assertEquals(r.json.task_name, "November Asset 12");
  assertEquals(r.inserts[0].row.mode, "link");
});

Deno.test("vault_send to a task in another client's list is refused", async () => {
  const r = await run({ ...SEND, target: "86bcother" });
  assertEquals(r.res.status, 409);
  assertEquals(writes(r.seen).length, 0);
  assertEquals(r.inserts.length, 0);
});

// ── write guard and recording ───────────────────────────────────────────────

Deno.test("a list the write guard does not allow is refused with the read-only message", async () => {
  const r = await run({ ...SEND, target: "new" }, {
    extraEnv: { CLICKUP_WRITES: "off", CLICKUP_WRITE_ALLOWED_LIST_IDS: OTHER_LIST },
  });
  assertEquals(r.res.status, 403);
  assertEquals(r.json.read_only, true);
  assertStringIncludes(r.json.error, "read-only");
  assertEquals(writes(r.seen).length, 0);
  assertEquals(r.inserts.length, 0);
});

Deno.test("an allowed test list is written to while writes are otherwise off", async () => {
  const r = await run({ ...SEND, target: "new" }, {
    extraEnv: { CLICKUP_WRITES: "off", CLICKUP_WRITE_ALLOWED_LIST_IDS: LIST },
  });
  assertEquals(r.res.status, 200);
  assertEquals(writes(r.seen).length, 1);
});

Deno.test("a failed record still answers with the ClickUp task and a plain note", async () => {
  const r = await run({ ...SEND, target: "new" }, { failInsert: true });
  assertEquals(r.res.status, 200);
  assertEquals(r.json.recorded, false);
  assertStringIncludes(r.json.note, NOT_RECORDED_NOTE);
});
