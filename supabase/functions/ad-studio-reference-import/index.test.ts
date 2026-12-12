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
//   * a run: images saved under <account>/references/ with label, kind and source_url and their
//     new ids returned, already saved URLs skipped without being downloaded, a non-image or
//     oversized file counted as failed; nothing is sent to Gemini (describing is separate)
//   * limits: one image at a time, at most MAX_PER_CALL images or MAX_WALL_MS per call, then
//     stopped_early; a second call continues where the first stopped and finishes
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
const { handler, MAX_IMAGES, MAX_PER_CALL, MAX_WALL_MS } = await import("./index.ts");
type NewReference = import("./index.ts").NewReference;

const STAFF: Caller = { kind: "user", isStaff: true, userId: "u-staff", roles: ["employee"] };
const CLIENT: Caller = { kind: "user", isStaff: false, userId: "u-client", roles: ["client"] };
const NO_ROLE: Caller = { kind: "user", isStaff: false, userId: "u-none", roles: [] };
const SERVICE: Caller = { kind: "service", isStaff: true, userId: null };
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
  raw?: string;
  feed?: unknown;
  existing?: string[];
  routes?: Record<string, () => Response>;
  dns?: Record<string, string[]>;
  account?: boolean;
  /** Fake clock: milliseconds that pass on every fetch. */
  msPerFetch?: number;
}

async function run(body: unknown, opts: RunOpts = {}) {
  const fetched: string[] = [];
  const uploads: string[] = [];
  const removed: string[] = [];
  const rows: NewReference[] = [];
  let n = 0;
  let clock = 1_000_000;
  let inFlight = 0;
  let maxInFlight = 0;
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
      accountExists: () => Promise.resolve(opts.account ?? true),
      resolve: (host) => Promise.resolve(opts.dns?.[host] ?? ["23.227.38.65"]),
      existingSourceUrls: (_a, urls) => Promise.resolve(new Set(urls.filter((u) => (opts.existing ?? []).includes(u)))),
      upload: async (path) => {
        uploads.push(path);
        await Promise.resolve();
      },
      removeFile: (path) => (removed.push(path), Promise.resolve()),
      insert: (row) => (rows.push(row), Promise.resolve(`row-${rows.length}`)),
      newId: () => `id${++n}`,
      now: () => clock,
      fetch: async (url, init) => {
        fetched.push(url);
        clock += opts.msPerFetch ?? 0;
        assert(!url.startsWith("https://generativelanguage.googleapis.com/"), "the import never calls Gemini");
        assertEquals(init.redirect, "manual");
        // Each answer takes a moment; image fetches that overlap would show here.
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        inFlight--;
        const route = routes[url];
        return route ? route() : new Response("not found", { status: 404 });
      },
    },
  );
  const text = await res.text();
  return { res, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })(), fetched, uploads, removed, rows, maxInFlight };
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

Deno.test("a run saves, skips and fails as expected, one image at a time, with no Gemini call", async () => {
  const { res, json, rows, uploads, removed, fetched, maxInFlight } = await run(GOOD, {
    existing: ["https://cdn.shopify.com/s/files/1/napper-2.jpg"],
  });
  assertEquals(res.status, 200);
  // napper-1 and tree are new; napper-2 was saved before; evil host, http and the html file fail.
  assertEquals(
    { imported: json.imported, skipped: json.skipped, failed: json.failed, stopped_early: json.stopped_early, found: json.found, new_ids: json.new_ids },
    { imported: 2, skipped: 1, failed: 3, stopped_early: false, found: 6, new_ids: ["row-1", "row-2"] },
  );
  assertEquals(json.described, undefined);
  // The already saved image is skipped before any download.
  assert(!fetched.includes("https://cdn.shopify.com/s/files/1/napper-2.jpg"));
  assertEquals(maxInFlight, 1);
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

// A store with 50 products of 3 images: 60 images after the cap, all good.
const BIG_FEED = {
  products: Array.from({ length: 50 }, (_, i) => ({
    title: `P${i}`,
    images: [1, 2, 3].map((k) => ({ src: `https://cdn.shopify.com/p${i}-${k}.jpg`, position: k })),
  })),
};
const BIG_URLS = parseShopifyFeed(BIG_FEED, MAX_IMAGES, 2).map((i) => i.url);
const BIG_ROUTES = Object.fromEntries(BIG_URLS.map((u) => [u, () => new Response(JPEG)]));

Deno.test("one call stops after MAX_PER_CALL images; calling again continues and finishes", async () => {
  assertEquals(MAX_PER_CALL, 20);
  const saved: string[] = [];
  const results = [];
  for (let round = 0; round < 3; round++) {
    const r = await run(GOOD, { feed: BIG_FEED, routes: BIG_ROUTES, existing: [...saved] });
    assertEquals(r.res.status, 200);
    // Nothing saved in an earlier round is downloaded again.
    assert(!r.fetched.some((u) => saved.includes(u)), `round ${round} refetched a saved image`);
    assertEquals(r.maxInFlight, 1);
    saved.push(...r.rows.map((row) => row.source_url));
    results.push({ imported: r.json.imported, skipped: r.json.skipped, stopped_early: r.json.stopped_early, found: r.json.found, ids: r.json.new_ids.length });
  }
  assertEquals(results, [
    { imported: 20, skipped: 0, stopped_early: true, found: 60, ids: 20 },
    { imported: 20, skipped: 20, stopped_early: true, found: 60, ids: 20 },
    { imported: 20, skipped: 40, stopped_early: false, found: 60, ids: 20 },
  ]);
  assertEquals(new Set(saved).size, 60);
});

Deno.test("one call stops starting images after MAX_WALL_MS", async () => {
  assertEquals(MAX_WALL_MS, 40_000);
  // Every fetch takes 5 s: the feed, then images; after 8 images 45 s have passed.
  const r = await run(GOOD, { feed: BIG_FEED, routes: BIG_ROUTES, msPerFetch: 5_000 });
  assertEquals(r.json.imported, 8);
  assertEquals(r.json.stopped_early, true);
  assertEquals(r.json.failed, 0);
  assertEquals(r.fetched.length, 1 + 8);
});

Deno.test("a store that is not Shopify is a clear error", async () => {
  const html = await run(GOOD, { routes: { "https://bearaby.com/products.json?limit=250": () => new Response("<html></html>") } });
  assertEquals(html.res.status, 502);
  assert(html.json.error.includes("not JSON"));
  const notFound = await run(GOOD, { routes: { "https://bearaby.com/products.json?limit=250": () => new Response("nope", { status: 404 }) } });
  assertEquals(notFound.res.status, 502);
});
