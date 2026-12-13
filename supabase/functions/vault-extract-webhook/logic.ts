// Checks for vault-extract-webhook, kept out of index.ts (which serves on import) so they can be
// tested without the network.
//
// The callback URL is signed with the item id and an expiry (vault-extract). The body (eventType,
// runId) is not signed, so the run is checked with Apify itself before anything is trusted:
//   * the run must exist in OUR Apify account (read with our token);
//   * it must have started after the callback URL was signed (expiry minus its lifetime);
//   * a success callback needs a run that really SUCCEEDED, a failure callback one that did not;
//   * the dataset read is the run's own default dataset, from that answer.
// A stolen callback URL can therefore not feed results from someone else's Apify run, nor be
// replayed after it expires. vault-extract does not store the run id on the item (no column),
// so a run from our own account in the same window is the remaining gap; see the audit notes.
import { assertPublicNetworkTarget } from "../_shared/public-url.ts";
import { CALLBACK_TTL_MS } from "../_shared/webhook-signature.ts";

export const APIFY_BASE = "https://api.apify.com/v2";
const MAX_REDIRECTS = 3;

/** True only for Apify's own API host. A substring check let "api.apify.com.evil.test" get the token. */
export function isApifyApiUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname === "api.apify.com";
  } catch {
    return false;
  }
}

/** The URL to download, with our Apify token added only when the host is exactly api.apify.com. */
export function apifyDownloadUrl(videoUrl: string, apifyToken: string): string {
  if (!isApifyApiUrl(videoUrl)) return videoUrl;
  const u = new URL(videoUrl);
  u.searchParams.set("token", apifyToken);
  return u.toString();
}

export interface VerifiedRun {
  id: string;
  status: string;
  datasetId: string;
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Reads the run from Apify with our token and checks it matches the callback. Returns null when the
 * run is not ours, started before the callback was signed, or its status does not match the event.
 */
export async function verifyApifyRun(
  runId: string,
  eventType: string,
  expiresAtMs: number,
  apifyToken: string,
  fetchFn: FetchFn = fetch,
): Promise<VerifiedRun | null> {
  // Apify ids are alphanumeric; anything else could change the request path.
  if (!/^[A-Za-z0-9]{1,64}$/.test(runId)) return null;
  const res = await fetchFn(`${APIFY_BASE}/actor-runs/${runId}?token=${encodeURIComponent(apifyToken)}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    // A server error or rate limit says nothing about the run: throw so the caller can retry.
    if (res.status >= 500 || res.status === 429) throw new Error(`Apify run lookup failed with status ${res.status}`);
    return null;
  }
  const run = ((await res.json().catch(() => ({}))) as { data?: Record<string, unknown> }).data ?? {};
  const status = String(run.status ?? "");
  const datasetId = String(run.defaultDatasetId ?? "");
  const startedMs = Date.parse(String(run.startedAt ?? ""));
  if (String(run.id ?? "") !== runId || !datasetId || !/^[A-Za-z0-9]{1,64}$/.test(datasetId)) return null;
  // The callback was signed just before the run was started.
  if (!Number.isFinite(startedMs) || startedMs < expiresAtMs - CALLBACK_TTL_MS - 60_000) return null;
  const succeeded = status === "SUCCEEDED";
  if ((eventType === "ACTOR.RUN.SUCCEEDED") !== succeeded) return null;
  return { id: runId, status, datasetId };
}

/**
 * GETs a media URL whose address came from an actor's output. Every hop (the first URL and each
 * redirect) must resolve only to public addresses, so a crafted result cannot make the function
 * read an internal service.
 */
export async function fetchPublicMedia(
  url: string,
  headers: Record<string, string>,
  deps: { fetchImpl?: FetchFn; assertTarget?: (u: string) => Promise<URL> } = {},
): Promise<Response> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const assertTarget = deps.assertTarget ?? ((u: string) => assertPublicNetworkTarget(u));
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = await assertTarget(current);
    const res = await fetchImpl(target.toString(), { headers, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw new Error(`Media redirect without a location (status ${res.status})`);
      current = new URL(location, target).toString();
      continue;
    }
    return res;
  }
  throw new Error("Too many redirects while downloading media");
}
