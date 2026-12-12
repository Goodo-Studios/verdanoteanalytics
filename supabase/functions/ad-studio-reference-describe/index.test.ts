// Tests for ad-studio-reference-describe (Ad Studio US-010): Gemini writes a description and tags
// for a saved reference image, staff only.
//
// No database and no network: the caller, row load, storage download, save and fetch are stubbed.
// Covered:
//   * the gate: the resolver's 401 passes through; a client, a login with no role and the service
//     role get 403 with nothing read or sent
//   * input checks (method, JSON, reference id, unknown reference, a file that is not an image)
//   * success: the image bytes from storage go to the flash model with the key in the header only,
//     the description and lowercase tags are saved, existing staff tags are kept
//   * parsing of model output: fenced JSON, extra text, junk tags, more than 8 tags, no JSON
//   * failure: a Gemini error, a network error or an unusable answer is a clear 502 and nothing
//     is saved; no key is a 503; the key never appears in a response
//
//   deno test -A supabase/functions/ad-studio-reference-describe/index.test.ts

import { assert, assertEquals, assertRejects, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { Caller } from "../_shared/internal-auth.ts";
import {
  base64Length,
  buildDescribeBody,
  cleanTags,
  DESCRIBE_MODEL,
  DescribeError,
  encodeBase64Into,
  GEMINI_BASE,
  parseDescription,
  readCapped,
  toBase64,
  TooLargeError,
} from "../_shared/ad-studio-references.ts";
import { EMBED_DIMENSIONS, EMBED_MODEL, OPENROUTER_EMBEDDINGS_URL } from "../_shared/embeddings.ts";

Deno.env.set("AD_STUDIO_REFERENCE_DESCRIBE_NO_SERVE", "1");
const { handler } = await import("./index.ts");
type ReferenceRow = import("./index.ts").ReferenceRow;

const STAFF: Caller = { kind: "user", isStaff: true, userId: "u-staff", roles: ["employee"] };
const BUILDER: Caller = { kind: "user", isStaff: true, userId: "u-builder", roles: ["builder"] };
const CLIENT: Caller = { kind: "user", isStaff: false, userId: "u-client", roles: ["client"] };
const NO_ROLE: Caller = { kind: "user", isStaff: false, userId: "u-none", roles: [] };
const SERVICE: Caller = { kind: "service", isStaff: true, userId: null };
const KEY = "AIzaTEST-not-a-real-key-456";
const EMBED_KEY = "test-openrouter-key-not-real-123";
const REF_ID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const ROW: ReferenceRow = {
  id: REF_ID,
  account_id: "act_staging_bearaby",
  storage_path: "act_staging_bearaby/references/a.png",
  label: "Tree Napper",
  kind: "lifestyle",
  description: null,
  tags: [],
};
const VECTOR = Array.from({ length: EMBED_DIMENSIONS }, (_, i) => (i % 5) / 10);

const geminiReply = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
const embeddingReply = (vector: unknown = VECTOR) => new Response(JSON.stringify({ data: [{ embedding: vector }] }), { status: 200 });

async function run(
  body: unknown,
  opts: {
    caller?: Caller | Response;
    key?: string;
    embedKey?: string;
    reply?: () => Response | Promise<Response>;
    embedReply?: () => Response | Promise<Response>;
    row?: ReferenceRow | null;
    bytes?: Uint8Array;
    raw?: string;
    saveEmbeddingFails?: boolean;
  } = {},
) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const embedSent: Array<{ url: string; init: RequestInit }> = [];
  const saved: Array<{ id: string; description: string; tags: string[] }> = [];
  const embeddings: Array<{ id: string; vector: string }> = [];
  const downloads: string[] = [];
  const env: Record<string, string> = {};
  if (opts.key === undefined) env.GEMINI_API_KEY = KEY;
  else if (opts.key) env.GEMINI_API_KEY = opts.key;
  if (opts.embedKey === undefined) env.OPENROUTER_API_KEY = EMBED_KEY;
  else if (opts.embedKey) env.OPENROUTER_API_KEY = opts.embedKey;
  const res = await handler(
    new Request("https://fn.test/ad-studio-reference-describe", { method: "POST", body: opts.raw ?? JSON.stringify(body) }),
    {
      resolveCaller: () => Promise.resolve(opts.caller ?? STAFF),
      env: (n) => env[n],
      loadReference: () => Promise.resolve(opts.row === undefined ? ROW : opts.row),
      download: (path) => (downloads.push(path), Promise.resolve(opts.bytes ?? PNG)),
      save: (id, d) => (saved.push({ id, ...d }), Promise.resolve()),
      saveEmbedding: (id, vector) => {
        if (opts.saveEmbeddingFails) return Promise.reject(new Error("db down"));
        embeddings.push({ id, vector });
        return Promise.resolve();
      },
      fetch: (url, init) => {
        if (url === OPENROUTER_EMBEDDINGS_URL) {
          embedSent.push({ url, init });
          return Promise.resolve(opts.embedReply ? opts.embedReply() : embeddingReply());
        }
        sent.push({ url, init });
        return Promise.resolve(
          opts.reply ? opts.reply() : geminiReply('{"description":"A sage knit blanket on a bed.","tags":["Blanket","knit","sage"]}'),
        );
      },
    },
  );
  const text = await res.text();
  return { res, text, sent, embedSent, saved, embeddings, downloads };
}

