// Shared parts of the Ad Studio reference library (US-010), used by ad-studio-reference-describe
// and ad-studio-reference-import:
//
//   * describeImage: one cheap Gemini vision call that returns a plain one or two sentence
//     description and 3 to 8 lowercase tags for an image.
//   * the store-import guard: which store URLs and image URLs the import may fetch (https only,
//     public DNS names only, a fixed feed path, images only from the store or cdn.shopify.com).
//   * parseShopifyFeed: the image list of a public Shopify /products.json feed, capped.
//   * sniffImageType and readCapped: what a fetched or stored file really is, and a size cap.
//
// No network or database access here; callers pass fetch in, so all of it is unit tested.

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
/**
 * Cheap vision model for describing. The only place the describe model is named. (gemini-2.5-flash
 * answered 404 "no longer available to new users" on staging; Google pointed to this one.)
 */
export const DESCRIBE_MODEL = "gemini-3.5-flash-lite";
export const REFERENCES_BUCKET = "brand-assets";
/** Largest reference image accepted anywhere (upload, describe, import). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TAGS = 8;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
export type ImageType = "image/png" | "image/jpeg" | "image/webp";

export const EXT_OF: Record<ImageType, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** The real type of an image from its first bytes, or null for anything that is not png, jpeg or webp. */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "RIFF" &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === "WEBP"
  ) return "image/webp";
  return null;
}

export class TooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
  }
}

/**
 * Read a response body up to maxBytes; throws TooLargeError past it. When the size is declared the
 * buffer is allocated once and each chunk is copied in as it arrives, so the body is held once.
 */
export async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const header = res.headers.get("content-length");
  const declared = header === null ? NaN : Number(header);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new TooLargeError(maxBytes);
  }
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const tooLarge = async () => {
    await reader.cancel().catch(() => {});
    throw new TooLargeError(maxBytes);
  };
  if (Number.isFinite(declared) && declared >= 0) {
    const out = new Uint8Array(declared);
    let off = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (off + value.byteLength > declared) return await tooLarge(); // longer than it said
      out.set(value, off);
      off += value.byteLength;
    }
    return off === declared ? out : out.subarray(0, off);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) return await tooLarge();
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let off = 0;
  // Drop each chunk once copied so the body is not held twice for long.
  while (chunks.length) {
    const c = chunks.shift()!;
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

const B64 = new TextEncoder().encode("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
const PAD = 61; // "="

/** Length of the base64 text for n bytes. */
export const base64Length = (n: number) => Math.ceil(n / 3) * 4;

/**
 * Write the base64 of `bytes` into `out` at `offset` as ASCII bytes. No intermediate strings:
 * the only extra memory is the output buffer itself.
 */
export function encodeBase64Into(bytes: Uint8Array, out: Uint8Array, offset = 0): number {
  let o = offset;
  const n = bytes.length;
  const full = n - (n % 3);
  for (let i = 0; i < full; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out[o++] = B64[v >> 18];
    out[o++] = B64[(v >> 12) & 63];
    out[o++] = B64[(v >> 6) & 63];
    out[o++] = B64[v & 63];
  }
  if (n % 3 === 1) {
    const v = bytes[full] << 16;
    out[o++] = B64[v >> 18];
    out[o++] = B64[(v >> 12) & 63];
    out[o++] = PAD;
    out[o++] = PAD;
  } else if (n % 3 === 2) {
    const v = (bytes[full] << 16) | (bytes[full + 1] << 8);
    out[o++] = B64[v >> 18];
    out[o++] = B64[(v >> 12) & 63];
    out[o++] = B64[(v >> 6) & 63];
    out[o++] = PAD;
  }
  return o;
}

export function toBase64(bytes: Uint8Array): string {
  const out = new Uint8Array(base64Length(bytes.length));
  encodeBase64Into(bytes, out);
  return new TextDecoder().decode(out);
}

export function scrub(text: string, key: string): string {
  return key ? text.split(key).join("[key]") : text;
}

// ------------------------------------------------------------------ describe

export class DescribeError extends Error {}

export const DESCRIBE_PROMPT = [
  "You are labelling a reference image for an ad designer's library.",
  'Reply with JSON only, shaped {"description": string, "tags": string[]}.',
  "description: one or two plain sentences saying what is in the image (the product, setting, people, colors). No marketing language.",
  "tags: 3 to 8 short lowercase tags (one or two words each) a designer would search for, such as the product type, setting, color or mood.",
].join("\n");

export interface Described {
  description: string;
  tags: string[];
}

/** Clean model tags: lowercase, letters, digits, spaces and hyphens only, unique, at most MAX_TAGS. */
export function cleanTags(raw: unknown, max = MAX_TAGS): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const t of raw) {
    if (typeof t !== "string") continue;
    const tag = t.toLowerCase().replace(/[^a-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

/** Parse the model's text into a description and tags. Throws DescribeError when it is unusable. */
export function parseDescription(text: string): Described {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) throw new DescribeError("The model did not answer with JSON.");
    try {
      parsed = JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      throw new DescribeError("The model did not answer with JSON.");
    }
  }
  if (Array.isArray(parsed)) parsed = parsed[0];
  if (!parsed || typeof parsed !== "object") throw new DescribeError("The model answer had no description.");
  const obj = parsed as { description?: unknown; tags?: unknown };
  const description = typeof obj.description === "string" ? obj.description.replace(/\s+/g, " ").trim().slice(0, 600) : "";
  if (!description) throw new DescribeError("The model answer had no description.");
  return { description, tags: cleanTags(obj.tags) };
}

/**
 * The generateContent JSON body for one image, as bytes. The base64 is written straight into the
 * body buffer, so a large image costs its own bytes plus one base64-sized buffer, with no base64
 * string and no JSON.stringify copy of it.
 */
export function buildDescribeBody(bytes: Uint8Array, mimeType: ImageType): Uint8Array<ArrayBuffer> {
  const marker = "\u0000IMAGE\u0000";
  const template = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: DESCRIBE_PROMPT }, { inlineData: { mimeType, data: marker } }] }],
    generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 400 },
  });
  const quoted = JSON.stringify(marker).slice(1, -1);
  const at = template.indexOf(quoted);
  const enc = new TextEncoder();
  const head = enc.encode(template.slice(0, at));
  const tail = enc.encode(template.slice(at + quoted.length));
  const out = new Uint8Array(head.length + base64Length(bytes.length) + tail.length);
  out.set(head, 0);
  const end = encodeBase64Into(bytes, out, head.length);
  out.set(tail, end);
  return out;
}

