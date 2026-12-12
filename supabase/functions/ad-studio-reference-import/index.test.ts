// Tests for ad-studio-reference-import (Ad Studio US-010): staff import a client's product photos
// from the store's public Shopify feed.
//
// No database and no network: the caller, account check, existing rows, storage, inserts, DNS and
// fetch are stubbed. Covered:
//   * the gate: the resolver's 401 passes through; a client, a login with no role and the service
//     role get 403 with nothing fetched
//   * the SSRF guard: IPs, localhost, *.local, *.internal, single-label names, http, ports and
//     credentials are refused before any fetch; a typed path is ignored (the feed path is fixed);
//     a redirect off the feed path or to an IP is refused; a host resolving to a private address
//     is refused; images on other hosts or over http are not fetched
//   * feed parsing: first 2 images per product by position, 60 at most, // URLs, duplicates
//   * a run: images saved under <account>/references/ with label, kind and source_url, already
//     saved URLs skipped, a non-image or oversized file counted as failed and cleaned up, every
//     saved image described; a Gemini failure leaves the image saved and undescribed
//
//   deno test -A supabase/functions/ad-studio-reference-import/index.test.ts

import { assert, assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { Caller } from "../_shared/internal-auth.ts";
import {
  GuardError,
  isAllowedImageUrl,
  isPrivateAddress,
  isPublicHostname,
  parseShopifyFeed,
  storeFeedUrl,
} from "../_shared/ad-studio-references.ts";

Deno.env.set("AD_STUDIO_REFERENCE_IMPORT_NO_SERVE", "1");
const { handler, MAX_IMAGES } = await import("./index.ts");
type NewReference = import("./index.ts").NewReference;

const STAFF: Caller = { kind: "user", isStaff: true, userId: "u-staff", roles: ["employee"] };
const CLIENT: Caller = { kind: "user", isStaff: false, userId: "u-client", roles: ["client"] };
const NO_ROLE: Caller = { kind: "user", isStaff: false, userId: "u-none", roles: [] };
const SERVICE: Caller = { kind: "service", isStaff: true, userId: null };
const KEY = "AIzaTEST-not-a-real-key-789";
const ACCOUNT = "act_staging_bearaby";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]);

const FEED = {
  products: [
    {
      title: "Cotton Napper",
      images: [
        { src: "https://cdn.shopify.com/s/files/1/napper-3.jpg", position: 3 },
        { src: "https://cdn.shopify.com/s/files/1/napper-1.jpg", position: 1 },
        { src: "https://cdn.shopify.com/s/files/1/napper-2.jpg", position: 2 },
      ],
    },
    { title: "Tree Napper", images: [{ src: "//bearaby.com/cdn/shop/files/tree.png", position: 1 }] },
    { title: "Elsewhere", images: [{ src: "https://evil.example.com/x.jpg", position: 1 }] },
    { title: "Plain http", images: [{ src: "http://cdn.shopify.com/s/files/1/http.jpg", position: 1 }] },
    { title: "Not an image", images: [{ src: "https://cdn.shopify.com/s/files/1/readme.jpg", position: 1 }] },
  ],
};

interface RunOpts {
  caller?: Caller | Response;
  key?: string;
  raw?: string;
  feed?: unknown;
  existing?: string[];
  routes?: Record<string, () => Response>;
  dns?: Record<string, string[]>;
  gemini?: () => Response;
  account?: boolean;
}

