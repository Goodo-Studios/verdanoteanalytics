// A small Gmail client for gmail-drafts (US-054). It can make a draft and nothing else: there is
// no send, no read of mail and no delete in this file. Google has no scope that is drafts only;
// gmail.compose is the narrowest one that lets an app create a draft, so the guarantee that
// Verdanote never sends lives here, in what this client is able to call. fetch is injectable so
// tests never reach Google.
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const DRAFTS = "https://gmail.googleapis.com/gmail/v1/users/me/drafts";
const PROFILE = "https://gmail.googleapis.com/gmail/v1/users/me/profile";

export class GmailError extends Error {
  constructor(public step: string, public status: number) {
    super(`Gmail ${step} failed (${status})`);
  }
}

export interface GmailOAuth {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function consentUrl(cfg: GmailOAuth, state: string, loginHint?: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  if (loginHint) q.set("login_hint", loginHint);
  return `${AUTH}?${q.toString()}`;
}

async function tokenCall(cfg: GmailOAuth, params: Record<string, string>, fetchFn: Fetch, step: string): Promise<Record<string, unknown>> {
  const res = await fetchFn(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }).toString(),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new GmailError(step, res.status);
  }
  const j = await res.json();
  if (!j || typeof j !== "object") throw new GmailError(step, 502);
  return j as Record<string, unknown>;
}

/** Trade the one-time code from the consent screen for a refresh token. */
export async function exchangeCode(cfg: GmailOAuth, code: string, fetchFn: Fetch = fetch): Promise<{ refreshToken: string; accessToken: string }> {
  const j = await tokenCall(cfg, { code, grant_type: "authorization_code", redirect_uri: cfg.redirectUri }, fetchFn, "connect");
  if (typeof j.refresh_token !== "string" || typeof j.access_token !== "string") throw new GmailError("connect", 502);
  return { refreshToken: j.refresh_token, accessToken: j.access_token };
}

export async function refreshAccessToken(cfg: GmailOAuth, refreshToken: string, fetchFn: Fetch = fetch): Promise<string> {
  const j = await tokenCall(cfg, { refresh_token: refreshToken, grant_type: "refresh_token" }, fetchFn, "sign-in");
  if (typeof j.access_token !== "string") throw new GmailError("sign-in", 502);
  return j.access_token;
}

export async function accountEmail(accessToken: string, fetchFn: Fetch = fetch): Promise<string> {
  const res = await fetchFn(PROFILE, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    await res.body?.cancel();
    throw new GmailError("profile", res.status);
  }
  const j = await res.json();
  if (typeof j?.emailAddress !== "string") throw new GmailError("profile", 502);
  return j.emailAddress;
}

/** Creates one draft in the account the token belongs to. Returns the draft and thread ids. */
export async function createDraft(accessToken: string, raw: string, fetchFn: Fetch = fetch): Promise<{ draftId: string; threadId: string | null }> {
  const res = await fetchFn(DRAFTS, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { raw } }),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new GmailError("create-draft", res.status);
  }
  const j = await res.json();
  if (typeof j?.id !== "string") throw new GmailError("create-draft", 502);
  return { draftId: j.id, threadId: typeof j?.message?.threadId === "string" ? j.message.threadId : null };
}
