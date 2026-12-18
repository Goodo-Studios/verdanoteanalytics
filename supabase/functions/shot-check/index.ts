// shot-check (US-058): the on-set check with the strategist.
//
//   POST { token, action: "ask",    shot_id, check_id, question, photo? }
//   POST { token, action: "status" }
//
// A public door like public-link: the call sheet link token is hashed and the database looks the
// hash up (the same registry), so only someone holding the live call sheet link can use it. The
// access class in supabase/function-access.json is "public" with gate "token".
//   - ask: saves the question once (check_id is made on the phone, so a retry on a weak signal is
//     safe), uploads the photo to a private bucket, and posts shot, question and a signed photo
//     address to the configured Slack channel. If Slack is not set up it says so; the check is still
//     saved and stays open.
//   - status: the checks of this call sheet. For each open one that was posted, it reads the Slack
//     thread (at most every 15 seconds per check) and, when a person has answered, saves the answer
//     on the check and in the call sheet notes, linked to the shot's asset.
// Config, never code: SLACK_BOT_TOKEN, SLACK_SHOT_CHECK_CHANNEL_ID and the outbound switch
// shot_check_slack. With any of the three missing nothing is sent to Slack.
//
// Limits: per address and per token before any work (the shared public-link limits, writes counted
// per address), a body cap of 450 KB (the phone sends a downsized JPEG), a JPEG signature check, a
// 300 KB photo cap. The only things it can touch are the service-only functions of migration
// 20261222140001 and the shot-checks bucket.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { checkRequestLimits, clientKey, countMiss, hashToken, jsonResponse, notFound, readJsonBody, statusResponse } from "../_shared/public-link.ts";
import { createSlackWebApi } from "../_shared/slack-web-api.ts";
import {
  MAX_ASK_BODY_BYTES,
  MAX_POLLS_PER_CALL,
  PHOTO_LINK_SECONDS,
  POLL_EVERY_MS,
  parseAsk,
  pickReply,
  shotCheckConfig,
  slackMessage,
} from "../_shared/shot-check.ts";

export const SWITCH_NAME = "shot_check_slack";
const BUCKET = "shot-checks";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface SlackLike {
  postMessage(channel: string, text: string): Promise<{ kind: string; body?: Record<string, unknown> }>;
  replies(channel: string, ts: string): Promise<{ kind: string; body?: Record<string, unknown> }>;
}

export interface Deps {
  db?: Db;
  slack?: SlackLike;
  env?: (name: string) => string | undefined;
  now?: () => number;
}

async function switchOn(db: Db): Promise<boolean> {
  try {
    const { data, error } = await db.from("outbound_switches").select("enabled").eq("name", SWITCH_NAME).maybeSingle();
    return !error && data?.enabled === true;
  } catch {
    return false;
  }
}

/** Slack is usable only with a token, a channel id and the switch on. Otherwise null. */
async function slackFor(db: Db, deps: Deps): Promise<{ slack: SlackLike; channel: string } | null> {
  const get = deps.env ?? ((n: string) => Deno.env.get(n));
  const config = shotCheckConfig(get);
  if (!config) return null;
  if (!(await switchOn(db))) return null;
  return { slack: deps.slack ?? createSlackWebApi({ token: config.token }), channel: config.channel };
}

