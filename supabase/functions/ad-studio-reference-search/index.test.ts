// Tests for ad-studio-reference-search (Ad Studio US-011): find reference images by typing a
// sentence, staff only.
//
// No database and no network: the caller, the embedding fetch and both RPCs are stubbed.
// Covered:
//   * the gate: the resolver's 401 passes through; a client, a login with no role and the service
//     role get 403 with nothing embedded or read
//   * input checks: method, JSON, account_id, an empty, blank or too long query, limit clamping
//   * success: the query is embedded once with the shared model and size, the key only in the
//     header; the references RPC gets the caller's own Authorization header, the account, the
//     vector and the limit; results come back in the documented shape
//   * include_vault: off by default (the Vault is not read); on, the same vector goes to the Vault
//     match with the caller's header and items without a picture are left out
//   * failure: no key is a 503, an embedding error or a bad vector is a 502 with nothing read, an
//     RPC error is a 500; the key never appears in a response
//   * the shared embedding model and size match what vault-embed and vault-search ask for
//
//   deno test -A supabase/functions/ad-studio-reference-search/index.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { Caller } from "../_shared/internal-auth.ts";
import { EMBED_DIMENSIONS, EMBED_MODEL, OPENROUTER_EMBEDDINGS_URL, referenceEmbeddingText } from "../_shared/embeddings.ts";

Deno.env.set("AD_STUDIO_REFERENCE_SEARCH_NO_SERVE", "1");
const { handler, MAX_QUERY_CHARS } = await import("./index.ts");
type ReferenceMatch = import("./index.ts").ReferenceMatch;
type VaultMatch = import("./index.ts").VaultMatch;

const STAFF: Caller = { kind: "user", isStaff: true, userId: "u-staff", roles: ["employee"] };
const BUILDER: Caller = { kind: "user", isStaff: true, userId: "u-builder", roles: ["builder"] };
const CLIENT: Caller = { kind: "user", isStaff: false, userId: "u-client", roles: ["client"] };
const NO_ROLE: Caller = { kind: "user", isStaff: false, userId: "u-none", roles: [] };
const SERVICE: Caller = { kind: "service", isStaff: true, userId: null };
const KEY = "test-openrouter-key-not-real-789";
const AUTH = "Bearer user-jwt-for-test";
const ACCOUNT = "act_staging_bearaby";
const VECTOR = Array.from({ length: EMBED_DIMENSIONS }, (_, i) => (i % 7) / 10);

const REF: ReferenceMatch = {
  id: "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  label: "Napper on a bed",
  kind: "lifestyle",
  tags: ["blanket", "sage"],
  description: "A sage knit blanket on a bed.",
  storage_path: `${ACCOUNT}/references/a.png`,
  similarity: 0.71,
};
const VAULT: VaultMatch[] = [
  { id: "v1", title: "Cozy bed ad", brand: "Bearaby", thumbnail_path: "u1/v1/thumb.jpg", file_path: "u1/v1/video.mp4", similarity: 0.52 },
  { id: "v2", title: "Static ad", brand: null, thumbnail_path: null, file_path: "u1/v2/ad.png", similarity: 0.48 },
  { id: "v3", title: "No picture", brand: "X", thumbnail_path: null, file_path: "u1/v3/video.mp4", similarity: 0.4 },
];

const embeddingReply = (vector: unknown = VECTOR) => new Response(JSON.stringify({ data: [{ embedding: vector }] }), { status: 200 });

