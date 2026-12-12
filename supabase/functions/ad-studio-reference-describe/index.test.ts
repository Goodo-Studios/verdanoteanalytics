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

Deno.env.set("AD_STUDIO_REFERENCE_DESCRIBE_NO_SERVE", "1");
const { handler } = await import("./index.ts");
type ReferenceRow = import("./index.ts").ReferenceRow;

const STAFF: Caller = { kind: "user", isStaff: true, userId: "u-staff", roles: ["employee"] };
const BUILDER: Caller = { kind: "user", isStaff: true, userId: "u-builder", roles: ["builder"] };
const CLIENT: Caller = { kind: "user", isStaff: false, userId: "u-client", roles: ["client"] };
const NO_ROLE: Caller = { kind: "user", isStaff: false, userId: "u-none", roles: [] };
const SERVICE: Caller = { kind: "service", isStaff: true, userId: null };
const KEY = "AIzaTEST-not-a-real-key-456";
const REF_ID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const ROW: ReferenceRow = { id: REF_ID, account_id: "act_staging_bearaby", storage_path: "act_staging_bearaby/references/a.png", tags: [] };

const geminiReply = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });

async function run(
  body: unknown,
  opts: {
    caller?: Caller | Response;
    key?: string;
    reply?: () => Response | Promise<Response>;
    row?: ReferenceRow | null;
    bytes?: Uint8Array;
    raw?: string;
  } = {},
) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const saved: Array<{ id: string; description: string; tags: string[] }> = [];
  const downloads: string[] = [];
  const env: Record<string, string> = opts.key === undefined ? { GEMINI_API_KEY: KEY } : opts.key ? { GEMINI_API_KEY: opts.key } : {};
  const res = await handler(
    new Request("https://fn.test/ad-studio-reference-describe", { method: "POST", body: opts.raw ?? JSON.stringify(body) }),
    {
      resolveCaller: () => Promise.resolve(opts.caller ?? STAFF),
      env: (n) => env[n],
      loadReference: () => Promise.resolve(opts.row === undefined ? ROW : opts.row),
      download: (path) => (downloads.push(path), Promise.resolve(opts.bytes ?? PNG)),
      save: (id, d) => (saved.push({ id, ...d }), Promise.resolve()),
      fetch: (url, init) => {
        sent.push({ url, init });
        return Promise.resolve(
          opts.reply ? opts.reply() : geminiReply('{"description":"A sage knit blanket on a bed.","tags":["Blanket","knit","sage"]}'),
        );
      },
    },
  );
  const text = await res.text();
  return { res, text, sent, saved, downloads };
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
  assertEquals(JSON.parse(text), { id: REF_ID, description: "A sage knit blanket on a bed.", tags: ["blanket", "knit", "sage"] });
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