Deno.test("a 401 from the resolver passes through", async () => {
  const { res, sent, saved, downloads } = await run({ reference_id: REF_ID }, { caller: new Response("no", { status: 401 }) });
  assertEquals(res.status, 401);
  assertEquals(sent.length + saved.length + downloads.length, 0);
});

for (const [name, caller] of [["a client", CLIENT], ["a login with no role", NO_ROLE], ["the service role", SERVICE]] as const) {
  Deno.test(`${name} is refused and nothing is read or sent`, async () => {
    const { res, sent, saved, downloads } = await run({ reference_id: REF_ID }, { caller });
    assertEquals(res.status, 403);
    assertEquals(sent.length + saved.length + downloads.length, 0);
  });
}

Deno.test("input checks", async () => {
  assertEquals((await run(null, { raw: "{" })).res.status, 400);
  assertEquals((await run({ reference_id: "not-a-uuid" })).res.status, 400);
  assertEquals((await run({})).res.status, 400);
  const missing = await run({ reference_id: REF_ID }, { row: null });
  assertEquals(missing.res.status, 404);
  assertEquals(missing.sent.length, 0);
  const notImage = await run({ reference_id: REF_ID }, { bytes: new TextEncoder().encode("GIF89a not allowed") });
  assertEquals(notImage.res.status, 415);
  assertEquals(notImage.sent.length, 0);
  const get = await handler(new Request("https://fn.test/x", { method: "GET" }), { resolveCaller: () => Promise.resolve(STAFF) });
  assertEquals(get.status, 405);
});

Deno.test("staff: the stored image goes to the flash model and the description and tags are saved", async () => {
  const { res, text, sent, saved, downloads } = await run({ reference_id: REF_ID }, { caller: BUILDER });
  assertEquals(res.status, 200);
  assertEquals(downloads, [ROW.storage_path]);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].url, `${GEMINI_BASE}/${DESCRIBE_MODEL}:generateContent`);
  assertEquals(sent[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
  assertEquals((sent[0].init.headers as Record<string, string>)["x-goog-api-key"], KEY);
  assert(!sent[0].url.includes(KEY));
  assert(sent[0].init.body instanceof Uint8Array, "the body is one byte buffer, not a JSON string");
  const req = JSON.parse(new TextDecoder().decode(sent[0].init.body as Uint8Array));
  const image = req.contents[0].parts.find((p: { inlineData?: unknown }) => p.inlineData).inlineData;
  assertEquals(image.mimeType, "image/png");
  assertEquals(image.data, btoa(String.fromCharCode(...PNG)));
  assertEquals(saved, [{ id: REF_ID, description: "A sage knit blanket on a bed.", tags: ["blanket", "knit", "sage"] }]);
  assertEquals(JSON.parse(text), { id: REF_ID, description: "A sage knit blanket on a bed.", tags: ["blanket", "knit", "sage"], embedded: true });
});

Deno.test("search: right after the description is saved the row is embedded and the vector saved", async () => {
  const { res, text, embedSent, embeddings, saved } = await run({ reference_id: REF_ID });
  assertEquals(res.status, 200);
  assertEquals(saved.length, 1);
  assertEquals(embedSent.length, 1);
  assertEquals((embedSent[0].init.headers as Record<string, string>).Authorization, `Bearer ${EMBED_KEY}`);
  assertEquals(JSON.parse(String(embedSent[0].init.body)), {
    model: EMBED_MODEL,
    input: "Tree Napper\nKind: lifestyle\nA sage knit blanket on a bed.\nTags: blanket, knit, sage",
    dimensions: EMBED_DIMENSIONS,
  });
  assertEquals(embeddings, [{ id: REF_ID, vector: `[${VECTOR.join(",")}]` }]);
  assertEquals(JSON.parse(text).embedded, true);
  assert(!text.includes(EMBED_KEY));
});

