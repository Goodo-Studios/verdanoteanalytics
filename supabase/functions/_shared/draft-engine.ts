// The Gmail draft engine (US-054), pure part: merge fields, visible gaps, the raw message and
// token encryption. Nothing here talks to Gmail and nothing here can send mail: the only thing it
// builds is the text of a draft.
//
// A template has {{field}} placeholders in its subject and body. A person has a list of field
// values; "shared" values (client, tentative date, call window, filters) apply to everyone and a
// person's own value wins. A placeholder with no value is a GAP: the preview shows it as
// [[MISSING: field]] and creating drafts is blocked until the gaps are fixed or accepted.

export const FIELD_PATTERN = /\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/gi;

export interface DraftTemplate {
  subject: string;
  body: string;
}

export interface DraftPerson {
  /** actor or creator id, so the log can say who was asked. */
  id: string;
  name: string;
  email: string | null;
  fields: Record<string, string | null | undefined>;
}

export interface RenderedDraft {
  personId: string;
  personName: string;
  to: string | null;
  subject: string;
  body: string;
  /** Field names that had no value ("email" when the person has no address). */
  gaps: string[];
}

/** Field names a template uses, in first-seen order. */
export function templateFields(t: DraftTemplate): string[] {
  const seen = new Set<string>();
  for (const text of [t.subject, t.body]) {
    for (const m of text.matchAll(FIELD_PATTERN)) seen.add(m[1].toLowerCase());
  }
  return [...seen];
}

const filled = (v: string | null | undefined): v is string => typeof v === "string" && v.trim() !== "";

export function gapMarker(field: string): string {
  return `[[MISSING: ${field}]]`;
}

/** Newlines in a value would let a field add header lines to the subject. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

export function renderDraft(t: DraftTemplate, person: DraftPerson, shared: Record<string, string | null | undefined> = {}): RenderedDraft {
  const gaps = new Set<string>();
  const lower = (rec: Record<string, string | null | undefined>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k.toLowerCase(), v]));
  const values = { ...lower(shared), ...lower(person.fields) };
  const fill = (text: string, single: boolean) =>
    text.replace(FIELD_PATTERN, (_m, raw: string) => {
      const key = raw.toLowerCase();
      const v = values[key];
      if (!filled(v)) {
        gaps.add(key);
        return gapMarker(key);
      }
      return single ? oneLine(v) : v.trim();
    });
  const subject = fill(t.subject, true);
  const body = fill(t.body, false);
  const to = filled(person.email) && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(person.email.trim()) ? person.email.trim() : null;
  if (!to) gaps.add("email");
  return { personId: person.id, personName: person.name, to, subject, body, gaps: [...gaps] };
}

export function renderAll(t: DraftTemplate, people: DraftPerson[], shared: Record<string, string | null | undefined> = {}): RenderedDraft[] {
  return people.map((p) => renderDraft(t, p, shared));
}

export interface CreateCheck {
  ok: boolean;
  /** People with at least one gap. */
  gapped: { personId: string; gaps: string[] }[];
}

/**
 * Whether drafts may be created. Any gap blocks, unless the caller accepted gaps. A person with no
 * usable email can never get a draft (there is nobody to address it to), accepted or not.
 */
export function checkCreate(drafts: RenderedDraft[], acceptGaps: boolean): CreateCheck {
  const gapped = drafts.filter((d) => d.gaps.length).map((d) => ({ personId: d.personId, gaps: d.gaps }));
  const noAddress = drafts.some((d) => !d.to);
  return { ok: drafts.length > 0 && !noAddress && (gapped.length === 0 || acceptGaps), gapped };
}

// --------------------------------------------------------------------------- message text

function encodeHeader(value: string): string {
  // Plain ASCII passes through; anything else becomes one RFC 2047 encoded word.
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const bytes = new TextEncoder().encode(value);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `=?UTF-8?B?${btoa(bin)}?=`;
}

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The raw RFC 2822 message Gmail's drafts.create takes, base64url. A draft has no From: Gmail uses the account. */
export function buildRawMessage(to: string, subject: string, body: string): string {
  const lines = [
    `To: ${to}`,
    `Subject: ${encodeHeader(oneLine(subject))}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    body.replace(/\r?\n/g, "\r\n"),
  ];
  return base64Url(new TextEncoder().encode(lines.join("\r\n")));
}

// --------------------------------------------------------------------------- token storage

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function aesKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(`verdanote-gmail-token:${secret}`));
  return await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** AES-GCM with a fresh IV: "v1.<iv>.<ciphertext>". The key comes from the GMAIL_TOKEN_KEY secret. */
export async function encryptToken(plain: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), enc.encode(plain)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

export async function decryptToken(stored: string, secret: string): Promise<string> {
  const [v, iv, ct] = stored.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("bad_token_format");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(secret), unb64(ct));
  return dec.decode(plain);
}

// --------------------------------------------------------------------------- signed state

async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(`verdanote-gmail-state:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text))));
}

/** The OAuth "state": who is connecting, where to send them back and until when, signed so the callback can trust it. */
export async function signState(userId: string, secret: string, nowMs: number, returnPath = "/", ttlMs = 10 * 60_000): Promise<string> {
  const ret = base64Url(enc.encode(returnPath));
  const payload = `${userId}.${nowMs + ttlMs}.${ret}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifyState(state: string, secret: string, nowMs: number): Promise<{ userId: string; returnPath: string } | null> {
  const parts = state.split(".");
  if (parts.length !== 4) return null;
  const [userId, exp, ret, sig] = parts;
  const expected = await hmac(secret, `${userId}.${exp}.${ret}`);
  if (sig.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0 || !(Number(exp) > nowMs)) return null;
  let returnPath = "/";
  try {
    const bin = atob(ret.replace(/-/g, "+").replace(/_/g, "/"));
    const decoded = dec.decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    if (decoded.startsWith("/") && !decoded.startsWith("//")) returnPath = decoded;
  } catch { /* keep "/" */ }
  return { userId, returnPath };
}
