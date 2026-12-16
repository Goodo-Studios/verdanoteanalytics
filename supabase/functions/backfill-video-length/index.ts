// backfill-video-length: fills creatives.video_length_seconds for video ads that already
// have their Meta video ids but no length yet (account audit story 3).
//
// Internal / service-role only (verify_jwt = false), one account per call:
//   { account_id: string, limit?: number (default 200, max 500), offset?: number }
// Reads each ad's meta_video_ids, asks Meta for the `length` of those videos in batches of
// 50 (GET /?ids=a,b&fields=length), and writes the first known length per ad. Meta answers
// per id, so a video it will not answer for (a page-owned video the token cannot read) is
// skipped and left empty; analysis fills those from the transcription duration instead.
// Page through an account with offset = next_offset until done is true.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireServiceRole } from "../_shared/internal-auth.ts";
import { resolveMetaToken } from "../_shared/media-discovery.ts";
import { lengthsFromMetaBatch, pickVideoLength } from "../_shared/video-length.ts";

const META_API_VERSION = "v22.0";
const BUDGET_MS = 100_000;
const BATCH = 50;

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
  const limit = Math.min(Math.max(Number(body.limit) || 200, 1), 500);
  const offset = Math.max(Number(body.offset) || 0, 0);

  const startMs = Date.now();
  const isTimedOut = () => Date.now() - startMs > BUDGET_MS;

  const { data: rows, error: readErr } = await supabase
    .from("creatives")
    .select("ad_id, meta_video_ids")
    .eq("account_id", accountId)
    .is("video_length_seconds", null)
    .not("meta_video_ids", "is", null)
    .order("spend", { ascending: false, nullsFirst: false })
    .order("ad_id", { ascending: true })
    .range(offset, offset + limit - 1);
  if (readErr) return jsonResponse({ error: readErr.message }, 500);

  const ads: { ad_id: string; meta_video_ids: string[] }[] = (rows ?? []).filter(
    (r: { meta_video_ids: string[] | null }) => Array.isArray(r.meta_video_ids) && r.meta_video_ids.length > 0,
  );

  const videoIds = [...new Set(ads.flatMap((a) => a.meta_video_ids))];
  const lengths = new Map<string, number>();
  let metaErrors = 0;
  for (let i = 0; i < videoIds.length && !isTimedOut(); i += BATCH) {
    const ids = videoIds.slice(i, i + BATCH);
    try {
      const res = await fetch(
        `https://graph.facebook.com/${META_API_VERSION}/?ids=${ids.join(",")}&fields=length&access_token=${encodeURIComponent(metaToken)}`,
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.error) {
        metaErrors++;
        console.error("backfill-video-length Meta batch error:", json?.error?.message ?? res.status);
        continue;
      }
      for (const [id, len] of lengthsFromMetaBatch(json)) lengths.set(id, len);
    } catch (e) {
      metaErrors++;
      console.error("backfill-video-length Meta batch failed:", e instanceof Error ? e.message : e);
    }
  }

  let updated = 0;
  let writeErrors = 0;
  for (const ad of ads) {
    const len = pickVideoLength(ad.meta_video_ids, lengths);
    if (len === null) continue;
    const { error } = await supabase.from("creatives").update({ video_length_seconds: len }).eq("ad_id", ad.ad_id);
    if (error) {
      writeErrors++;
      console.error(`backfill-video-length write failed for ${ad.ad_id}: ${error.message}`);
    } else {
      updated++;
    }
  }

  const readCount = (rows ?? []).length;
  return jsonResponse({
    ok: true,
    account_id: accountId,
    looked_at: ads.length,
    updated,
    no_length_from_meta: ads.length - updated - writeErrors,
    meta_errors: metaErrors,
    write_errors: writeErrors,
    next_offset: offset + readCount,
    done: readCount < limit && !isTimedOut(),
  });
});
