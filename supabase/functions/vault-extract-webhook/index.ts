// vault-extract-webhook — port from Creative Vault (US-002). User-scoped only.
// Receives Apify ACTOR.RUN.* callbacks; updates inspiration_items + kicks off vault-transcribe.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { ACTOR_CONFIGS } from "../_shared/actor-configs.ts";
import { verifyWebhookItem } from "../_shared/webhook-signature.ts";
import { kickOffVaultStep } from "../_shared/vault-kickoff.ts";
import { APIFY_BASE, apifyDownloadUrl, fetchPublicMedia, isApifyApiUrl, verifyApifyRun } from "./logic.ts";

// Supabase edge runtime global (not in the Deno typings).
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const apifyToken = Deno.env.get("APIFY_TOKEN")!;
  const db = createClient(supabaseUrl, serviceRoleKey);

  let itemId = "";
  try {
    // itemId comes from the query string (embedded in the webhook URL by vault-extract).
    // eventType and runId come from Apify's default payload body — no template engine needed.
    const url = new URL(req.url);
    itemId = url.searchParams.get("item_id") ?? "";

    // This endpoint is verify_jwt=false and runs with the service role, so it
    // must authenticate the caller itself. vault-extract signs the item_id into
    // the callback URL; reject any callback whose signature is missing or wrong
    // so an attacker cannot forge a result for an arbitrary item. Fails closed
    // when VAULT_WEBHOOK_SECRET is unset.
    if (!itemId) return json({ error: "itemId required" }, 400);
    const sig = url.searchParams.get("sig");
    // The signature covers the item id and an expiry (exp), so an old callback URL is refused.
    const expParam = url.searchParams.get("exp");
    if (!(await verifyWebhookItem(itemId, sig, { expiresAt: expParam, nowMs: Date.now() }))) {
      // The caller is not trusted, so the item is left untouched.
      return json({ error: "invalid, expired or missing signature" }, 401);
    }

    const body = await req.json();
    const eventType = (body.eventType ?? "") as string;
    // Apify's default payload: resource.id = run ID; fallback to eventData.actorRunId
    const runId = String(body.resource?.id ?? body.eventData?.actorRunId ?? "");

    console.log(`vault-extract-webhook: itemId=${itemId} eventType=${eventType} runId=${runId}`);
    console.log("Apify webhook body:", JSON.stringify(body).slice(0, 500));

    // The body is not signed. Only act on a run that Apify confirms is ours, started after this
    // callback was signed, and whose status matches the event (see logic.ts).
    let run: Awaited<ReturnType<typeof verifyApifyRun>>;
    try {
      run = await verifyApifyRun(runId, eventType, Number(expParam), apifyToken);
    } catch (err) {
      // Apify could not be asked right now: answer 502 so Apify retries the webhook, and leave
      // the item as it is.
      console.error(`vault-extract-webhook: run ${runId} lookup failed:`, err);
      return json({ error: "run lookup failed" }, 502);
    }
    if (!run) {
      // Not ours, too old, or the event does not match the run: leave the item as it is.
      console.warn(`vault-extract-webhook: run ${runId} could not be verified for item ${itemId}; ignored`);
      return json({ error: "run could not be verified" }, 403);
    }

    // Only an item still waiting on its extraction takes a result; a replay after it moved on
    // (transcribing, ready, error) changes nothing.
    const { data: waiting } = await db.from("inspiration_items").select("status").eq("id", itemId).maybeSingle();
    if (waiting?.status !== "extracting") {
      console.warn(`vault-extract-webhook: item ${itemId} is ${waiting?.status ?? "missing"}, not extracting; ignored`);
      return json({ ok: true, ignored: true });
    }

    // Non-success events — mark the item as failed so the UI shows an error.
    if (eventType !== "ACTOR.RUN.SUCCEEDED") {
      const reason = eventType === "ACTOR.RUN.TIMED_OUT"
        ? "Apify run timed out. The video may be too long — try downloading it and using the Upload tab instead."
        : `Apify run did not succeed (${eventType}). Try downloading the video and using the Upload tab instead.`;
      await db.from("inspiration_items").update({
        status: "error",
        error_message: reason,
      }).eq("id", itemId);
      return json({ ok: true });
    }

    // Fetch the item to get platform + user_id.
    const { data: item, error: fetchError } = await db
      .from("inspiration_items")
      .select("id, user_id, platform")
      .eq("id", itemId)
      .single();

    if (fetchError || !item) {
      console.error("Item not found for webhook:", itemId);
      return json({ error: "Item not found" }, 404);
    }

    const config = ACTOR_CONFIGS[item.platform ?? "unknown"];
    if (!config) {
      await db.from("inspiration_items").update({
        status: "error",
        error_message: `Unsupported platform "${item.platform}". Download the video and use the Upload tab instead.`,
      }).eq("id", itemId);
      return json({ ok: true });
    }

    // Retrieve the dataset items produced by this run.
    // The run's own default dataset, as Apify reported it for the verified run.
    const datasetRes = await fetch(
      `${APIFY_BASE}/datasets/${run.datasetId}/items?token=${encodeURIComponent(apifyToken)}`
    );
    if (!datasetRes.ok) {
      throw new Error(`Failed to fetch Apify dataset for run ${runId}: status ${datasetRes.status}`);
    }

    const items = await datasetRes.json();
    if (!items?.length) {
      throw new Error(
        "Apify returned no results. The post may be private or deleted. " +
        "Try downloading the video and using the Upload tab instead."
      );
    }

    // Detect actor-level error responses. The facebook-ads-scraper (and some other actors)
    // return a single item with {url, error, errorDescription} when the ad is expired,
    // private, or not found — rather than returning an empty dataset.
    const firstItem = items[0] as Record<string, unknown>;
    if (firstItem?.error) {
      const platformLabel = item.platform === "linkedin" ? "LinkedIn post"
        : item.platform === "facebook_ad" ? "ad"
        : "post";
      const sourceLabel = item.platform === "facebook_ad" ? "the Ad Library" : "LinkedIn";
      throw new Error(
        `Could not retrieve this ${platformLabel} (${String(firstItem.error)}). ` +
        `${firstItem.errorDescription ? String(firstItem.errorDescription) + " " : ""}` +
        `The ${platformLabel} may have expired or been removed from ${sourceLabel}. ` +
        `Try a different URL, or use the Upload tab if you have the video file.`
      );
    }

    // Log raw Apify output structure for facebook_ad so we can inspect what fields
    // the actor returns (actor output format changes periodically with FB page updates).
    if (item.platform === "facebook_ad") {
      const raw = items[0] as Record<string, unknown>;
      console.log(`[fb-debug] top-level keys: ${Object.keys(raw).join(", ")}`);
      if (raw.snapshot && typeof raw.snapshot === "object") {
        console.log(`[fb-debug] snapshot keys: ${Object.keys(raw.snapshot as object).join(", ")}`);
        const snap = raw.snapshot as Record<string, unknown>;
        if (Array.isArray(snap.videos) && snap.videos.length > 0) {
          console.log(`[fb-debug] snapshot.videos[0] keys: ${Object.keys(snap.videos[0] as object).join(", ")}`);
          console.log(`[fb-debug] snapshot.videos[0]: ${JSON.stringify(snap.videos[0]).slice(0, 300)}`);
        }
        if (Array.isArray(snap.images) && snap.images.length > 0) {
          console.log(`[fb-debug] snapshot.images[0] keys: ${Object.keys(snap.images[0] as object).join(", ")}`);
        }
      }
    }

    // Log raw Apify output for linkedin — actor video field name is not documented,
    // so we log all top-level keys + video/media sub-fields to identify them on first run.
    if (item.platform === "linkedin") {
      const raw = items[0] as Record<string, unknown>;
      console.log(`[linkedin-debug] top-level keys: ${Object.keys(raw).join(", ")}`);
      if (raw.video && typeof raw.video === "object") {
        console.log(`[linkedin-debug] video keys: ${Object.keys(raw.video as object).join(", ")}`);
        console.log(`[linkedin-debug] video: ${JSON.stringify(raw.video).slice(0, 300)}`);
      }
      if (Array.isArray(raw.media) && raw.media.length > 0) {
        console.log(`[linkedin-debug] media[0]: ${JSON.stringify(raw.media[0]).slice(0, 300)}`);
      }
      if (raw.postMedia) {
        console.log(`[linkedin-debug] postMedia: ${JSON.stringify(raw.postMedia).slice(0, 300)}`);
      }
    }

    // Log raw Apify output for twitter — V2 actor (apidojo~tweet-scraper) uses GraphQL
    // API which nests fields under `legacy`; log top-level keys + legacy + media structure
    // to verify field paths. Remove this block once extraction is confirmed working.
    if (item.platform === "twitter") {
      const raw = items[0] as Record<string, unknown>;
      console.log(`[twitter-debug] top-level keys: ${Object.keys(raw).join(", ")}`);
      if (raw.legacy && typeof raw.legacy === "object") {
        console.log(`[twitter-debug] legacy keys: ${Object.keys(raw.legacy as object).join(", ")}`);
        const leg = raw.legacy as Record<string, unknown>;
        const extEnt = leg.extendedEntities ?? leg.extended_entities;
        if (extEnt && typeof extEnt === "object") {
          console.log(`[twitter-debug] legacy.extendedEntities: ${JSON.stringify(extEnt).slice(0, 400)}`);
        }
      }
      // Top-level media fields (V1/quacker compat)
      const topExt = raw.extendedEntities ?? raw.extended_entities;
      if (topExt) {
        console.log(`[twitter-debug] top-level extendedEntities: ${JSON.stringify(topExt).slice(0, 400)}`);
      }
      if (Array.isArray(raw.media) && raw.media.length > 0) {
        console.log(`[twitter-debug] media[0]: ${JSON.stringify(raw.media[0]).slice(0, 300)}`);
      }
    }

    const videoUrl = config.extractVideoUrl(items[0]);
    if (!videoUrl) {
      // Metadata-only platforms: Instagram image/carousel posts have no videoUrl,
      // and YouTube CDN is not downloadable. Save the thumbnail + title and mark ready.
      // facebook_ad image-only: save metadata + ad copy, then kick off vault-analyze.
      const METADATA_ONLY_PLATFORMS = ["instagram", "youtube", "twitter", "facebook_ad", "linkedin"];
      if (METADATA_ONLY_PLATFORMS.includes(item.platform ?? "")) {
        const thumbnailUrl = config.extractThumbnailUrl(items[0]);
        const creatorHandle = config.extractCreatorHandle(items[0]);
        // Guard against marielise.dev actor's "Unknown" sentinel (returned when
        // the download fails). Treat "Unknown" as absent so we don't overwrite a
        // real title that may already exist on the item.
        const rawTitle = config.extractTitle?.(items[0]) ?? undefined;
        const title = rawTitle && rawTitle !== "Unknown" ? rawTitle : undefined;

        let thumbnailPath: string | undefined;
        if (thumbnailUrl) {
          try {
            const platformReferer =
              item.platform === "instagram" ? "https://www.instagram.com/" :
              item.platform === "facebook_ad" ? "https://www.facebook.com/" :
              item.platform === "linkedin" ? "https://www.linkedin.com/" :
              "https://www.youtube.com/";
            // Actor output picks this URL, so every hop must be a public address (SSRF guard).
            const thumbRes = await fetchPublicMedia(thumbnailUrl, {
              "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
              Referer: platformReferer,
              Accept: "image/webp,image/jpeg,image/*,*/*;q=0.8",
            });
            if (thumbRes.ok) {
              const thumbBytes = await thumbRes.arrayBuffer();
              const thumbContentType = thumbRes.headers.get("content-type") ?? "image/jpeg";
              const thumbExt = thumbContentType.includes("webp") ? "webp" : "jpg";
              thumbnailPath = `thumbnails/${item.user_id}/${itemId}.${thumbExt}`;
              const { error: thumbUploadError } = await db.storage
                .from("inspiration-media")
                .upload(thumbnailPath, thumbBytes, { contentType: thumbContentType, upsert: true });
              if (thumbUploadError) thumbnailPath = undefined;
            }
          } catch (_err) {
            // Best-effort thumbnail — continue without it
          }
        }

        // facebook_ad / linkedin: extract copy text for text-based analysis when no media
        // is available. If copy exists, insert a transcript so vault-analyze runs the full
        // text branch (framework + script + visual inference). If no copy, fall back to the
        // image-only branch (which gracefully marks ready when no image).
        const isTextAnalysisPlatform = ["facebook_ad", "linkedin"].includes(item.platform ?? "");
        // Keep isFacebookAd alias for file_path assignment below (fb-specific behaviour).
        const isFacebookAd = item.platform === "facebook_ad";
        let hasAdCopyTranscript = false;
        if (isTextAnalysisPlatform && config.extractAdCopy) {
          const adCopy = config.extractAdCopy(items[0]);
          if (adCopy) {
            // Upsert so a webhook delivered twice keeps one transcript (audit 4.3).
            const { error: transcriptErr } = await db.from("inspiration_transcripts").upsert({
              item_id: itemId,
              raw_transcript: adCopy,
              cleaned_script: adCopy, // already clean copy — vault-analyze skips Call 1
              word_count: adCopy.split(/\s+/).filter(Boolean).length,
            }, { onConflict: "item_id" });
            if (transcriptErr) {
              console.error("transcript insert failed:", transcriptErr);
            } else {
              hasAdCopyTranscript = true;
            }
          }
        }

        await db.from("inspiration_items").update({
          thumbnail_url: thumbnailUrl ?? undefined,
          thumbnail_path: thumbnailPath ?? undefined,
          ...(isFacebookAd && thumbnailPath ? { file_path: thumbnailPath } : {}),
          creator_handle: creatorHandle ?? undefined,
          ...(title ? { title } : {}),
          status: isTextAnalysisPlatform ? "analyzing" : "ready",
        }).eq("id", itemId);

        if (isTextAnalysisPlatform) {
          // Await synchronously — waitUntil was silently dropping the call.
          await fetch(`${supabaseUrl}/functions/v1/vault-analyze`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${serviceRoleKey}`,
              "Content-Type": "application/json",
            },
            // When ad copy exists, omit media_kind so vault-analyze runs the text branch.
            // When no copy, pass media_kind:"image" for the graceful image-only fallback.
            body: JSON.stringify(
              hasAdCopyTranscript
                ? { item_id: itemId }
                : { item_id: itemId, media_kind: "image" }
            ),
          }).catch(console.error);
        }

        return json({ ok: true, item_id: itemId, type: "metadata_only" });
      }

      throw new Error(
        `Could not find a video URL in the Apify response. ` +
        `Available keys: ${Object.keys(items[0]).join(", ")}. ` +
        `Try downloading the video and using the Upload tab instead.`
      );
    }

    const thumbnailUrl = config.extractThumbnailUrl(items[0]);
    const creatorHandle = config.extractCreatorHandle(items[0]);
    // Extract title for platforms that provide one (YouTube, Twitter).
    // Guard against the marielise.dev sentinel value returned on download failure.
    const rawExtractedTitle = config.extractTitle?.(items[0]) ?? undefined;
    const extractedTitle = rawExtractedTitle && rawExtractedTitle !== "Unknown"
      ? rawExtractedTitle
      : undefined;

    // Download the thumbnail and store it in Supabase Storage so the UI can
    // load it via a signed URL — external CDN URLs (Instagram, TikTok) have
    // hotlink protection that blocks direct <img> embedding from other domains.
    let thumbnailPath: string | undefined;
    if (thumbnailUrl) {
      try {
        // Actor output picks this URL, so every hop must be a public address (SSRF guard).
        const thumbRes = await fetchPublicMedia(thumbnailUrl, {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Referer: "https://www.instagram.com/",
          Accept: "image/webp,image/jpeg,image/*,*/*;q=0.8",
        });
        if (thumbRes.ok) {
          const thumbBytes = await thumbRes.arrayBuffer();
          const thumbContentType = thumbRes.headers.get("content-type") ?? "image/jpeg";
          const thumbExt = thumbContentType.includes("webp") ? "webp" : "jpg";
          thumbnailPath = `thumbnails/${item.user_id}/${itemId}.${thumbExt}`;
          const { error: thumbUploadError } = await db.storage
            .from("inspiration-media")
            .upload(thumbnailPath, thumbBytes, { contentType: thumbContentType, upsert: true });
          if (thumbUploadError) {
            console.error("Thumbnail upload failed:", thumbUploadError);
            thumbnailPath = undefined;
          }
        } else {
          console.warn(`Thumbnail download returned ${thumbRes.status} for item ${itemId}`);
        }
      } catch (err) {
        console.error("Thumbnail download/upload failed, will fall back to CDN URL:", err);
      }
    }

    // Download the video and store it permanently in Supabase Storage.
    // Apify KV store URLs need the token appended; CDN URLs need browser-like headers.
    // Referer must match the video's origin — Twitter CDN rejects non-Twitter referers.
    // The token is added only when the host is exactly api.apify.com: a substring check sent it to
    // any host whose name merely contained that text.
    const isApifyStorage = isApifyApiUrl(videoUrl);
    const downloadUrl = apifyDownloadUrl(videoUrl, apifyToken);

    const platformRefererForVideo =
      item.platform === "twitter" ? "https://x.com/" :
      item.platform === "instagram" ? "https://www.instagram.com/" :
      "https://www.tiktok.com/";

    // Actor output picks this URL, so every hop must be a public address (SSRF guard).
    const videoRes = await fetchPublicMedia(downloadUrl, isApifyStorage
      ? {}
      : {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Referer: platformRefererForVideo,
          Accept: "video/webm,video/mp4,video/*;q=0.9,*/*;q=0.8",
        });

    if (!videoRes.ok) {
      // Twitter CDN often returns 403 from data-centre IPs even with valid URLs.
      // Fall back to metadata-only (save title + thumbnail) instead of erroring, so
      // the item is still usable — user can re-upload the video file via the Upload tab.
      if (item.platform === "twitter" && videoRes.status === 403) {
        console.warn(`[twitter] CDN 403 — falling back to metadata-only for item ${itemId}`);
        const thumbnailUrl2 = config.extractThumbnailUrl(items[0]);
        const creatorHandle2 = config.extractCreatorHandle(items[0]);
        const rawTitle2 = config.extractTitle?.(items[0]) ?? undefined;
        const title2 = rawTitle2 && rawTitle2 !== "Unknown" ? rawTitle2 : undefined;
        await db.from("inspiration_items").update({
          thumbnail_url: thumbnailUrl2 ?? undefined,
          creator_handle: creatorHandle2 ?? undefined,
          ...(title2 ? { title: title2 } : {}),
          status: "ready",
          error_message: "Video could not be downloaded from Twitter CDN (access restricted). Use the Upload tab to add the video file.",
        }).eq("id", itemId);
        return json({ ok: true, item_id: itemId, type: "metadata_only_cdn_403" });
      }
      throw new Error(
        `Could not download video from ${item.platform} CDN (status ${videoRes.status}). ` +
        `The CDN URL may require a logged-in session. Download the video manually and use the Upload tab instead.`
      );
    }

    const contentType = videoRes.headers.get("content-type") ?? "video/mp4";
    if (
      !contentType.startsWith("video/") &&
      !contentType.startsWith("audio/") &&
      !contentType.startsWith("application/octet")
    ) {
      throw new Error(
        `CDN returned non-video content (${contentType}). The download URL may have expired — try submitting the URL again.`
      );
    }

    const videoBytes = await videoRes.arrayBuffer();
    const ext = contentType.includes("webm") ? "webm" : "mp4";
    const storagePath = `uploads/${item.user_id}/${Date.now()}.${ext}`;

    const { error: uploadError } = await db.storage
      .from("inspiration-media")
      .upload(storagePath, videoBytes, { contentType, upsert: false });

    if (uploadError) throw new Error(`Storage upload failed: ${uploadError.message}`);

    await db
      .from("inspiration_items")
      .update({
        video_url: videoUrl,
        file_path: storagePath,
        thumbnail_url: thumbnailUrl ?? undefined,
        thumbnail_path: thumbnailPath ?? undefined,
        creator_handle: creatorHandle ?? undefined,
        ...(extractedTitle ? { title: extractedTitle } : {}),
        status: "transcribing",
      })
      .eq("id", itemId);

    // Hand off to transcription without fire-and-forget (audit 4.4): a refused or failed call
    // marks the item as an error instead of leaving it at "transcribing" forever.
    await kickOffVaultStep(db, {
      supabaseUrl,
      serviceRoleKey,
      itemId,
      step: "vault-transcribe",
      keepAlive: (p) => EdgeRuntime.waitUntil(p),
    });

    return json({ ok: true, item_id: itemId });
  } catch (err) {
    console.error("vault-extract-webhook error:", err);
    if (itemId) {
      await db
        .from("inspiration_items")
        .update({ status: "error", error_message: String(err) })
        .eq("id", itemId);
    }
    return json({ error: String(err) }, 500);
  }
});
