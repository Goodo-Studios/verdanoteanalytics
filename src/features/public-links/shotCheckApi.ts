// US-058: the phone side of the on-set check. Talks to the shot-check edge function with the call
// sheet link token. Built for a weak signal on set: the photo is shrunk before it leaves the phone,
// a send is retried with growing waits, and a question that could not go out is kept on the phone
// and sent again when the connection is back. The check id is made here, so every retry is the same
// check and cannot ask twice.
import { failureFromStatus, type LinkFailure } from "./publicLinkApi";

const FUNCTION_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/shot-check`;

export const MAX_QUESTION = 500;
/** The server refuses more than 300 KB of photo; aim lower so base64 and the rest still fit. */
export const PHOTO_TARGET_BYTES = 220 * 1024;
export const RETRY_WAITS_MS = [1000, 3000, 8000];

export type SlackState = "pending" | "posted" | "failed" | "not_configured";

export interface ShotCheck {
  id: string;
  shot_id: string;
  question: string;
  status: "open" | "answered";
  reply: string | null;
  slack: SlackState;
  created_at: string;
}

export type CheckOutcome =
  /** Reached the strategist's Slack channel. */
  | { kind: "sent" }
  /** Saved on the call sheet, but Slack is not set up, so nobody was asked. */
  | { kind: "not_configured" }
  /** Saved, but the Slack post did not go through yet. */
  | { kind: "not_sent" }
  /** No connection (or the server was down) after every try. The question is kept on the phone. */
  | { kind: "offline" }
  /** The server said no and trying again will not help. */
  | { kind: "rejected"; reason: LinkFailure };

export interface PendingCheck {
  checkId: string;
  shotId: string;
  question: string;
  /** base64 JPEG without the data: prefix, or null. */
  photo: string | null;
}

type Fetch = typeof fetch;
type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(body: Record<string, unknown>, fetchImpl: Fetch): Promise<{ status: number; json: unknown } | null> {
  try {
    const res = await fetchImpl(FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify(body),
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  } catch {
    return null;
  }
}

export function newCheckId(): string {
  return crypto.randomUUID();
}

/** Sends one check. Retries on no connection, a busy server and a Slack post that did not land. */
export async function sendCheck(
  token: string,
  pending: PendingCheck,
  opts: { fetchImpl?: Fetch; sleep?: Sleep; waits?: number[] } = {},
): Promise<CheckOutcome> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const waits = opts.waits ?? RETRY_WAITS_MS;
  let last: CheckOutcome = { kind: "offline" };
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    if (attempt > 0) await sleep(waits[attempt - 1]);
    const r = await post(
      { token, action: "ask", shot_id: pending.shotId, check_id: pending.checkId, question: pending.question, ...(pending.photo ? { photo: pending.photo } : {}) },
      fetchImpl,
    );
    if (!r) {
      last = { kind: "offline" };
      continue;
    }
    if (r.status >= 200 && r.status < 300) {
      const slack = (r.json as { slack?: unknown } | null)?.slack;
      if (slack === "posted") return { kind: "sent" };
      if (slack === "not_configured") return { kind: "not_configured" };
      last = { kind: "not_sent" };
      continue;
    }
    // A busy server or a rate limit may clear; anything else will not.
    if (r.status === 429 || r.status >= 500) {
      last = { kind: "offline" };
      continue;
    }
    const error = r.json && typeof r.json === "object" ? (r.json as { error?: unknown }).error : undefined;
    return { kind: "rejected", reason: failureFromStatus(r.status, error) };
  }
  return last;
}

export async function loadChecks(token: string, fetchImpl: Fetch = fetch): Promise<ShotCheck[] | null> {
  const r = await post({ token, action: "status" }, fetchImpl);
  if (!r || r.status !== 200 || !r.json || typeof r.json !== "object") return null;
  const checks = (r.json as { checks?: unknown }).checks;
  return Array.isArray(checks) ? (checks as ShotCheck[]) : null;
}

// ---------------------------------------------------------------- the photo

/** Longest side of the photo sent, in pixels. A shot check needs to be seen, not printed. */
export const PHOTO_MAX_SIDE = 1280;

/** Shrinks a photo from the camera to a small JPEG. Returns base64 with no data: prefix. */
export async function downscalePhoto(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let quality = 0.75;
  for (;;) {
    const url = canvas.toDataURL("image/jpeg", quality);
    const b64 = url.slice(url.indexOf(",") + 1);
    // base64 is 4/3 the size of the bytes
    if ((b64.length * 3) / 4 <= PHOTO_TARGET_BYTES || quality <= 0.3) return b64;
    quality -= 0.15;
  }
}

// ---------------------------------------------------------------- kept on the phone

const queueKey = (token: string) => `shot-check-queue:${token.slice(0, 12)}`;

export function readQueue(token: string): PendingCheck[] {
  try {
    const raw = localStorage.getItem(queueKey(token));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as PendingCheck[]).filter((p) => p && typeof p.checkId === "string" && typeof p.shotId === "string" && typeof p.question === "string") : [];
  } catch {
    return [];
  }
}

export function writeQueue(token: string, queue: PendingCheck[]): void {
  try {
    if (queue.length === 0) localStorage.removeItem(queueKey(token));
    else localStorage.setItem(queueKey(token), JSON.stringify(queue));
  } catch {
    // A full phone keeps the check on screen only.
  }
}
