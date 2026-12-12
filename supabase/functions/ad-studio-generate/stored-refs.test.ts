// Tests for stored references in ad-studio-generate (Ad Studio US-012).
//
// A part may be { storedRef: { source: "vault" | "library", id } }. The server reads the row (the
// Vault row as the caller, so the row rules decide; the library row must belong to account_id),
// downloads the file with the service role, checks it by its first bytes and a size cap, and sends
// it to Gemini as inlineData. No database, storage or network: rows, files and fetch are stubs.
//
//   deno test -A supabase/functions/ad-studio-generate/stored-refs.test.ts

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { Caller } from "../_shared/internal-auth.ts";
import { TooLargeError } from "../_shared/ad-studio-references.ts";

Deno.env.set("AD_STUDIO_GENERATE_NO_SERVE", "1");
const { handler, IMAGE_MODEL } = await import("./index.ts");
const { MAX_STORED_REFS, MAX_STORED_REF_BYTES, VAULT_BUCKET, LIBRARY_BUCKET, pathFromStorageUrl, vaultPicturePath } = await import(
  "./stored-refs.ts"
);
type GenerationLog = import("./index.ts").GenerationLog;
type VaultRow = import("./stored-refs.ts").VaultRow;
type LibraryRow = import("./stored-refs.ts").LibraryRow;

const STAFF: Caller = { kind: "user", isStaff: true, userId: "u-staff", roles: ["employee"] };
const CLIENT: Caller = { kind: "user", isStaff: false, userId: "u-client", roles: ["client"] };
const KEY = "AIzaTEST-not-a-real-key-123";
const ACCOUNT = "act_staging_bearaby";
const AUTH = "Bearer caller-jwt";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const IMAGE_REPLY = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "AAAA" } }] } }] };

const V_IMAGE = "11111111-1111-4111-8111-111111111111";
const V_VIDEO = "22222222-2222-4222-8222-222222222222";
const V_HIDDEN = "33333333-3333-4333-8333-333333333333";
const V_NOPIC = "44444444-4444-4444-8444-444444444444";
const L_MINE = "55555555-5555-4555-8555-555555555555";
const L_OTHER = "66666666-6666-4666-8666-666666666666";
const MISSING = "77777777-7777-4777-8777-777777777777";

const VAULT: Record<string, VaultRow> = {
  [V_IMAGE]: { id: V_IMAGE, thumbnail_path: null, file_path: "uploads/u-staff/1700000000000.jpg", thumbnail_url: null },
  [V_VIDEO]: {
    id: V_VIDEO,
    thumbnail_path: null,
    file_path: "uploads/u-staff/1700000000001.mp4",
    thumbnail_url: "https://proj.supabase.co/storage/v1/object/sign/inspiration-media/thumbnails/u-staff/1700000000001.jpg?token=t",
  },
  [V_HIDDEN]: { id: V_HIDDEN, thumbnail_path: "thumbnails/u-other/9.jpg", file_path: null, thumbnail_url: null },
  [V_NOPIC]: { id: V_NOPIC, thumbnail_path: null, file_path: "uploads/u-staff/5.mp4", thumbnail_url: null },
};
const LIBRARY: Record<string, LibraryRow> = {
  [L_MINE]: { id: L_MINE, account_id: ACCOUNT, storage_path: `${ACCOUNT}/references/a.png` },
  [L_OTHER]: { id: L_OTHER, account_id: "act_other", storage_path: "act_other/references/b.png" },
};
const FILES: Record<string, Uint8Array> = {
  [`${VAULT_BUCKET}/uploads/u-staff/1700000000000.jpg`]: JPEG,
  [`${VAULT_BUCKET}/thumbnails/u-staff/1700000000001.jpg`]: JPEG,
  [`${VAULT_BUCKET}/thumbnails/u-other/9.jpg`]: JPEG,
  [`${LIBRARY_BUCKET}/${ACCOUNT}/references/a.png`]: PNG,
  [`${LIBRARY_BUCKET}/act_other/references/b.png`]: PNG,
};

interface Opts {
  caller?: Caller | Response;
  /** Vault ids the caller's row rules let it read. */
  visible?: Set<string>;
  files?: Record<string, Uint8Array>;
  accountId?: string | null;
}

const vaultPart = (id: string) => ({ storedRef: { source: "vault", id } });
const libraryPart = (id: string) => ({ storedRef: { source: "library", id } });