Deno.test("search: an embedding failure keeps the description and says so plainly", async () => {
  for (const opts of [
    { embedReply: () => new Response(`no credit for ${EMBED_KEY}`, { status: 402 }) },
    { embedReply: () => Promise.reject(new Error(`reset ${EMBED_KEY}`)) },
    { embedReply: () => embeddingReply([1, 2, 3]) },
    { embedKey: "" },
    { saveEmbeddingFails: true },
  ]) {
    const { res, text, saved, embeddings } = await run({ reference_id: REF_ID }, opts);
    assertEquals(res.status, 200, JSON.stringify(Object.keys(opts)));
    assertEquals(saved, [{ id: REF_ID, description: "A sage knit blanket on a bed.", tags: ["blanket", "knit", "sage"] }]);
    assertEquals(embeddings.length, 0);
    const out = JSON.parse(text);
    assertEquals(out.description, "A sage knit blanket on a bed.");
    assertEquals(out.embedded, false);
    assert(out.note.startsWith("Saved the description, but it could not be indexed for search:"), out.note);
    assert(!text.includes(EMBED_KEY));
  }
});

Deno.test("embed mode: a described row is embedded with no Gemini call and no download", async () => {
  const described = { ...ROW, description: "A sage blanket on a bed.", tags: ["sage", "bed"] };
  const { res, text, sent, embedSent, embeddings, saved, downloads } = await run({ reference_id: REF_ID, mode: "embed" }, { row: described, key: "" });
  assertEquals(res.status, 200);
  assertEquals(JSON.parse(text), { id: REF_ID, embedded: true });
  assertEquals(sent.length + saved.length + downloads.length, 0);
  assertEquals(JSON.parse(String(embedSent[0].init.body)).input, "Tree Napper\nKind: lifestyle\nA sage blanket on a bed.\nTags: sage, bed");
  assertEquals(embeddings, [{ id: REF_ID, vector: `[${VECTOR.join(",")}]` }]);
});

Deno.test("embed mode: a row with no description is a 409; a failure is a 502; staff only", async () => {
  const none = await run({ reference_id: REF_ID, mode: "embed" });
  assertEquals(none.res.status, 409);
  assertEquals(none.embedSent.length + none.embeddings.length, 0);

  const described = { ...ROW, description: "A sage blanket." };
  const failed = await run({ reference_id: REF_ID, mode: "embed" }, { row: described, embedReply: () => new Response("x", { status: 500 }) });
  assertEquals(failed.res.status, 502);
  assert(JSON.parse(failed.text).error.startsWith("Could not index the image for search:"));
  assertEquals(failed.embeddings.length, 0);

  const noKey = await run({ reference_id: REF_ID, mode: "embed" }, { row: described, embedKey: "" });
  assertEquals(noKey.res.status, 502);
  assertEquals(noKey.embedSent.length, 0);

  const client = await run({ reference_id: REF_ID, mode: "embed" }, { row: described, caller: CLIENT });
  assertEquals(client.res.status, 403);
  assertEquals(client.embedSent.length + client.embeddings.length, 0);

  assertEquals((await run({ reference_id: REF_ID, mode: "other" })).res.status, 400);
});

Deno.test("tags staff already set are kept and the model's are added once", async () => {
  const { saved } = await run({ reference_id: REF_ID }, { row: { ...ROW, tags: ["hero", "knit"] } });
  assertEquals(saved[0].tags, ["hero", "knit", "blanket", "sage"]);
});

Deno.test("parsing model output", () => {
  assertEquals(parseDescription('```json\n{"description":"  A mug.\\n On a table. ","tags":["Mug"]}\n```'), { description: "A mug. On a table.", tags: ["mug"] });
  assertEquals(parseDescription('Here you go: {"description":"A box.","tags":["box"]} done').description, "A box.");
  assertEquals(parseDescription('[{"description":"First.","tags":[]}]').description, "First.");
  assertEquals(cleanTags(["Sage Green!", "sage green", "", 7, "  Cozy   Bedroom ", "a", "b", "c", "d", "e", "f", "g"]), [
    "sage green",
    "cozy bedroom",
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ]);
  assertThrows(() => parseDescription("I cannot see an image."), DescribeError);
  assertThrows(() => parseDescription('{"tags":["x"]}'), DescribeError);
});

