import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { type Caller, resolveCaller } from "../_shared/internal-auth.ts";
import {
  type Described,
  describeImage,
  EXT_OF,
  type FeedImage,
  type FetchLike,
  GuardError,
  guardedFetch,
  type ImageType,
  isAllowedFeedUrl,
  isAllowedImageUrl,
  MAX_IMAGE_BYTES,
  parseShopifyFeed,
  readCapped,
  REFERENCES_BUCKET,
  type Resolver,
  sniffImageType,
  storeFeedUrl,
} from "../_shared/ad-studio-references.ts";

// Ad Studio reference library (US-010): import a client's product photos from their store.
//
// POST { account_id, store_url } -> { imported, skipped, failed, described, stopped_early }
//
// Fetches the store's public Shopify feed https://<host>/products.json?limit=250 and saves the
// first 2 images of each product (60 at most per import) into the brand-assets bucket under
// <account>/references/<uuid>.<ext>, with a row in ad_studio_references (label = product title,
// kind = product, source_url = the image URL). Each saved image is then described by Gemini, a few
// at a time. An image already saved for the account (same source_url) is skipped, so running the
// import again only adds what is new.
//
// SSRF guard: only https; the store host must be a public DNS name (no IPs, localhost, *.local,
// *.internal or single-label names) and must not resolve to a private address; the feed path is
// fixed; redirects are followed by hand and checked again; images must be https and on the store
// host or cdn.shopify.com; the feed is capped at 5 MB and each image at 10 MB; the whole import
// stops starting new images after DEADLINE_MS.
//
// Gate: a builder or employee login, the same check as ad-studio-generate. Clients, logins with no
// role and the service role get 403 and nothing is fetched.

export const MAX_IMAGES = 60;
export const PER_PRODUCT = 2;
export const MAX_FEED_BYTES = 5 * 1024 * 1024;
export const DEADLINE_MS = 110_000;
export const CONCURRENCY = 4;
const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = "VerdanoteAdStudio/1.0 (reference import)";

export interface NewReference {
  account_id: string;
  storage_path: string;
  label: string;
  kind: "product";
  source_url: string;
  created_by: string;
}

export interface Deps {
  resolveCaller?: (req: Request) => Promise<Caller | Response>;
  env?: (name: string) => string | undefined;
  /** Every outbound request: the store feed, images, and Gemini. */
  fetch?: FetchLike;
  resolve?: Resolver;
  accountExists?: (id: string) => Promise<boolean>;
  existingSourceUrls?: (accountId: string, urls: string[]) => Promise<Set<string>>;
  upload?: (path: string, bytes: Uint8Array, type: ImageType) => Promise<void>;
  removeFile?: (path: string) => Promise<void>;
  /** Insert one row; "duplicate" when the account already has this source_url. */
  insert?: (row: NewReference) => Promise<string | "duplicate">;
  saveDescription?: (id: string, described: Described) => Promise<void>;
  now?: () => number;
  newId?: () => string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function serviceClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server misconfigured");
  return createClient(url, key);
}

async function defaultResolveCaller(req: Request): Promise<Caller | Response> {
  try {
    return await resolveCaller(req, serviceClient());
  } catch {
    return json({ error: "Server misconfigured" }, 500);
  }
}

async function defaultAccountExists(id: string): Promise<boolean> {
  const { data, error } = await serviceClient().from("ad_accounts").select("id").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

async function defaultExisting(accountId: string, urls: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < urls.length; i += 50) {
    const { data, error } = await serviceClient()
      .from("ad_studio_references")
      .select("source_url")
      .eq("account_id", accountId)
      .in("source_url", urls.slice(i, i + 50));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) if (r.source_url) found.add(r.source_url);
  }
  return found;
}

async function defaultUpload(path: string, bytes: Uint8Array, type: ImageType): Promise<void> {
  const { error } = await serviceClient().storage.from(REFERENCES_BUCKET).upload(path, bytes, { contentType: type, upsert: false });
  if (error) throw new Error(error.message);
}

async function defaultRemove(path: string): Promise<void> {
  await serviceClient().storage.from(REFERENCES_BUCKET).remove([path]);
}

async function defaultInsert(row: NewReference): Promise<string | "duplicate"> {
  const { data, error } = await serviceClient().from("ad_studio_references").insert(row).select("id").single();
  if (error) {
    if (error.code === "23505") return "duplicate";
    throw new Error(error.message);
  }
  return data.id as string;
}

async function defaultSaveDescription(id: string, described: Described): Promise<void> {
  const { error } = await serviceClient()
    .from("ad_studio_references")
    .update({ description: described.description, tags: described.tags })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

async function defaultResolve(hostname: string): Promise<string[]> {
  const out: string[] = [];
  for (const type of ["A", "AAAA"] as const) {
    try {
      out.push(...(await Deno.resolveDns(hostname, type)));
    } catch { /* no record of this type, or DNS lookups are unavailable */ }
  }
  return out;
}

function defaultFetch(input: string, init: RequestInit): Promise<Response> {
  const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]) : AbortSignal.timeout(FETCH_TIMEOUT_MS);
  return fetch(input, { ...init, signal });
}

function isStaffLogin(caller: Caller): caller is Extract<Caller, { kind: "user" }> {
  if (caller.kind !== "user") return false;
  return caller.roles.includes("builder") || caller.roles.includes("employee");
}

