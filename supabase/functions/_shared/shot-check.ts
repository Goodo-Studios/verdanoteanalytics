// US-058: the pure parts of the on-set shot check. No network, no database: the function wires
// these to Slack and Postgres, the tests call them directly.

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The phone shrinks the photo before sending. The server holds the same line. */
export const MAX_PHOTO_BYTES = 300 * 1024;
/** Photo as base64 inside JSON, plus the rest of the body. */
export const MAX_ASK_BODY_BYTES = 450 * 1024;
export const MAX_QUESTION_CHARS = 500;
/** A poll for the strategist's reply is not made more often than this per check. */
export const POLL_EVERY_MS = 15_000;
export const MAX_POLLS_PER_CALL = 5;
/** How long the signed photo address in the Slack message stays valid. */
export const PHOTO_LINK_SECONDS = 7 * 24 * 3600;

export interface AskInput {
  shotId: string;
  checkId: string;
  question: string;
  photo: Uint8Array | null;
}

export type AskParse = { ok: true; value: AskInput } | { ok: false };

/** JPEG bytes from base64, or null when it is not a small, real JPEG. */
export function decodePhoto(b64: unknown): Uint8Array | null {
  if (typeof b64 !== "string" || b64.length === 0) return null;
  const clean = b64.replace(/^data:image\/jpeg;base64,/, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean) || clean.length % 4 !== 0) return null;
  let bytes: Uint8Array;
  try {
    const bin = atob(clean);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return null;
  }
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return null;
  // FF D8 FF: the start of every JPEG. Anything else (a script, a page) is refused.
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  return bytes;
}

export function parseAsk(body: Record<string, unknown>): AskParse {
  const shotId = typeof body.shot_id === "string" ? body.shot_id : "";
  const checkId = typeof body.check_id === "string" ? body.check_id : "";
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!UUID.test(shotId) || !UUID.test(checkId)) return { ok: false };
  if (question.length === 0 || question.length > MAX_QUESTION_CHARS) return { ok: false };
  let photo: Uint8Array | null = null;
  if (body.photo !== undefined && body.photo !== null && body.photo !== "") {
    photo = decodePhoto(body.photo);
    if (!photo) return { ok: false };
  }
  return { ok: true, value: { shotId, checkId, question, photo } };
}

export interface MessageContext {
  clientName: string | null;
  shootDate: string | null;
  assetName: string | null;
  shotText: string | null;
  question: string;
  photoUrl: string | null;
}

/** Slack control characters in user text are made inert so a question cannot ping a channel. */
export function inert(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/@(channel|here|everyone)/gi, "@\u200b$1");
}

export function slackMessage(c: MessageContext): string {
  const where = [c.clientName, c.shootDate].filter(Boolean).join(", ");
  const lines = [
    `Shot check from set${where ? ` (${inert(where)})` : ""}`,
    c.assetName ? `Asset: ${inert(c.assetName)}` : null,
    c.shotText ? `Shot: ${inert(c.shotText)}` : null,
    `Question: ${inert(c.question)}`,
    c.photoUrl ? `Photo: ${c.photoUrl}` : null,
    "Reply in this thread and the answer goes back to the call sheet.",
  ];
  return lines.filter((l): l is string => !!l).join("\n");
}

export interface SlackMessage {
  ts?: unknown;
  text?: unknown;
  bot_id?: unknown;
  subtype?: unknown;
}

/**
 * The first human answer in a thread: not the opening message, not a bot, not a system line.
 * Returns the text, or null while nobody has answered.
 */
export function pickReply(messages: unknown, parentTs: string): string | null {
  if (!Array.isArray(messages)) return null;
  for (const m of messages as SlackMessage[]) {
    if (!m || typeof m !== "object") continue;
    if (m.ts === parentTs) continue;
    if (m.bot_id || (typeof m.subtype === "string" && m.subtype.length > 0)) continue;
    const text = typeof m.text === "string" ? m.text.trim() : "";
    if (text) return text.slice(0, 2000);
  }
  return null;
}

export interface ShotCheckConfig {
  token: string;
  channel: string;
}

/** The bot token and channel id are config. Missing either one means "not configured", never a guess. */
export function shotCheckConfig(get: (name: string) => string | undefined): ShotCheckConfig | null {
  const token = (get("SLACK_BOT_TOKEN") ?? "").trim();
  const channel = (get("SLACK_SHOT_CHECK_CHANNEL_ID") ?? "").trim();
  if (!token || !/^[CG][A-Z0-9]{6,}$/.test(channel)) return null;
  return { token, channel };
}