async function run(parts: unknown[], opts: Opts = {}) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const logs: GenerationLog[] = [];
  const vaultReads: Array<{ authorization: string; id: string }> = [];
  const downloads: Array<{ bucket: string; path: string; maxBytes: number }> = [];
  const visible = opts.visible ?? new Set([V_IMAGE, V_VIDEO, V_NOPIC]);
  const files = opts.files ?? FILES;
  const body = {
    account_id: opts.accountId === undefined ? ACCOUNT : opts.accountId,
    kind: "generate",
    model: IMAGE_MODEL,
    aspect_ratio: "4:5",
    request: { contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } },
  };
  const res = await handler(
    new Request("https://fn.test/ad-studio-generate", { method: "POST", headers: { Authorization: AUTH }, body: JSON.stringify(body) }),
    {
      resolveCaller: () => Promise.resolve(opts.caller ?? STAFF),
      env: (n) => (n === "GEMINI_API_KEY" ? KEY : undefined),
      accountExists: () => Promise.resolve(true),
      log: (row) => (logs.push(row), Promise.resolve()),
      fetch: (url, init) => {
        sent.push({ url, init });
        return Promise.resolve(new Response(JSON.stringify(IMAGE_REPLY), { status: 200 }));
      },
      loadVaultItem: (authorization, id) => {
        vaultReads.push({ authorization, id });
        return Promise.resolve(visible.has(id) ? VAULT[id] ?? null : null);
      },
      loadLibraryRow: (id) => Promise.resolve(LIBRARY[id] ?? null),
      download: (bucket, path, maxBytes) => {
        downloads.push({ bucket, path, maxBytes });
        const bytes = files[`${bucket}/${path}`];
        if (!bytes) return Promise.resolve(null);
        if (bytes.length > maxBytes) return Promise.reject(new TooLargeError(maxBytes));
        return Promise.resolve(bytes);
      },
    },
  );
  const text = await res.text();
  const sentParts = sent.length
    ? (JSON.parse(String(sent[0].init.body)) as { contents: Array<{ parts: unknown[] }> }).contents[0].parts
    : [];
  return { res, text, sent, logs, vaultReads, downloads, sentParts };
}

Deno.test("a Vault image is read as the caller, downloaded and sent as inlineData", async () => {
  const r = await run([{ text: "Reference image: Cozy bed ad" }, vaultPart(V_IMAGE), { text: "Make an ad" }]);
  assertEquals(r.res.status, 200);
  assertEquals(r.vaultReads, [{ authorization: AUTH, id: V_IMAGE }]);
  assertEquals(r.downloads, [{ bucket: VAULT_BUCKET, path: "uploads/u-staff/1700000000000.jpg", maxBytes: MAX_STORED_REF_BYTES }]);
  assertEquals(r.sent.length, 1);
  assertEquals(r.sentParts, [
    { text: "Reference image: Cozy bed ad" },
    { inlineData: { mimeType: "image/jpeg", data: b64(JPEG) } },
    { text: "Make an ad" },
  ]);
  assertEquals(r.logs.length, 1);
  assertEquals(r.logs[0].success, true);
});

Deno.test("a Vault video uses its saved thumbnail frame", async () => {
  const r = await run([vaultPart(V_VIDEO)]);
  assertEquals(r.res.status, 200);
  assertEquals(r.downloads.map((d) => d.path), ["thumbnails/u-staff/1700000000001.jpg"]);
  assertEquals(r.sentParts, [{ inlineData: { mimeType: "image/jpeg", data: b64(JPEG) } }]);
});

Deno.test("a library image of the request's client is downloaded from brand-assets", async () => {
  const r = await run([libraryPart(L_MINE), { text: "Make an ad" }]);
  assertEquals(r.res.status, 200);
  assertEquals(r.downloads, [{ bucket: LIBRARY_BUCKET, path: `${ACCOUNT}/references/a.png`, maxBytes: MAX_STORED_REF_BYTES }]);
  assertEquals(r.sentParts, [{ inlineData: { mimeType: "image/png", data: b64(PNG) } }, { text: "Make an ad" }]);
  assertEquals(r.vaultReads.length, 0);
});

Deno.test("inline images still work next to stored ones; one image named twice is downloaded once", async () => {
  const inline = { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } };
  const onlyInline = await run([inline, { text: "Make an ad" }]);
  assertEquals(onlyInline.res.status, 200);
  assertEquals(onlyInline.sentParts, [inline, { text: "Make an ad" }]);
  assertEquals(onlyInline.downloads.length + onlyInline.vaultReads.length, 0);

  const r = await run([inline, libraryPart(L_MINE), vaultPart(V_IMAGE), libraryPart(L_MINE)]);
  assertEquals(r.res.status, 200);
  assertEquals(r.downloads.length, 2);
  assertEquals(r.sentParts, [
    inline,
    { inlineData: { mimeType: "image/png", data: b64(PNG) } },
    { inlineData: { mimeType: "image/jpeg", data: b64(JPEG) } },
    { inlineData: { mimeType: "image/png", data: b64(PNG) } },
  ]);
});

Deno.test("an unknown id is 404 and a malformed ref is 400; nothing goes to Gemini", async () => {
  for (const part of [vaultPart(MISSING), libraryPart(MISSING)]) {
    const r = await run([part]);
    assertEquals(r.res.status, 404);
    assertEquals(r.sent.length + r.downloads.length + r.logs.length, 0);
  }
  const bad = [
    { storedRef: { source: "vault", id: "not-a-uuid" } },
    { storedRef: { source: "bucket", id: V_IMAGE } },
    { storedRef: { source: "vault", id: V_IMAGE, path: "uploads/x/y.png" } },
    { storedRef: { source: "vault", id: V_IMAGE }, inlineData: { mimeType: "image/png", data: "AA==" } },
    { storedRef: null },
  ];
  for (const part of bad) {
    const r = await run([part]);
    assertEquals(r.res.status, 400, JSON.stringify(part));
    assertEquals(r.sent.length + r.downloads.length, 0);
  }
});