async function run(
  body: unknown,
  opts: {
    caller?: Caller | Response;
    key?: string;
    reply?: () => Response | Promise<Response>;
    refs?: ReferenceMatch[] | Error;
    vault?: VaultMatch[] | Error;
    raw?: string;
    method?: string;
  } = {},
) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const refCalls: Array<{ authorization: string; accountId: string; vector: string; limit: number }> = [];
  const vaultCalls: Array<{ authorization: string; vector: string; limit: number }> = [];
  const env: Record<string, string> = opts.key === undefined ? { OPENROUTER_API_KEY: KEY } : opts.key ? { OPENROUTER_API_KEY: opts.key } : {};
  const method = opts.method ?? "POST";
  const res = await handler(
    new Request("https://fn.test/ad-studio-reference-search", {
      method,
      headers: { Authorization: AUTH },
      body: method === "POST" ? opts.raw ?? JSON.stringify(body) : undefined,
    }),
    {
      resolveCaller: () => Promise.resolve(opts.caller ?? STAFF),
      env: (n) => env[n],
      fetch: (url, init) => {
        sent.push({ url, init });
        return Promise.resolve(opts.reply ? opts.reply() : embeddingReply());
      },
      matchReferences: (authorization, accountId, vector, limit) => {
        refCalls.push({ authorization, accountId, vector, limit });
        return opts.refs instanceof Error ? Promise.reject(opts.refs) : Promise.resolve(opts.refs ?? [REF]);
      },
      matchVault: (authorization, vector, limit) => {
        vaultCalls.push({ authorization, vector, limit });
        return opts.vault instanceof Error ? Promise.reject(opts.vault) : Promise.resolve(opts.vault ?? VAULT);
      },
    },
  );
  const text = await res.text();
  return { res, text, sent, refCalls, vaultCalls };
}

const GOOD = { account_id: ACCOUNT, query: "Napper in sage on a bed, cozy lifestyle" };

Deno.test("a 401 from the resolver passes through and nothing is embedded or read", async () => {
  const { res, sent, refCalls, vaultCalls } = await run(GOOD, { caller: new Response("no", { status: 401 }) });
  assertEquals(res.status, 401);
  assertEquals(sent.length + refCalls.length + vaultCalls.length, 0);
});

for (const [name, caller] of [["a client", CLIENT], ["a login with no role", NO_ROLE], ["the service role", SERVICE]] as const) {
  Deno.test(`${name} is refused with 403 and nothing is embedded or read`, async () => {
    const { res, sent, refCalls, vaultCalls } = await run({ ...GOOD, include_vault: true }, { caller });
    assertEquals(res.status, 403);
    assertEquals(sent.length + refCalls.length + vaultCalls.length, 0);
  });
}

Deno.test("query and body validation", async () => {
  for (const body of [
    { account_id: ACCOUNT },
    { account_id: ACCOUNT, query: "" },
    { account_id: ACCOUNT, query: "   \n " },
    { account_id: ACCOUNT, query: 42 },
    { account_id: ACCOUNT, query: "x".repeat(MAX_QUERY_CHARS + 1) },
    { query: "blanket" },
    { account_id: "a/b", query: "blanket" },
    { account_id: "x".repeat(101), query: "blanket" },
  ]) {
    const { res, sent, refCalls } = await run(body);
    assertEquals(res.status, 400, JSON.stringify(body).slice(0, 80));
    assertEquals(sent.length + refCalls.length, 0);
  }
  const tooLong = await run({ account_id: ACCOUNT, query: "x".repeat(MAX_QUERY_CHARS + 1) });
  assert(JSON.parse(tooLong.text).error.includes(String(MAX_QUERY_CHARS)));
  assertEquals((await run(null, { raw: "{" })).res.status, 400);
  assertEquals((await run(null, { raw: "null" })).res.status, 400);
  assertEquals((await run(null, { method: "GET" })).res.status, 405);
  // Exactly the maximum is fine.
  assertEquals((await run({ account_id: ACCOUNT, query: "x".repeat(MAX_QUERY_CHARS) })).res.status, 200);
});

Deno.test("staff: the query is embedded once and the references RPC runs as the caller", async () => {
  const { res, text, sent, refCalls, vaultCalls } = await run(GOOD, { caller: BUILDER });
  assertEquals(res.status, 200);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].url, OPENROUTER_EMBEDDINGS_URL);
  const headers = sent[0].init.headers as Record<string, string>;
  assertEquals(headers.Authorization, `Bearer ${KEY}`);
  assertEquals(JSON.parse(String(sent[0].init.body)), { model: EMBED_MODEL, input: GOOD.query, dimensions: EMBED_DIMENSIONS });
  assertEquals(refCalls, [{ authorization: AUTH, accountId: ACCOUNT, vector: `[${VECTOR.join(",")}]`, limit: 12 }]);
  assertEquals(vaultCalls.length, 0, "the Vault is not read unless asked");
  assertEquals(JSON.parse(text), { references: [REF], vault: [] });
  assert(!text.includes(KEY));
});

