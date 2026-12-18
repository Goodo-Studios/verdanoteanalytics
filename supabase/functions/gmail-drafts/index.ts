// gmail-drafts (US-054): one Gmail draft per person, in the signed-in staff member's own Gmail.
// Nothing here sends mail; _shared/gmail-client.ts has no send call.
//
//   GET  ?code&state                 the Google consent screen sends the browser back here; the
//                                    refresh token is stored encrypted and the browser goes back
//                                    to the app.
//   POST { action: "status" }        { configured, connected, email }
//   POST { action: "auth_url", return_path }   the Google consent URL for the caller
//   POST { action: "disconnect" }    forget the caller's connection
//   POST { action: "preview", ... }  the rendered drafts with their gaps; nothing is created
//   POST { action: "create", ... }   create the drafts (blocked while gaps remain unless
//                                    accept_gaps is true); logs each draft, and for kind
//                                    "availability" logs "availability asked" per actor
//
// preview and create take: kind ("availability" | "talent_call_sheet"), template_id, an optional
// edited template { subject, body } (the one edit before creating), shared merge values
// { client, tentative_date, call_window, filters }, and the people: actor_ids, or call_sheet_id for
// every talent person on a call sheet. shoot_id / client_slug say what the ask is for.
//
// Secrets: GOOGLE_GMAIL_CLIENT_ID, GOOGLE_GMAIL_CLIENT_SECRET (the OAuth app), GMAIL_TOKEN_KEY
// (encrypts stored refresh tokens). Missing any: { configured: false, missing: [names] }.
// Tokens are never returned, printed or logged.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { resolveCaller } from "../_shared/internal-auth.ts";
import {
  checkCreate,
  buildRawMessage,
  decryptToken,
  encryptToken,
  renderAll,
  signState,
  verifyState,
  type DraftPerson,
  type RenderedDraft,
} from "../_shared/draft-engine.ts";
import { GmailError, accountEmail, consentUrl, createDraft, exchangeCode, refreshAccessToken, type Fetch } from "../_shared/gmail-client.ts";
import { DEFAULT_SITE_URL } from "../_shared/shoot-calendar.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PEOPLE = 100;
const SECRET_NAMES = ["GOOGLE_GMAIL_CLIENT_ID", "GOOGLE_GMAIL_CLIENT_SECRET", "GMAIL_TOKEN_KEY"] as const;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

export interface TemplateRow {
  id: string;
  kind: string;
  subject: string;
  body: string;
}

export interface SheetTalent {
  shootId: string | null;
  clientSlug: string | null;
  shared: Record<string, string | null>;
  people: DraftPerson[];
}

export interface LogRow {
  created_by: string;
  template_id: string | null;
  kind: string;
  person_type: "actor" | "talent";
  person_id: string;
  shoot_id: string | null;
  to_email: string;
  subject: string;
  gmail_draft_id: string;
  gmail_thread_id: string | null;
}

/** The database reads and writes this function makes. Tests pass a stand-in. */
export interface DraftStore {
  loadTemplate(id: string): Promise<TemplateRow | null>;
  loadActors(ids: string[]): Promise<{ id: string; name: string; email: string | null }[]>;
  loadSheetTalent(callSheetId: string): Promise<SheetTalent | null>;
  senderName(userId: string): Promise<string | null>;
  getConnection(userId: string): Promise<{ email: string; refresh_token_enc: string } | null>;
  saveConnection(userId: string, email: string, enc: string): Promise<void>;
  deleteConnection(userId: string): Promise<void>;
  logDraft(row: LogRow): Promise<string>;
  logAsk(row: { actor_id: string; shoot_id: string | null; client_slug: string | null; tentative_date: string | null; draft_log_id: string; asked_by: string }): Promise<void>;
}

export interface Deps {
  env?: (name: string) => string | undefined;
  store?: DraftStore;
  fetch?: Fetch;
  now?: () => number;
  /** A caller (or a Response to return). Tests skip the real sign-in. */
  authorize?: (req: Request) => Promise<{ userId: string } | Response>;
}

// --------------------------------------------------------------------------- real store

type QueryResult = { data: unknown; error: { message: string } | null };
// deno-lint-ignore no-explicit-any
type Sb = any;

