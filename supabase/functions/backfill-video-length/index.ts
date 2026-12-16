// backfill-video-length: fills creatives.video_length_seconds for video ads that already
// have their Meta video ids but no length yet (account audit story 3).
//
// Internal / service-role only (verify_jwt = false), one account per call:
//   { account_id: string }
// Reads the account's video library from Meta (GET /{account}/advideos?fields=id,length),
// the same edge the sync uses for video sources, because a direct read of a video the
// account does not own is refused by Meta and fails a whole batch of ids. Each ad gets the
// length of its first video id that the library knows. Videos outside the library (Page
// owned) stay empty and get their length from the transcription the next time the ad is
// analyzed. Safe to call again: only ads still without a length are touched.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireServiceRole } from "../_shared/internal-auth.ts";
import { resolveMetaToken } from "../_shared/media-discovery.ts";
import { normalizeLengthSeconds, pickVideoLength } from "../_shared/video-length.ts";

const META_API_VERSION = "v22.0";
const BUDGET_MS = 110_000;
const MAX_LIBRARY_PAGES = 100;
const WRITE_CHUNK = 25;

// deno-lint-ignore no-explicit-any
type Supa = any;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const authFailure = await requireServiceRole(req);
  if (authFailure) return authFailure;

  const supabase: Supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  let metaToken = resolveMetaToken(Deno.env.get("META_ACCESS_TOKEN"), null);
  if (!metaToken) {
    const { data: tokenRow } = await supabase.from("settings").select("value").eq("key", "meta_access_token").single();
    metaToken = resolveMetaToken(null, tokenRow?.value as string | undefined);
  }
  if (!metaToken) return jsonResponse({ error: "META_ACCESS_TOKEN not configured" }, 400);

  const body = await req.json().catch(() => ({}));
  const accountId: string | undefined = body.account_id;
  if (!accountId) return jsonResponse({ error: "account_id required" }, 400);

  const startMs = Date.now();
  const isTimedOut = () => Date.now() - startMs > BUDGET_MS;

  // Ads with Meta video ids and no length yet, paged past the 1000-row cap.
  const ads: { ad_id: string; meta_video_ids: string[] }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("creatives")
      .select("ad_id, meta_video_ids")
      .eq("account_id", accountId)
      .is("video_length_seconds", null)
      .not("meta_video_ids", "is", null)
      .order("ad_id", { ascending: true })
      .range(from, from + 999);
    if (error) return jsonResponse({ error: error.message }, 500);
    for (const r of data ?? []) {
      if (Array.isArray(r.meta_video_ids) && r.meta_video_ids.length > 0) ads.push(r);
    }
    if (!data || data.length < 1000) break;
  }
  if (ads.length === 0) return jsonResponse({ ok: true, account_id: accountId, looked_at: 0, updated: 0, done: true });

  // The account's video library: id -> length in seconds.
  const lengths = new Map<string, number>();
  let after: string | null = null;
  let libraryVideos = 0;
  let metaErrors = 0;
  for (let page = 0; page < MAX_LIBRARY_PAGES && !isTimedOut(); page++) {
    const cursor: string = after ? `&after=${encodeURIComponent(after)}` : "";
    try {
      const res: Response = await fetch(
        `https://graph.facebook.com/${META_API_VERSION}/${accountId}/advideos?fields=id,length&limit=100${cursor}&access_token=${encodeURIComponent(metaToken)}`,
      );
      // deno-lint-ignore no-explicit-any
      const json: any = await res.json().catch(() => null);
      if (!res.ok || json?.error) {
        metaErrors++;
        console.error("backfill-video-length library error:", json?.error?.message ?? res.status);
        break;
      }
      for (const v of json?.data ?? []) {
        libraryVideos++;
        const len = normalizeLengthSeconds(v?.length);
        if (v?.id && len !== null) lengths.set(String(v.id), len);
      }
      after = json?.paging?.cursors?.after ?? null;
      if (!after || !json?.paging?.next) break;
    } catch (e) {
      metaErrors++;
      console.error("backfill-video-length library failed:", e instanceof Error ? e.message : e);
      break;
    }
  }

  const matches = ads
    .map((a) => ({ ad_id: a.ad_id, len: pickVideoLength(a.meta_video_ids, lengths) }))
    .filter((m): m is { ad_id: string; len: number } => m.len !== null);

  let updated = 0;
  let writeErrors = 0;
  for (let i = 0; i < matches.length && !isTimedOut(); i += WRITE_CHUNK) {
    const chunk = matches.slice(i, i + WRITE_CHUNK);
    const results = await Promise.all(
      chunk.map((m) => supabase.from("creatives").update({ video_length_seconds: m.len }).eq("ad_id", m.ad_id)),
    );
    for (const r of results) {
      if (r.error) {
        writeErrors++;
        console.error(`backfill-video-length write failed: ${r.error.message}`);
      } else {
        updated++;
      }
    }
  }

  return jsonResponse({
    ok: true,
    account_id: accountId,
    looked_at: ads.length,
    library_videos: libraryVideos,
    matched: matches.length,
    updated,
    not_in_library: ads.length - matches.length,
    meta_errors: metaErrors,
    write_errors: writeErrors,
    done: updated + writeErrors >= matches.length && !isTimedOut(),
  });
});