Deno.test("the limit is clamped to 1..24", async () => {
  assertEquals((await run({ ...GOOD, limit: 5 })).refCalls[0].limit, 5);
  assertEquals((await run({ ...GOOD, limit: 500 })).refCalls[0].limit, 24);
  assertEquals((await run({ ...GOOD, limit: 0 })).refCalls[0].limit, 1);
  assertEquals((await run({ ...GOOD, limit: "lots" })).refCalls[0].limit, 12);
});

Deno.test("include_vault: the same vector goes to the Vault as the caller; items without a picture are dropped", async () => {
  const { res, text, sent, refCalls, vaultCalls } = await run({ ...GOOD, include_vault: true, limit: 6 });
  assertEquals(res.status, 200);
  assertEquals(sent.length, 1, "the query is embedded once for both searches");
  assertEquals(vaultCalls, [{ authorization: AUTH, vector: refCalls[0].vector, limit: 6 }]);
  const out = JSON.parse(text);
  assertEquals(out.references, [REF]);
  assertEquals(out.vault, [VAULT[0], VAULT[1]]);
  assertEquals(Object.keys(out.vault[0]).sort(), ["brand", "file_path", "id", "similarity", "thumbnail_path", "title"]);
  // Only true turns it on.
  assertEquals((await run({ ...GOOD, include_vault: "yes" })).vaultCalls.length, 0);
});

Deno.test("no matches is an empty list, not an error", async () => {
  const { res, text } = await run({ ...GOOD, include_vault: true }, { refs: [], vault: [] });
  assertEquals(res.status, 200);
  assertEquals(JSON.parse(text), { references: [], vault: [] });
});

Deno.test("no OpenRouter key is a 503 with nothing sent or read", async () => {
  const { res, sent, refCalls } = await run(GOOD, { key: "" });
  assertEquals(res.status, 503);
  assertEquals(sent.length + refCalls.length, 0);
});

Deno.test("an embedding failure is a clear 502, nothing is read, and the key never leaks", async () => {
  const http = await run(GOOD, { reply: () => new Response(`bad key ${KEY}`, { status: 401 }) });
  assertEquals(http.res.status, 502);
  assert(JSON.parse(http.text).error.startsWith("Search failed: The embedding service answered 401"));
  assert(!http.text.includes(KEY));
  assertEquals(http.refCalls.length, 0);

  const net = await run(GOOD, { reply: () => Promise.reject(new Error(`reset while sending ${KEY}`)) });
  assertEquals(net.res.status, 502);
  assert(!net.text.includes(KEY));
  assertEquals(net.refCalls.length, 0);

  const short = await run(GOOD, { reply: () => embeddingReply([0.1, 0.2]) });
  assertEquals(short.res.status, 502);
  assert(JSON.parse(short.text).error.includes(`${EMBED_DIMENSIONS} numbers`));
  assertEquals(short.refCalls.length, 0);

  const junk = await run(GOOD, { reply: () => new Response("not json", { status: 200 }) });
  assertEquals(junk.res.status, 502);
  assertEquals(junk.refCalls.length, 0);
});

Deno.test("an RPC error is a 500 with a plain message", async () => {
  const refs = await run(GOOD, { refs: new Error("permission denied for function match_ad_studio_references") });
  assertEquals(refs.res.status, 500);
  assertEquals(JSON.parse(refs.text), { error: "Search failed: the library could not be read." });
  const vault = await run({ ...GOOD, include_vault: true }, { vault: new Error("boom") });
  assertEquals(vault.res.status, 500);
});

Deno.test("reference embedding text is label, kind, description and tags", () => {
  assertEquals(
    referenceEmbeddingText({ label: "Tree Napper", kind: "lifestyle", description: "A sage blanket on a bed.", tags: ["sage", "bed"] }),
    "Tree Napper\nKind: lifestyle\nA sage blanket on a bed.\nTags: sage, bed",
  );
  assertEquals(referenceEmbeddingText({ label: "", kind: "other", description: null, tags: [] }), "Kind: other");
});

Deno.test("the shared embedding model and size match the Vault's", async () => {
  for (const name of ["vault-embed", "vault-search"]) {
    const src = await Deno.readTextFile(new URL(`../${name}/index.ts`, import.meta.url));
    assert(src.includes(`model: "${EMBED_MODEL}"`), `${name} asks for ${EMBED_MODEL}`);
    assert(src.includes(`dimensions: ${EMBED_DIMENSIONS}`), `${name} asks for ${EMBED_DIMENSIONS} dimensions`);
  }
});