export function supabaseStore(sb: Sb): DraftStore {
  const must = (r: QueryResult, what: string) => {
    if (r.error) throw new Error(`${what}: ${r.error.message}`);
    return r.data;
  };
  return {
    async loadTemplate(id) {
      const r = await sb.from("email_templates").select("id, kind, subject, body").eq("id", id).maybeSingle();
      return (must(r, "template") as TemplateRow | null) ?? null;
    },
    async loadActors(ids) {
      const r = await sb.from("actors").select("id, name, email").in("id", ids);
      return (must(r, "actors") as { id: string; name: string; email: string | null }[]) ?? [];
    },
    async loadSheetTalent(callSheetId) {
      const r = await sb
        .from("call_sheets")
        .select("id, call_time, shoots(id, client_slug, shoot_date, clients(name))")
        .eq("id", callSheetId)
        .maybeSingle();
      const sheet = must(r, "call sheet") as
        | { call_time: string | null; shoots: { id: string; client_slug: string; shoot_date: string; clients: { name: string | null } | null } | null }
        | null;
      if (!sheet?.shoots) return null;
      const t = await sb
        .from("call_sheet_talent_entries")
        .select("actor_assignment_id, call_time, actor_assignments(actor_id, actors(id, name, email))")
        .eq("call_sheet_id", callSheetId);
      const rows = (must(t, "talent") as {
        actor_assignment_id: string;
        call_time: string | null;
        actor_assignments: { actors: { id: string; name: string; email: string | null } | null } | null;
      }[]) ?? [];
      const shoot = sheet.shoots;
      const people: DraftPerson[] = [];
      for (const row of rows) {
        const a = row.actor_assignments?.actors;
        if (!a) continue;
        people.push({
          id: a.id,
          name: a.name,
          email: a.email,
          fields: { call_time: (row.call_time ?? sheet.call_time)?.slice(0, 5) ?? null },
        });
      }
      return {
        shootId: shoot.id,
        clientSlug: shoot.client_slug,
        shared: { client: shoot.clients?.name ?? shoot.client_slug, shoot_date: String(shoot.shoot_date).slice(0, 10) },
        people,
      };
    },
    async senderName(userId) {
      const r = await sb.from("app_users").select("name").eq("auth_user_id", userId).maybeSingle();
      return ((must(r, "sender") as { name: string | null } | null)?.name ?? null);
    },
    async getConnection(userId) {
      const r = await sb.from("gmail_connections").select("email, refresh_token_enc").eq("user_id", userId).maybeSingle();
      return (must(r, "connection") as { email: string; refresh_token_enc: string } | null) ?? null;
    },
    async saveConnection(userId, email, enc) {
      must(await sb.from("gmail_connections").upsert({ user_id: userId, email, refresh_token_enc: enc, connected_at: new Date().toISOString() }), "save connection");
    },
    async deleteConnection(userId) {
      must(await sb.from("gmail_connections").delete().eq("user_id", userId), "delete connection");
    },
    async logDraft(row) {
      const r = await sb.from("email_draft_log").insert(row).select("id").maybeSingle();
      const data = must(r, "log draft") as { id: string } | null;
      if (!data) throw new Error("log draft: no row");
      return data.id;
    },
    async logAsk(row) {
      must(await sb.from("actor_availability_asks").insert(row), "log ask");
    },
  };
}

// --------------------------------------------------------------------------- helpers

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

function missingSecrets(env: (n: string) => string | undefined): string[] {
  return SECRET_NAMES.filter((n) => !(env(n) ?? "").trim());
}

function oauthConfig(env: (n: string) => string | undefined) {
  return {
    clientId: env("GOOGLE_GMAIL_CLIENT_ID")!.trim(),
    clientSecret: env("GOOGLE_GMAIL_CLIENT_SECRET")!.trim(),
    redirectUri: `${(env("SUPABASE_URL") ?? "").replace(/\/$/, "")}/functions/v1/gmail-drafts`,
  };
}

const str = (v: unknown, max = 2000): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null);

function sharedFields(v: unknown): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (/^[a-z][a-z0-9_]*$/i.test(k)) out[k] = str(val);
    }
  }
  return out;
}

interface Resolved {
  drafts: RenderedDraft[];
  template: TemplateRow;
  shootId: string | null;
  clientSlug: string | null;
  tentativeDate: string | null;
  personType: "actor" | "talent";
}