async function ask(db: Db, deps: Deps, tokenHash: string, body: Record<string, unknown>): Promise<Response> {
  const parsed = parseAsk(body);
  if (!parsed.ok) return jsonResponse({ error: "invalid" }, 400);
  const { shotId, checkId, question, photo } = parsed.value;

  const { data, error } = await db.rpc("public_shot_check_begin", {
    p_token_hash: tokenHash,
    p_shot_id: shotId,
    p_check_id: checkId,
    p_question: question,
  });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status === "invalid") return jsonResponse({ error: "invalid" }, 400);
  if (data.status !== "ok" && data.status !== "exists") return statusResponse(String(data.status));

  // A repeat of a check that already reached Slack, or that never could, changes nothing.
  if (data.status === "exists" && (data.slack_state === "posted" || data.slack_state === "not_configured")) {
    return jsonResponse({ ok: true, check_id: checkId, slack: data.slack_state });
  }

  const target = await slackFor(db, deps);
  if (!target) {
    await db.rpc("shot_check_set_slack", { p_check_id: checkId, p_state: "not_configured", p_channel: null, p_ts: null, p_photo_path: null });
    return jsonResponse({ ok: true, check_id: checkId, slack: "not_configured" });
  }

  let photoPath: string | null = typeof data.photo_path === "string" ? data.photo_path : null;
  let photoUrl: string | null = null;
  let photoSaved = !photo;
  try {
    if (photo) {
      const path = `${checkId}.jpg`;
      const up = await db.storage.from(BUCKET).upload(path, photo, { contentType: "image/jpeg", upsert: true });
      if (!up.error) {
        photoPath = path;
        photoSaved = true;
      }
    }
    if (photoPath) {
      const signed = await db.storage.from(BUCKET).createSignedUrl(photoPath, PHOTO_LINK_SECONDS);
      photoUrl = signed?.data?.signedUrl ?? null;
    }
  } catch {
    // The question matters more than the photo: go on without it.
  }

  const text = slackMessage({
    clientName: typeof data.client_name === "string" ? data.client_name : null,
    shootDate: typeof data.shoot_date === "string" ? data.shoot_date : null,
    assetName: typeof data.asset_name === "string" ? data.asset_name : null,
    shotText: typeof data.shot_text === "string" ? data.shot_text : null,
    question,
    photoUrl,
  });
  const out = await target.slack.postMessage(target.channel, text);
  if (out.kind === "ok" && typeof out.body?.ts === "string") {
    const channel = typeof out.body.channel === "string" ? out.body.channel : target.channel;
    await db.rpc("shot_check_set_slack", { p_check_id: checkId, p_state: "posted", p_channel: channel, p_ts: out.body.ts, p_photo_path: photoPath });
    return jsonResponse({ ok: true, check_id: checkId, slack: "posted", photo: photoSaved });
  }
  // Not sent, or not sure it was. The phone tries again with the same check id.
  await db.rpc("shot_check_set_slack", { p_check_id: checkId, p_state: "failed", p_channel: null, p_ts: null, p_photo_path: photoPath });
  return jsonResponse({ ok: true, check_id: checkId, slack: "failed", photo: photoSaved });
}

async function status(db: Db, deps: Deps, tokenHash: string): Promise<Response> {
  const { data, error } = await db.rpc("public_shot_check_list", { p_token_hash: tokenHash });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status !== "ok") return statusResponse(String(data.status));
  // deno-lint-ignore no-explicit-any
  const checks: any[] = Array.isArray(data.checks) ? data.checks : [];

  const now = (deps.now ?? Date.now)();
  const due = checks.filter((c) =>
    c.status === "open" && c.slack_state === "posted" && typeof c.slack_ts === "string" && typeof c.slack_channel === "string" &&
    (!c.polled_at || now - Date.parse(String(c.polled_at)) >= POLL_EVERY_MS)
  ).slice(0, MAX_POLLS_PER_CALL);

  const answers = new Map<string, string>();
  if (due.length > 0) {
    const target = await slackFor(db, deps);
    if (target) {
      for (const c of due) {
        const out = await target.slack.replies(String(c.slack_channel), String(c.slack_ts));
        await db.rpc("shot_check_touch_poll", { p_check_id: c.id });
        if (out.kind !== "ok") continue;
        const reply = pickReply(out.body?.messages, String(c.slack_ts));
        if (!reply) continue;
        const rec = await db.rpc("shot_check_record_reply", { p_check_id: c.id, p_reply: reply });
        if (!rec.error && (rec.data === "ok" || rec.data === "already")) answers.set(String(c.id), reply);
      }
    }
  }

  return jsonResponse({
    checks: checks.map((c) => {
      const fresh = answers.get(String(c.id));
      const answered = c.status === "answered" || fresh !== undefined;
      return {
        id: c.id,
        shot_id: c.shot_id,
        question: c.question,
        status: answered ? "answered" : "open",
        reply: fresh ?? (c.status === "answered" && typeof c.reply === "string" ? c.reply : null),
        slack: c.slack_state,
        created_at: c.created_at,
      };
    }),
  });
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const db = deps.db ?? createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const parsed = await readJsonBody(req, MAX_ASK_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ error: parsed.status === 413 ? "too_large" : "bad_request" }, parsed.status);
  const body = parsed.body;
  const action = typeof body.action === "string" ? body.action : "";
  if (action !== "ask" && action !== "status") return jsonResponse({ error: "bad_request" }, 400);

  const ip = await clientKey(req);
  const tokenHash = await hashToken(body.token);
  const limited = await checkRequestLimits(db, ip, tokenHash, action === "ask");
  if (limited) return limited;
  if (!tokenHash) {
    await countMiss(db, ip);
    return notFound();
  }

  try {
    const res = action === "ask" ? await ask(db, deps, tokenHash, body) : await status(db, deps, tokenHash);
    if (res.status === 404) await countMiss(db, ip);
    return res;
  } catch {
    return jsonResponse({ error: "server_error" }, 500);
  }
}

if (import.meta.main) Deno.serve((req) => handler(req));