Deno.test("a Vault row the caller cannot see is refused and its file is never downloaded", async () => {
  const r = await run([vaultPart(V_HIDDEN)], { visible: new Set([V_IMAGE]) });
  assertEquals(r.res.status, 404);
  assertEquals(r.vaultReads, [{ authorization: AUTH, id: V_HIDDEN }]);
  assertEquals(r.downloads.length, 0);
  assertEquals(r.sent.length, 0);
});

Deno.test("a library image of another client is refused, and library refs need a client", async () => {
  const other = await run([libraryPart(L_OTHER)]);
  assertEquals(other.res.status, 403);
  assertEquals(other.downloads.length + other.sent.length, 0);
  const noClient = await run([libraryPart(L_MINE)], { accountId: null });
  assertEquals(noClient.res.status, 400);
  assertEquals(noClient.downloads.length + noClient.sent.length, 0);
});

Deno.test("a Vault item with no picture is 400", async () => {
  const r = await run([vaultPart(V_NOPIC)]);
  assertEquals(r.res.status, 400);
  assertEquals(r.downloads.length + r.sent.length, 0);
});

Deno.test("bytes that are not png, jpeg or webp are refused", async () => {
  const r = await run([libraryPart(L_MINE)], {
    files: { [`${LIBRARY_BUCKET}/${ACCOUNT}/references/a.png`]: new TextEncoder().encode("<svg onload=alert(1)>") },
  });
  assertEquals(r.res.status, 415);
  assertEquals(r.sent.length, 0);
});

Deno.test("a file over the per-image cap is refused", async () => {
  const big = new Uint8Array(MAX_STORED_REF_BYTES + 1);
  big.set(PNG);
  const r = await run([libraryPart(L_MINE)], { files: { [`${LIBRARY_BUCKET}/${ACCOUNT}/references/a.png`]: big } });
  assertEquals(r.res.status, 413);
  assertEquals(r.sent.length, 0);
});

Deno.test("a missing file is 404", async () => {
  const r = await run([libraryPart(L_MINE)], { files: {} });
  assertEquals(r.res.status, 404);
  assertEquals(r.sent.length, 0);
});

Deno.test(`at most ${MAX_STORED_REFS} stored refs per call`, async () => {
  const at = await run(Array.from({ length: MAX_STORED_REFS }, () => libraryPart(L_MINE)));
  assertEquals(at.res.status, 200);
  const over = await run(Array.from({ length: MAX_STORED_REFS + 1 }, () => libraryPart(L_MINE)));
  assertEquals(over.res.status, 400);
  assertEquals(over.downloads.length + over.sent.length, 0);
});

Deno.test("a client gets 403 and a signed-out call 401, with nothing read", async () => {
  const client = await run([vaultPart(V_IMAGE)], { caller: CLIENT });
  assertEquals(client.res.status, 403);
  assertEquals(client.vaultReads.length + client.downloads.length + client.sent.length, 0);
  const out = await run([vaultPart(V_IMAGE)], { caller: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }) });
  assertEquals(out.res.status, 401);
  assertEquals(out.vaultReads.length + out.downloads.length + out.sent.length, 0);
});

Deno.test("picture paths: only well-formed Vault paths, from the thumbnail, an image file or a signed thumbnail URL", () => {
  assertEquals(vaultPicturePath({ thumbnail_path: "thumbnails/u/1.jpg", file_path: "uploads/u/1.mp4", thumbnail_url: null }), "thumbnails/u/1.jpg");
  assertEquals(vaultPicturePath({ thumbnail_path: null, file_path: "uploads/u/1.png", thumbnail_url: null }), "uploads/u/1.png");
  assertEquals(vaultPicturePath({ thumbnail_path: null, file_path: "uploads/u/1.gif", thumbnail_url: null }), null);
  assertEquals(vaultPicturePath({ thumbnail_path: "../etc/passwd", file_path: null, thumbnail_url: null }), null);
  assertEquals(vaultPicturePath({ thumbnail_path: null, file_path: "elsewhere/u/1.png", thumbnail_url: null }), null);
  assertEquals(
    pathFromStorageUrl("https://p.supabase.co/storage/v1/object/sign/inspiration-media/thumbnails/u/2.jpg?token=x", VAULT_BUCKET),
    "thumbnails/u/2.jpg",
  );
  assertEquals(pathFromStorageUrl("https://p.supabase.co/storage/v1/object/sign/brand-assets/a/b.png?token=x", VAULT_BUCKET), null);
  assertEquals(pathFromStorageUrl("https://scontent.cdninstagram.com/v/t51/1.jpg", VAULT_BUCKET), null);
  assertEquals(pathFromStorageUrl("not a url", VAULT_BUCKET), null);
});