async function resolve(body: Record<string, unknown>, userId: string, store: DraftStore): Promise<Resolved | Response> {
  const kind = body.kind === "talent_call_sheet" ? "talent_call_sheet" : body.kind === "availability" ? "availability" : null;
  if (!kind) return json({ error: "bad_request", detail: "kind" }, 400);
  const templateId = str(body.template_id, 64);
  if (!templateId || !UUID.test(templateId)) return json({ error: "bad_request", detail: "template_id" }, 400);
  const stored = await store.loadTemplate(templateId);
  if (!stored) return json({ error: "not_found", detail: "template" }, 404);
  const edited = body.template && typeof body.template === "object" ? (body.template as Record<string, unknown>) : null;
  const subject = edited ? str(edited.subject, 300) : stored.subject;
  const text = edited ? str(edited.body, 8000) : stored.body;
  if (!subject || !text) return json({ error: "bad_request", detail: "template" }, 400);
  const template: TemplateRow = { ...stored, subject, body: text };

  const shared: Record<string, string | null> = { ...sharedFields(body.shared) };
  const sender = await store.senderName(userId);
  if (sender && !shared.sender_name) shared.sender_name = sender;

  let people: DraftPerson[] = [];
  let shootId = str(body.shoot_id, 64);
  let clientSlug = str(body.client_slug, 120);
  const tentativeDate = shared.tentative_date ?? null;
  let personType: "actor" | "talent" = "actor";

  if (kind === "talent_call_sheet") {
    personType = "talent";
    const sheetId = str(body.call_sheet_id, 64);
    if (!sheetId || !UUID.test(sheetId)) return json({ error: "bad_request", detail: "call_sheet_id" }, 400);
    const sheet = await store.loadSheetTalent(sheetId);
    if (!sheet) return json({ error: "not_found", detail: "call_sheet" }, 404);
    shootId = sheet.shootId;
    clientSlug = sheet.clientSlug;
    for (const [k, v] of Object.entries(sheet.shared)) if (!shared[k]) shared[k] = v;
    people = sheet.people.map((p) => ({ ...p, fields: { first_name: firstName(p.name), ...p.fields } }));
  } else {
    const ids = Array.isArray(body.actor_ids) ? body.actor_ids.filter((x): x is string => typeof x === "string" && UUID.test(x)) : [];
    if (!ids.length) return json({ error: "bad_request", detail: "actor_ids" }, 400);
    if (ids.length > MAX_PEOPLE) return json({ error: "too_many", max: MAX_PEOPLE }, 400);
    const actors = await store.loadActors([...new Set(ids)]);
    const byId = new Map(actors.map((a) => [a.id, a]));
    people = [...new Set(ids)].flatMap((id) => {
      const a = byId.get(id);
      return a ? [{ id: a.id, name: a.name, email: a.email, fields: { first_name: firstName(a.name) } }] : [];
    });
  }
  if (!people.length) return json({ error: "bad_request", detail: "nobody_to_draft" }, 400);
  if (shootId && !UUID.test(shootId)) return json({ error: "bad_request", detail: "shoot_id" }, 400);
  return { drafts: renderAll(template, people, shared), template, shootId, clientSlug, tentativeDate: tentativeDate && /^\d{4}-\d{2}-\d{2}$/.test(tentativeDate) ? tentativeDate : null, personType };
}