/** Ask Gemini to describe one image. Throws DescribeError with a readable message (key scrubbed). */
export async function describeImage(
  fetcher: FetchLike,
  key: string,
  bytes: Uint8Array,
  mimeType: ImageType,
): Promise<Described> {
  if (!key) throw new DescribeError("Describing is not set up on this server (no Gemini key).");
  let res: Response;
  try {
    res = await fetcher(`${GEMINI_BASE}/${DESCRIBE_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: buildDescribeBody(bytes, mimeType),
    });
  } catch (e) {
    throw new DescribeError(`Gemini could not be reached: ${scrub(e instanceof Error ? e.message : String(e), key)}`);
  }
  const text = await res.text();
  if (!res.ok) {
    let message = `Gemini answered ${res.status}`;
    try {
      const err = JSON.parse(text) as { error?: { message?: string } };
      if (err.error?.message) message = `Gemini answered ${res.status}: ${err.error.message}`;
    } catch { /* not JSON */ }
    throw new DescribeError(scrub(message, key).slice(0, 300));
  }
  let reply: { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; promptFeedback?: { blockReason?: string } };
  try {
    reply = JSON.parse(text);
  } catch {
    throw new DescribeError("Gemini sent an answer that is not JSON.");
  }
  if (reply.promptFeedback?.blockReason) throw new DescribeError(`Gemini refused the image (${reply.promptFeedback.blockReason}).`);
  const out = (reply.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  if (!out) throw new DescribeError("Gemini sent an empty answer.");
  return parseDescription(out);
}

/** Keep the tags staff already set, then add the model's, at most 20 (the table limit). */
export function mergeTags(existing: string[] | null | undefined, added: string[]): string[] {
  const out = [...(existing ?? [])];
  for (const t of added) if (!out.includes(t)) out.push(t);
  return out.slice(0, 20);
}

// ------------------------------------------------------------------ store import guard

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const BLOCKED_SUFFIXES = [".local", ".internal", ".localhost", ".localdomain", ".lan", ".home", ".corp", ".intranet", ".arpa", ".test", ".invalid", ".example"];

/**
 * True for a public DNS name: at least two labels, letters/digits/hyphens only, a letter TLD, and
 * not an IP literal, localhost or a private-use suffix.
 */
export function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253) return false;
  if (host.startsWith("[") || host.includes(":")) return false; // IPv6 literal
  if (IPV4.test(host)) return false;
  if (host === "localhost" || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return false;
  const tld = labels[labels.length - 1];
  // All-digit or hex-looking last labels are how IPs hide (e.g. 0x7f.1); real TLDs have a letter.
  return /^[a-z][a-z0-9-]*$/.test(tld) || /^xn--/.test(tld);
}

/** True for an address in a private, loopback, link-local or otherwise non-public range. */
export function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase();
  if (IPV4.test(a)) {
    const [p, q] = a.split(".").map(Number);
    return p === 0 || p === 10 || p === 127 || (p === 100 && q >= 64 && q <= 127) || (p === 169 && q === 254) ||
      (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 198 && (q === 18 || q === 19)) || p >= 224;
  }
  if (a === "::" || a === "::1") return true;
  if (a.startsWith("::ffff:")) return isPrivateAddress(a.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb)/.test(a);
}

export class GuardError extends Error {}

/**
 * The feed URL for what staff typed: https://<host>/products.json?limit=250. Accepts a bare host
 * ("bearaby.com") or an https URL with any path (the path is ignored; the feed path is fixed).
 * Refuses http and other schemes, credentials, ports, IPs, localhost and private-use names.
 */
export function storeFeedUrl(input: string): URL {
  const raw = input.trim();
  if (!raw) throw new GuardError("Enter the store's address, like bearaby.com.");
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new GuardError("That is not a web address.");
  }
  if (url.protocol !== "https:") throw new GuardError("Use an https:// store address.");
  if (url.username || url.password) throw new GuardError("The store address cannot hold a user name or password.");
  if (url.port) throw new GuardError("The store address cannot have a port.");
  if (!isPublicHostname(url.hostname)) throw new GuardError("The store address must be a public domain name.");
  return new URL(`https://${url.hostname.toLowerCase().replace(/\.$/, "")}/products.json?limit=250`);
}

/** A feed URL reached by redirect must still be https, public and the fixed feed path. */
export function isAllowedFeedUrl(url: URL): boolean {
  return url.protocol === "https:" && !url.username && !url.password && !url.port && isPublicHostname(url.hostname) &&
    url.pathname === "/products.json";
}

/** Images may come only over https from the store's own hosts or cdn.shopify.com. */
export function isAllowedImageUrl(url: URL, storeHosts: string[]): boolean {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  if (!isPublicHostname(host)) return false;
  return host === "cdn.shopify.com" || storeHosts.includes(host);
}

export type Resolver = (hostname: string) => Promise<string[]>;

/**
 * Fetch with redirects followed by hand, each hop checked by `allowed` (and, when a resolver is
 * given, each host's addresses checked against private ranges). Returns the final response and URL.
 */
export async function guardedFetch(
  fetcher: FetchLike,
  start: URL,
  allowed: (u: URL) => boolean,
  opts: { resolve?: Resolver; maxRedirects?: number; signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<{ res: Response; url: URL }> {
  let url = start;
  for (let hop = 0; ; hop++) {
    if (!allowed(url)) throw new GuardError(`Refused to fetch ${url.hostname}${url.pathname}.`);
    if (opts.resolve) {
      const addresses = await opts.resolve(url.hostname).catch(() => [] as string[]);
      if (addresses.some(isPrivateAddress)) throw new GuardError(`${url.hostname} points to a private address.`);
    }
    const res = await fetcher(url.toString(), { method: "GET", redirect: "manual", signal: opts.signal, headers: opts.headers });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!location) throw new GuardError("A redirect had no target.");
      if (hop >= (opts.maxRedirects ?? 3)) throw new GuardError("Too many redirects.");
      url = new URL(location, url);
      continue;
    }
    return { res, url };
  }
}

// ------------------------------------------------------------------ Shopify feed

export interface FeedImage {
  title: string;
  url: string;
}

/**
 * Images of a Shopify products.json feed: the first `perProduct` images of each product (by
 * position), in feed order, at most `cap` in all, each URL once. Image src values starting with
 * // get https:. Labels are the product title.
 */
export function parseShopifyFeed(feed: unknown, cap = 60, perProduct = 2): FeedImage[] {
  const products = (feed as { products?: unknown })?.products;
  if (!Array.isArray(products)) throw new Error("The store did not return a Shopify product feed.");
  const out: FeedImage[] = [];
  const seen = new Set<string>();
  for (const p of products) {
    if (out.length >= cap) break;
    if (!p || typeof p !== "object") continue;
    const prod = p as { title?: unknown; images?: unknown };
    const title = typeof prod.title === "string" && prod.title.trim() ? prod.title.trim().slice(0, 200) : "Product";
    const images = Array.isArray(prod.images) ? [...prod.images] : [];
    images.sort((a, b) => (Number(a?.position) || 0) - (Number(b?.position) || 0));
    let taken = 0;
    for (const img of images) {
      if (taken >= perProduct || out.length >= cap) break;
      const src = typeof img?.src === "string" ? img.src.trim() : "";
      if (!src) continue;
      const url = src.startsWith("//") ? `https:${src}` : src;
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({ title, url });
      taken++;
    }
  }
  return out;
}
