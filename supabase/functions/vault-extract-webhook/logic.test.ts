// Tests for vault-extract-webhook/logic.ts (audit 2026-12). No network: every fetch is a stub.
//   * The Apify token is added only for the exact host api.apify.com.
//   * The run named in the (unsigned) body must be ours, recent, and match the event.
//   * Media downloads refuse private addresses on the first URL and on every redirect.
//
//   deno test -A supabase/functions/vault-extract-webhook/logic.test.ts

import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { CALLBACK_TTL_MS } from "../_shared/webhook-signature.ts";
import { apifyDownloadUrl, fetchPublicMedia, isApifyApiUrl, verifyApifyRun } from "./logic.ts";

const TOKEN = "fake-apify-token";

Deno.test("the Apify token goes only to api.apify.com, never to a look-alike host", () => {
  const real = apifyDownloadUrl("https://api.apify.com/v2/key-value-stores/abc/records/video.mp4", TOKEN);
  assertEquals(new URL(real).searchParams.get("token"), TOKEN);
  for (const evil of [
    "https://api.apify.com.evil.test/video.mp4",
    "https://evil.test/api.apify.com/video.mp4",
    "https://evil.test/v.mp4?x=api.apify.com",
    "http://api.apify.com/v2/key-value-stores/abc/records/video.mp4", // not https
    "not a url api.apify.com",
  ]) {
    assertEquals(isApifyApiUrl(evil), false, evil);
    assertEquals(apifyDownloadUrl(evil, TOKEN), evil, `${evil} must not get the token`);
  }
});

const NOW = Date.parse("2026-12-12T10:00:00Z");
const EXP = NOW + CALLBACK_TTL_MS; // signed "now"

function runStub(status: number, data: Record<string, unknown>) {
  const urls: string[] = [];
  const fetchFn = (url: string) => {
    urls.push(url);
    return Promise.resolve(new Response(JSON.stringify({ data }), { status }));
  };
  return { fetchFn, urls };
}

const goodRun = { id: "RUN1abc", status: "SUCCEEDED", defaultDatasetId: "DS1", startedAt: new Date(NOW + 5_000).toISOString() };

Deno.test("a run Apify confirms (ours, started after signing, succeeded) is accepted with its dataset", async () => {
  const { fetchFn, urls } = runStub(200, goodRun);
  const run = await verifyApifyRun("RUN1abc", "ACTOR.RUN.SUCCEEDED", EXP, TOKEN, fetchFn);
  assertEquals(run, { id: "RUN1abc", status: "SUCCEEDED", datasetId: "DS1" });
  assert(urls[0].startsWith("https://api.apify.com/v2/actor-runs/RUN1abc?token="));
});

Deno.test("a run that is not ours, too old, mismatched or malformed is refused", async () => {
  // Another account's run: our token cannot read it.
  assertEquals(await verifyApifyRun("RUN1abc", "ACTOR.RUN.SUCCEEDED", EXP, TOKEN, runStub(404, {}).fetchFn), null);
  // Started long before this callback URL was signed (a replay with an old run).
  const old = { ...goodRun, startedAt: new Date(NOW - 2 * 60 * 60_000).toISOString() };
  assertEquals(await verifyApifyRun("RUN1abc", "ACTOR.RUN.SUCCEEDED", EXP, TOKEN, runStub(200, old).fetchFn), null);
  // The body claims success but the run failed, or claims failure for a run that succeeded.
  const failed = { ...goodRun, status: "FAILED" };
  assertEquals(await verifyApifyRun("RUN1abc", "ACTOR.RUN.SUCCEEDED", EXP, TOKEN, runStub(200, failed).fetchFn), null);
  assertEquals(await verifyApifyRun("RUN1abc", "ACTOR.RUN.FAILED", EXP, TOKEN, runStub(200, goodRun).fetchFn), null);
  assert(await verifyApifyRun("RUN1abc", "ACTOR.RUN.FAILED", EXP, TOKEN, runStub(200, failed).fetchFn));
  // A different run id in the answer, or an id that could change the request path.
  assertEquals(await verifyApifyRun("RUN1abc", "ACTOR.RUN.SUCCEEDED", EXP, TOKEN, runStub(200, { ...goodRun, id: "OTHER" }).fetchFn), null);
  const never = runStub(200, goodRun);
  assertEquals(await verifyApifyRun("../datasets/x", "ACTOR.RUN.SUCCEEDED", EXP, TOKEN, never.fetchFn), null);
  assertEquals(never.urls.length, 0);
});

Deno.test("an Apify outage is an error to retry, not a refusal", async () => {
  await assertRejects(() => verifyApifyRun("RUN1abc", "ACTOR.RUN.SUCCEEDED", EXP, TOKEN, runStub(503, {}).fetchFn));
});

Deno.test("media downloads check every hop against the public-address guard", async () => {
  const checked: string[] = [];
  const assertTarget = (u: string) => {
    checked.push(u);
    if (new URL(u).hostname === "169.254.169.254") return Promise.reject(new Error("Unsafe destination URL"));
    return Promise.resolve(new URL(u));
  };
  const fetched: string[] = [];
  const fetchImpl = (u: string) => {
    fetched.push(u);
    if (u.startsWith("https://cdn.example.test/")) {
      return Promise.resolve(new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } }));
    }
    return Promise.resolve(new Response("ok"));
  };
  await assertRejects(() => fetchPublicMedia("https://cdn.example.test/v.mp4", {}, { fetchImpl, assertTarget }), Error, "Unsafe");
  assertEquals(checked, ["https://cdn.example.test/v.mp4", "http://169.254.169.254/latest/meta-data"]);
  assertEquals(fetched, ["https://cdn.example.test/v.mp4"], "the internal address is never fetched");

  const ok = await fetchPublicMedia("https://media.example.test/v.mp4", {}, { fetchImpl, assertTarget });
  assertEquals(await ok.text(), "ok");
});

Deno.test("the webhook uses the checks: exact host, run verification, expiry, item state, guarded fetches", async () => {
  const src = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(!src.includes('videoUrl.includes("api.apify.com")'), "the substring host check is gone");
  assert(src.includes("apifyDownloadUrl(videoUrl, apifyToken)"));
  assert(src.includes("verifyApifyRun(runId, eventType, Number(expParam), apifyToken)"));
  assert(src.includes("{ expiresAt: expParam, nowMs: Date.now() }"));
  assert(src.includes('waiting?.status !== "extracting"'));
  assert(src.includes("/datasets/${run.datasetId}/items"), "the dataset comes from the verified run");
  assertEquals((src.match(/fetchPublicMedia\(/g) ?? []).length, 3, "both thumbnails and the video go through the guard");
  assert(!/await fetch\((thumbnailUrl|downloadUrl)/.test(src), "no unguarded media fetch is left");
  const extract = await Deno.readTextFile(new URL("../vault-extract/index.ts", import.meta.url));
  assert(extract.includes("signWebhookItem(itemId, exp)") && extract.includes("&exp=${exp}&sig="), "vault-extract signs with an expiry");
});