// --------------------------------------------------------------------------- handler

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const env = deps.env ?? ((n: string) => Deno.env.get(n));
  const now = deps.now ?? (() => Date.now());
  let client: Sb = null;
  const service = () => (client ??= createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!));
  const store = deps.store ?? supabaseStore(service());
  const siteUrl = ((env("SITE_URL") ?? "").trim() || DEFAULT_SITE_URL).replace(/\/$/, "");
  const missing = missingSecrets(env);

  // The consent screen sends the browser here; no Authorization header, the signed state says who.
  if (req.method === "GET") {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const back = (path: string, flag: string) => new Response(null, { status: 302, headers: { Location: `${siteUrl}${path}${path.includes("?") ? "&" : "?"}gmail=${flag}` } });
    if (missing.length || !state) return back("/", "error");
    const verified = await verifyState(state, env("GMAIL_TOKEN_KEY")!.trim(), now());
    if (!verified) return back("/", "error");
    if (!code || url.searchParams.get("error")) return back(verified.returnPath, "declined");
    try {
      const cfg = oauthConfig(env);
      const tokens = await exchangeCode(cfg, code, deps.fetch);
      const email = await accountEmail(tokens.accessToken, deps.fetch);
      await store.saveConnection(verified.userId, email, await encryptToken(tokens.refreshToken, env("GMAIL_TOKEN_KEY")!.trim()));
      return back(verified.returnPath, "connected");
    } catch (e) {
      console.error("gmail-drafts connect failed:", e instanceof GmailError ? `${e.step} ${e.status}` : "server_error");
      return back(verified.returnPath, "error");
    }
  }

  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const who = deps.authorize
    ? await deps.authorize(req)
    : await (async () => {
      const caller = await resolveCaller(req, service());
      if (caller instanceof Response) return caller;
      // Staff only, and a real person (drafts go to their own Gmail): the service role is refused.
      if (caller.kind !== "user" || !(caller.roles.includes("builder") || caller.roles.includes("employee"))) return json({ error: "Forbidden" }, 403);
      return { userId: caller.userId };
    })();
  if (who instanceof Response) return who;

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const action = body.action;

  try {
    if (action === "status") {
      if (missing.length) return json({ configured: false, missing, connected: false, email: null });
      const c = await store.getConnection(who.userId);
      return json({ configured: true, connected: !!c, email: c?.email ?? null });
    }

    if (action === "auth_url") {
      if (missing.length) return json({ configured: false, missing }, 503);
      const returnPath = typeof body.return_path === "string" && body.return_path.startsWith("/") && !body.return_path.startsWith("//") ? body.return_path.slice(0, 300) : "/";
      const state = await signState(who.userId, env("GMAIL_TOKEN_KEY")!.trim(), now(), returnPath);
      return json({ url: consentUrl(oauthConfig(env), state) });
    }

    if (action === "disconnect") {
      await store.deleteConnection(who.userId);
      return json({ ok: true });
    }

    if (action !== "preview" && action !== "create") return json({ error: "bad_request", detail: "action" }, 400);
    if (missing.length) return json({ configured: false, missing }, 503);

    const resolved = await resolve(body, who.userId, store);
    if (resolved instanceof Response) return resolved;
    const { drafts, template, shootId, clientSlug, tentativeDate, personType } = resolved;
    const acceptGaps = body.accept_gaps === true;
    const check = checkCreate(drafts, acceptGaps);

    if (action === "preview") {
      const connection = await store.getConnection(who.userId);
      return json({ drafts, blocked_by_gaps: check.gapped.length > 0, can_accept_gaps: drafts.every((d) => d.to), connected: !!connection, email: connection?.email ?? null });
    }

    const connection = await store.getConnection(who.userId);
    if (!connection) return json({ error: "not_connected" }, 409);
    if (!check.ok) return json({ error: "gaps", gapped: check.gapped }, 422);

    const key = env("GMAIL_TOKEN_KEY")!.trim();
    let access: string;
    try {
      access = await refreshAccessToken(oauthConfig(env), await decryptToken(connection.refresh_token_enc, key), deps.fetch);
    } catch (e) {
      if (e instanceof GmailError) return json({ error: "google_error", step: e.step, google_status: e.status }, 502);
      return json({ error: "reconnect_needed" }, 409);
    }

    const created: { person_id: string; draft_id: string; thread_id: string | null }[] = [];
    for (const d of drafts) {
      try {
        const made = await createDraft(access, buildRawMessage(d.to!, d.subject, d.body), deps.fetch);
        const logId = await store.logDraft({
          created_by: who.userId,
          template_id: template.id,
          kind: template.kind,
          person_type: personType,
          person_id: d.personId,
          shoot_id: shootId,
          to_email: d.to!,
          subject: d.subject,
          gmail_draft_id: made.draftId,
          gmail_thread_id: made.threadId,
        });
        if (template.kind === "availability") {
          await store.logAsk({ actor_id: d.personId, shoot_id: shootId, client_slug: clientSlug, tentative_date: tentativeDate, draft_log_id: logId, asked_by: who.userId });
        }
        created.push({ person_id: d.personId, draft_id: made.draftId, thread_id: made.threadId });
      } catch (e) {
        // Stop at the first failure: the people already drafted are kept and reported.
        if (e instanceof GmailError) {
          return json({ error: "google_error", step: e.step, google_status: e.status, failed_person_id: d.personId, created }, 502);
        }
        console.error("gmail-drafts log failed:", e instanceof Error ? e.message : "unknown");
        return json({ error: "server_error", failed_person_id: d.personId, created }, 500);
      }
    }
    return json({ status: "ok", created, email: connection.email });
  } catch (e) {
    console.error("gmail-drafts failed:", e instanceof Error ? e.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
}

// Bind only outside tests.
if (!Deno.env.get("GMAIL_DRAFTS_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