async function run(body: unknown, opts: RunOpts = {}) {
  const fetched: string[] = [];
  const uploads: string[] = [];
  const removed: string[] = [];
  const rows: NewReference[] = [];
  const described: Array<{ id: string; description: string; tags: string[] }> = [];
  const env: Record<string, string> = opts.key === undefined ? { GEMINI_API_KEY: KEY } : opts.key ? { GEMINI_API_KEY: opts.key } : {};
  let n = 0;
  const routes: Record<string, () => Response> = {
    "https://bearaby.com/products.json?limit=250": () => new Response(JSON.stringify(opts.feed ?? FEED), { status: 200 }),
    "https://cdn.shopify.com/s/files/1/napper-1.jpg": () => new Response(JPEG),
    "https://cdn.shopify.com/s/files/1/napper-2.jpg": () => new Response(JPEG),
    "https://bearaby.com/cdn/shop/files/tree.png": () => new Response(PNG),
    "https://cdn.shopify.com/s/files/1/readme.jpg": () => new Response("<html>not an image</html>"),
    ...opts.routes,
  };
  const res = await handler(
    new Request("https://fn.test/ad-studio-reference-import", { method: "POST", body: opts.raw ?? JSON.stringify(body) }),
    {
      resolveCaller: () => Promise.resolve(opts.caller ?? STAFF),
      env: (k) => env[k],
      accountExists: () => Promise.resolve(opts.account ?? true),
      resolve: (host) => Promise.resolve(opts.dns?.[host] ?? ["23.227.38.65"]),
      existingSourceUrls: (_a, urls) => Promise.resolve(new Set(urls.filter((u) => (opts.existing ?? []).includes(u)))),
      upload: (path) => (uploads.push(path), Promise.resolve()),
      removeFile: (path) => (removed.push(path), Promise.resolve()),
      insert: (row) => (rows.push(row), Promise.resolve(`row-${rows.length}`)),
      saveDescription: (id, d) => (described.push({ id, ...d }), Promise.resolve()),
      newId: () => `id${++n}`,
      fetch: (url, init) => {
        fetched.push(url);
        if (url.startsWith("https://generativelanguage.googleapis.com/")) {
          assertEquals((init.headers as Record<string, string>)["x-goog-api-key"], KEY);
          return Promise.resolve(
            opts.gemini ? opts.gemini() : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"description":"A pillow.","tags":["pillow","white","bed"]}' }] } }] })),
          );
        }
        assertEquals(init.redirect, "manual");
        const route = routes[url];
        return Promise.resolve(route ? route() : new Response("not found", { status: 404 }));
      },
    },
  );
  const text = await res.text();
  return { res, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })(), fetched, uploads, removed, rows, described };
}

const GOOD = { account_id: ACCOUNT, store_url: "https://bearaby.com" };

Deno.test("a 401 from the resolver passes through", async () => {
  const { res, fetched } = await run(GOOD, { caller: new Response("no", { status: 401 }) });
  assertEquals(res.status, 401);
  assertEquals(fetched.length, 0);
});

for (const [name, caller] of [["a client", CLIENT], ["a login with no role", NO_ROLE], ["the service role", SERVICE]] as const) {
  Deno.test(`${name} is refused and nothing is fetched`, async () => {
    const { res, fetched, rows } = await run(GOOD, { caller });
    assertEquals(res.status, 403);
    assertEquals(fetched.length + rows.length, 0);
  });
}

Deno.test("input checks", async () => {
  assertEquals((await run(null, { raw: "{" })).res.status, 400);
  assertEquals((await run({ store_url: "bearaby.com" })).res.status, 400);
  assertEquals((await run({ account_id: ACCOUNT })).res.status, 400);
  const unknown = await run(GOOD, { account: false });
  assertEquals(unknown.res.status, 400);
  assertEquals(unknown.fetched.length, 0);
});

Deno.test("SSRF guard: bad store addresses are refused before any fetch", async () => {
  for (const store of [
    "https://127.0.0.1",
    "https://10.0.0.8/products.json",
    "https://[::1]",
    "https://2130706433",
    "https://0x7f.1",
    "https://localhost",
    "https://shop.localhost",
    "https://printer.local",
    "https://metadata.google.internal",
    "https://intranet",
    "http://bearaby.com",
    "ftp://bearaby.com",
    "file:///etc/passwd",
    "https://bearaby.com:8443",
    "https://user:pw@bearaby.com",
  ]) {
    const { res, fetched } = await run({ account_id: ACCOUNT, store_url: store });
    assertEquals(res.status, 400, store);
    assertEquals(fetched.length, 0, store);
  }
});