/** Run `work` over items with at most `limit` at once, stopping new items once `stop()` is true. */
async function pool<T>(items: T[], limit: number, stop: () => boolean, work: (item: T) => Promise<void>): Promise<number> {
  let next = 0;
  let started = 0;
  const runner = async () => {
    while (next < items.length && !stop()) {
      const item = items[next++];
      started++;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return started;
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const caller = await (deps.resolveCaller ?? defaultResolveCaller)(req);
  if (caller instanceof Response) return caller;
  if (!isStaffLogin(caller)) return json({ error: "Forbidden: staff only" }, 403);

  let body: { account_id?: unknown; store_url?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 10_000) return json({ error: "Body too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Body must be JSON: { account_id, store_url }" }, 400);
  }
  const accountId = typeof body?.account_id === "string" ? body.account_id.trim() : "";
  if (!accountId || accountId.length > 100 || accountId.includes("/")) return json({ error: "account_id is required" }, 400);

  let feedUrl: URL;
  try {
    feedUrl = storeFeedUrl(typeof body.store_url === "string" ? body.store_url : "");
  } catch (e) {
    return json({ error: e instanceof GuardError ? e.message : "Bad store address" }, 400);
  }

  try {
    if (!(await (deps.accountExists ?? defaultAccountExists)(accountId))) return json({ error: "Unknown client account" }, 400);
  } catch {
    return json({ error: "The client account could not be checked." }, 500);
  }

  const now = deps.now ?? (() => Date.now());
  const started = now();
  const pastDeadline = () => now() - started > DEADLINE_MS;
  const fetcher = deps.fetch ?? defaultFetch;
  const resolve = deps.resolve ?? defaultResolve;
  const headers = { "User-Agent": USER_AGENT, Accept: "application/json, image/*" };

  // 1. The feed.
  let images: FeedImage[];
  let storeHosts: string[];
  try {
    const { res, url } = await guardedFetch(fetcher, feedUrl, isAllowedFeedUrl, { resolve, headers });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return json({ error: `The store answered ${res.status} for its product feed. Is it a Shopify store?` }, 502);
    }
    const text = new TextDecoder().decode(await readCapped(res, MAX_FEED_BYTES));
    let feed: unknown;
    try {
      feed = JSON.parse(text);
    } catch {
      return json({ error: "The store's product feed is not JSON. Is it a Shopify store?" }, 502);
    }
    images = parseShopifyFeed(feed, MAX_IMAGES, PER_PRODUCT);
    storeHosts = [...new Set([feedUrl.hostname, url.hostname])];
  } catch (e) {
    if (e instanceof GuardError) return json({ error: e.message }, 400);
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: `Could not read the store's product feed: ${msg.slice(0, 200)}` }, 502);
  }

  // 2. Skip what this account already has.
  let existing: Set<string>;
  try {
    existing = await (deps.existingSourceUrls ?? defaultExisting)(accountId, images.map((i) => i.url));
  } catch {
    return json({ error: "The saved references could not be read." }, 500);
  }
  let skipped = 0;
  const todo = images.filter((i) => {
    if (existing.has(i.url)) {
      skipped++;
      return false;
    }
    return true;
  });

  // 3. Download, save and describe, a few at a time.
  const env = deps.env ?? ((name: string) => Deno.env.get(name));
  const key = env("GEMINI_API_KEY")?.trim() ?? "";
  const upload = deps.upload ?? defaultUpload;
  const removeFile = deps.removeFile ?? defaultRemove;
  const insert = deps.insert ?? defaultInsert;
  const saveDescription = deps.saveDescription ?? defaultSaveDescription;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  let imported = 0;
  let failed = 0;
  let described = 0;
  const errors: string[] = [];
  const note = (msg: string) => errors.length < 5 && errors.push(msg.slice(0, 200));

  const startedCount = await pool(todo, CONCURRENCY, pastDeadline, async (img) => {
    let path: string | null = null;
    try {
      const { res } = await guardedFetch(fetcher, new URL(img.url), (u) => isAllowedImageUrl(u, storeHosts), { resolve, headers });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`image answered ${res.status}`);
      }
      const bytes = await readCapped(res, MAX_IMAGE_BYTES);
      const type = sniffImageType(bytes);
      if (!type) throw new Error("not a png, jpeg or webp image");
      path = `${accountId}/references/${newId()}.${EXT_OF[type]}`;
      await upload(path, bytes, type);
      const id = await insert({ account_id: accountId, storage_path: path, label: img.title, kind: "product", source_url: img.url, created_by: caller.userId });
      if (id === "duplicate") {
        // Another import saved it meanwhile.
        await removeFile(path).catch(() => {});
        skipped++;
        return;
      }
      imported++;
      if (key && !pastDeadline()) {
        try {
          await saveDescription(id, await describeImage(fetcher, key, bytes, type));
          described++;
        } catch (e) {
          note(`describe: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      failed++;
      if (path) await removeFile(path).catch(() => {});
      note(`${new URL(img.url).pathname.split("/").pop()}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });

  const notStarted = todo.length - startedCount;
  return json({
    imported,
    skipped,
    failed: failed + notStarted,
    described,
    found: images.length,
    stopped_early: notStarted > 0,
    errors,
  });
}

// Tests import the handler with AD_STUDIO_REFERENCE_IMPORT_NO_SERVE set.
if (!Deno.env.get("AD_STUDIO_REFERENCE_IMPORT_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