Deno.test("a Gemini error is a clear 502 and nothing is saved; the key never leaks", async () => {
  const { res, text, saved } = await run({ reference_id: REF_ID }, {
    reply: () => new Response(JSON.stringify({ error: { message: `quota exceeded for ${KEY}` } }), { status: 429 }),
  });
  assertEquals(res.status, 502);
  assert(JSON.parse(text).error.startsWith("Could not describe the image: Gemini answered 429"));
  assert(!text.includes(KEY));
  assertEquals(saved.length, 0);
});

Deno.test("a network error or an unusable answer is a 502 and nothing is saved", async () => {
  const net = await run({ reference_id: REF_ID }, { reply: () => Promise.reject(new Error("connection reset")) });
  assertEquals(net.res.status, 502);
  assertEquals(net.saved.length, 0);
  const junk = await run({ reference_id: REF_ID }, { reply: () => geminiReply("no json here") });
  assertEquals(junk.res.status, 502);
  assert(JSON.parse(junk.text).error.includes("did not answer with JSON"));
  assertEquals(junk.saved.length, 0);
  const blocked = await run({ reference_id: REF_ID }, {
    reply: () => new Response(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }), { status: 200 }),
  });
  assertEquals(blocked.res.status, 502);
  assertEquals(blocked.saved.length, 0);
});

Deno.test("no Gemini key is a 503 with nothing sent", async () => {
  const { res, sent, saved } = await run({ reference_id: REF_ID }, { key: "" });
  assertEquals(res.status, 503);
  assertEquals(sent.length + saved.length, 0);
});

Deno.test("base64 is written byte for byte like btoa, for every tail length and a large image", () => {
  for (let n = 0; n <= 7; n++) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 97 + 13) & 255);
    assertEquals(toBase64(bytes), btoa(String.fromCharCode(...bytes)), `length ${n}`);
  }
  const big = new Uint8Array(3 * 1024 * 1024 + 2);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >> 8)) & 255;
  let reference = "";
  for (let i = 0; i < big.length; i += 0x8000) reference += String.fromCharCode(...big.subarray(i, i + 0x8000));
  assertEquals(toBase64(big), btoa(reference));
  const out = new Uint8Array(base64Length(5) + 2);
  assertEquals(encodeBase64Into(new Uint8Array([1, 2, 3, 4, 5]), out, 2), 10);
});

Deno.test("the request body is valid JSON with the image inline: one base64 copy plus the prompt", () => {
  const image = new Uint8Array(4 * 1024 * 1024 + 1).fill(7); // over 4 MB still goes inline
  const body = buildDescribeBody(image, "image/jpeg");
  const parsed = JSON.parse(new TextDecoder().decode(body));
  const parts = parsed.contents[0].parts;
  assertEquals(parts[1].inlineData.mimeType, "image/jpeg");
  assertEquals(parts[1].inlineData.data.length, base64Length(image.length));
  assertEquals(parts[1].inlineData.data, toBase64(image));
  assert(parts[0].text.includes("lowercase tags"));
  assertEquals(parsed.generationConfig.responseMimeType, "application/json");
  assert(body.length < base64Length(image.length) + 2000, "no second copy of the image in the body");
});

Deno.test("readCapped holds the body once and refuses a body over the cap or longer than declared", async () => {
  const data = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const stream = () =>
    new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(data.slice(0, 4));
        c.enqueue(data.slice(4));
        c.close();
      },
    });
  assertEquals(await readCapped(new Response(stream(), { headers: { "content-length": "6" } }), 10), data);
  assertEquals(await readCapped(new Response(stream()), 10), data);
  await assertRejects(() => readCapped(new Response(stream(), { headers: { "content-length": "4" } }), 10), TooLargeError);
  await assertRejects(() => readCapped(new Response(stream(), { headers: { "content-length": "60" } }), 10), TooLargeError);
  await assertRejects(() => readCapped(new Response(stream()), 5), TooLargeError);
});

Deno.test("the describe model is named in one place only", async () => {
  const root = new URL("../", import.meta.url);
  const hits: string[] = [];
  const walk = async (dir: URL) => {
    for await (const e of Deno.readDir(dir)) {
      const u = new URL(e.name + (e.isDirectory ? "/" : ""), dir);
      if (e.isDirectory) await walk(u);
      else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && (await Deno.readTextFile(u)).includes(DESCRIBE_MODEL)) {
        hits.push(decodeURIComponent(u.pathname).split("/functions/")[1]);
      }
    }
  };
  await walk(root);
  assertEquals(hits, ["_shared/ad-studio-references.ts"]);
});