Deno.test("SSRF guard: the feed path is fixed whatever path is typed", async () => {
  const typed = await run({ account_id: ACCOUNT, store_url: "https://bearaby.com/admin/api/secret?token=x#y" });
  assertEquals(typed.res.status, 200);
  assertEquals(typed.fetched[0], "https://bearaby.com/products.json?limit=250");
  assertEquals(storeFeedUrl("Bearaby.com.").toString(), "https://bearaby.com/products.json?limit=250");
  assertThrows(() => storeFeedUrl(""), GuardError);
});

Deno.test("SSRF guard: redirects are checked hop by hop", async () => {
  const offPath = await run(GOOD, {
    routes: { "https://bearaby.com/products.json?limit=250": () => new Response(null, { status: 301, headers: { location: "https://bearaby.com/admin" } }) },
  });
  assertEquals(offPath.res.status, 400);
  assertEquals(offPath.fetched, ["https://bearaby.com/products.json?limit=250"]);

  const toIp = await run(GOOD, {
    routes: { "https://bearaby.com/products.json?limit=250": () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/products.json" } }) },
  });
  assertEquals(toIp.res.status, 400);
  assertEquals(toIp.fetched.length, 1);

  // A move to www on the same feed path is followed, and www becomes an allowed image host.
  const www = await run(GOOD, {
    feed: { products: [{ title: "Pillow", images: [{ src: "https://www.bearaby.com/cdn/shop/files/p.png" }] }] },
    routes: {
      "https://bearaby.com/products.json?limit=250": () => new Response(null, { status: 301, headers: { location: "https://www.bearaby.com/products.json?limit=250" } }),
      "https://www.bearaby.com/products.json?limit=250": () =>
        new Response(JSON.stringify({ products: [{ title: "Pillow", images: [{ src: "https://www.bearaby.com/cdn/shop/files/p.png" }] }] })),
      "https://www.bearaby.com/cdn/shop/files/p.png": () => new Response(PNG),
    },
  });
  assertEquals(www.res.status, 200);
  assertEquals(www.json.imported, 1);
});

Deno.test("SSRF guard: a store name that resolves to a private address is refused", async () => {
  const { res, fetched } = await run(GOOD, { dns: { "bearaby.com": ["10.1.2.3"] } });
  assertEquals(res.status, 400);
  assertEquals(fetched.length, 0);
});

Deno.test("SSRF guard helpers", () => {
  assert(isPublicHostname("bearaby.com"));
  assert(isPublicHostname("shop.bearaby.co.uk"));
  for (const h of ["localhost", "a.local", "x.internal", "intranet", "127.0.0.1", "[::1]", "0x7f.1", "1.2.3.4"]) assert(!isPublicHostname(h), h);
  for (const a of ["127.0.0.1", "10.0.0.1", "172.20.1.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) assert(isPrivateAddress(a), a);
  assert(!isPrivateAddress("23.227.38.65"));
  assert(isAllowedImageUrl(new URL("https://cdn.shopify.com/s/files/1/x.jpg"), ["bearaby.com"]));
  assert(isAllowedImageUrl(new URL("https://bearaby.com/cdn/shop/x.jpg"), ["bearaby.com"]));
  assert(!isAllowedImageUrl(new URL("http://cdn.shopify.com/s/files/1/x.jpg"), ["bearaby.com"]));
  assert(!isAllowedImageUrl(new URL("https://evil.example.com/x.jpg"), ["bearaby.com"]));
  assert(!isAllowedImageUrl(new URL("https://cdn.shopify.com.evil.com/x.jpg"), ["bearaby.com"]));
});

Deno.test("feed parsing: first 2 images per product by position, capped, each URL once", () => {
  const images = parseShopifyFeed(FEED);
  assertEquals(images.slice(0, 3), [
    { title: "Cotton Napper", url: "https://cdn.shopify.com/s/files/1/napper-1.jpg" },
    { title: "Cotton Napper", url: "https://cdn.shopify.com/s/files/1/napper-2.jpg" },
    { title: "Tree Napper", url: "https://bearaby.com/cdn/shop/files/tree.png" },
  ]);
  const many = {
    products: Array.from({ length: 50 }, (_, i) => ({
      title: `P${i}`,
      images: [1, 2, 3].map((k) => ({ src: `https://cdn.shopify.com/p${i}-${k}.jpg`, position: k })),
    })),
  };
  const capped = parseShopifyFeed(many, MAX_IMAGES, 2);
  assertEquals(capped.length, 60);
  assertEquals(capped[59], { title: "P29", url: "https://cdn.shopify.com/p29-2.jpg" });
  assertEquals(parseShopifyFeed({ products: [{ images: [{ src: "https://cdn.shopify.com/a.jpg" }, { src: "https://cdn.shopify.com/a.jpg" }] }] }), [
    { title: "Product", url: "https://cdn.shopify.com/a.jpg" },
  ]);
  assertThrows(() => parseShopifyFeed({ nope: true }));
});

Deno.test("a run saves, skips, fails and describes as expected", async () => {
  const { res, json, rows, uploads, removed, described, fetched } = await run(GOOD, {
    existing: ["https://cdn.shopify.com/s/files/1/napper-2.jpg"],
  });
  assertEquals(res.status, 200);
  // napper-1 and tree are new; napper-2 was saved before; evil host, http and the html file fail.
  assertEquals({ imported: json.imported, skipped: json.skipped, failed: json.failed, described: json.described }, {
    imported: 2,
    skipped: 1,
    failed: 3,
    described: 2,
  });
  assertEquals(rows.map((r) => [r.label, r.kind, r.source_url, r.account_id, r.created_by]).sort(), [
    ["Cotton Napper", "product", "https://cdn.shopify.com/s/files/1/napper-1.jpg", ACCOUNT, "u-staff"],
    ["Tree Napper", "product", "https://bearaby.com/cdn/shop/files/tree.png", ACCOUNT, "u-staff"],
  ]);
  for (const r of rows) assert(r.storage_path.startsWith(`${ACCOUNT}/references/`), r.storage_path);
  assert(rows.some((r) => r.storage_path.endsWith(".png")) && rows.some((r) => r.storage_path.endsWith(".jpg")));
  // The html file was never uploaded; nothing outside the store or Shopify's CDN was fetched.
  assertEquals(uploads.length, 2);
  assertEquals(removed.length, 0);
  assert(!fetched.some((u) => u.includes("evil.example.com") || u.startsWith("http:")));
  assertEquals(described.map((d) => d.tags), [["pillow", "white", "bed"], ["pillow", "white", "bed"]]);
});

Deno.test("an oversized image is not saved and counts as failed", async () => {
  const big = () => new Response(new Uint8Array(11 * 1024 * 1024));
  const { json, rows } = await run(GOOD, {
    feed: { products: [{ title: "Big", images: [{ src: "https://cdn.shopify.com/big.jpg" }] }] },
    routes: { "https://cdn.shopify.com/big.jpg": big },
  });
  assertEquals(json.failed, 1);
  assertEquals(rows.length, 0);
});

Deno.test("a Gemini failure leaves the images saved and undescribed", async () => {
  const { res, json, rows, described } = await run(GOOD, { gemini: () => new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 }) });
  assertEquals(res.status, 200);
  assertEquals(json.imported, 3);
  assertEquals(rows.length, 3);
  assertEquals(json.described, 0);
  assertEquals(described.length, 0);
  assert(json.errors.some((e: string) => e.startsWith("describe: Gemini answered 500")));
});

Deno.test("a store that is not Shopify is a clear error", async () => {
  const html = await run(GOOD, { routes: { "https://bearaby.com/products.json?limit=250": () => new Response("<html></html>") } });
  assertEquals(html.res.status, 502);
  assert(html.json.error.includes("not JSON"));
  const notFound = await run(GOOD, { routes: { "https://bearaby.com/products.json?limit=250": () => new Response("nope", { status: 404 }) } });
  assertEquals(notFound.res.status, 502);
});
