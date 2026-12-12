import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { type Caller, resolveCaller } from "../_shared/internal-auth.ts";
import { fetchWithTimeout } from "../_shared/fetch-with-timeout.ts";
import { DESCRIBE_MODEL, readCapped } from "../_shared/ad-studio-references.ts";
import { type LibraryRow, resolveStoredRefs, StoredRefError, type VaultRow } from "./stored-refs.ts";

// Ad Studio generation (project verdanote-ad-studio, US-004).
//
// POST { account_id, kind, model, aspect_ratio?, run_id?, request } -> the Gemini generateContent reply.
// run_id groups the calls of one Generate click, so usage counts one generation per click.
//
// The Ad Studio editor builds the same generateContent bodies the original Ad Studio app sent from
// the browser (image generation, layer split, text recognition). This function adds the company
// Gemini key from the GEMINI_API_KEY secret and forwards the body to Gemini, so the key never
// reaches the browser. Every call, success or failure, writes one row to ad_studio_generations.
//
// Gate: a builder or employee login. Clients, logins with no role and the service role get 403
// and nothing is sent to Gemini.
//
// The key is never put in a response or a log line: Gemini errors are passed through with the key
// scrubbed out, in case an upstream message ever echoes it.
//
// Stored references (US-012): a part of request.contents may be { storedRef: { source, id } }
// naming a Vault item or a library image by row id instead of carrying base64. The server checks
// the caller may use that row, downloads the file with the service role, checks it is an image and
// sends it to Gemini as inlineData, like an uploaded reference (see stored-refs.ts). So Vault and
// library picks no longer count against the request body. At most 8 stored references per call.

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
export const IMAGE_MODEL = "gemini-nano-banana-3";
export const BRIEF_MODEL = DESCRIBE_MODEL;
export const ALLOWED_MODELS = new Set([IMAGE_MODEL, "gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.0-flash"]);
export const KINDS = new Set(["generate", "layers", "recognize", "rewrite"]);
export const ASPECTS = new Set(["1:1", "4:5", "9:16"]);
// Uploaded reference images arrive base64 inside the body; keep the request well under the 256 MB
// edge limit. Stored references are resolved on the server and do not count here.
export const MAX_BODY_BYTES = 30 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface GenerationLog {
  account_id: string | null;
  user_id: string;
  kind: string;
  model: string;
  aspect_ratio: string | null;
  run_id: string | null;
  brief_id?: string;
  success: boolean;
  error: string | null;
  duration_ms: number;
}

export interface Deps {
  resolveCaller?: (req: Request) => Promise<Caller | Response>;
  env?: (name: string) => string | undefined;
  fetch?: FetchLike;
  log?: (row: GenerationLog) => Promise<void>;
  accountExists?: (id: string) => Promise<boolean>;
  canUseBrief?: (authorization: string, briefId: string, accountId: string) => Promise<boolean>;
  now?: () => number;
  /** A Vault row read with the caller's own Authorization header, so the row rules decide. */
  loadVaultItem?: (authorization: string, id: string) => Promise<VaultRow | null>;
  /** A library row (service role). */
  loadLibraryRow?: (id: string) => Promise<LibraryRow | null>;
  /** A stored file's bytes (service role); null when missing. */
  download?: (bucket: string, path: string, maxBytes: number) => Promise<Uint8Array | null>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function serviceClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server misconfigured");
  return createClient(url, key);
}

async function defaultResolveCaller(req: Request): Promise<Caller | Response> {
  try {
    return await resolveCaller(req, serviceClient());
  } catch {
    return json({ error: "Server misconfigured" }, 500);
  }
}

async function defaultLog(row: GenerationLog): Promise<void> {
  const { error } = await serviceClient().from("ad_studio_generations").insert(row);
  if (error) console.error("ad-studio-generate: could not log the generation:", error.message);
}

async function defaultAccountExists(id: string): Promise<boolean> {
  const { data, error } = await serviceClient().from("ad_accounts").select("id").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

/** A client that runs as the caller: the anon key plus the caller's Authorization header. */
function callerClient(authorization: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anon) throw new Error("Server misconfigured");
  return createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function defaultCanUseBrief(authorization: string, briefId: string, accountId: string): Promise<boolean> {
  const { data, error } = await callerClient(authorization).from("briefs").select("id")
    .eq("id", briefId).eq("account_id", accountId).not("vault_item_id", "is", null).maybeSingle();
  if (error) throw error;
  return !!data;
}

async function defaultLoadVaultItem(authorization: string, id: string): Promise<VaultRow | null> {
  const { data, error } = await callerClient(authorization)
    .from("inspiration_items")
    .select("id, thumbnail_path, file_path, thumbnail_url")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as VaultRow | null) ?? null;
}

async function defaultLoadLibraryRow(id: string): Promise<LibraryRow | null> {
  const { data, error } = await serviceClient()
    .from("ad_studio_references")
    .select("id, account_id, storage_path")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as LibraryRow | null) ?? null;
}

/** Download a stored file with the service role, reading at most maxBytes. */
async function defaultDownload(bucket: string, path: string, maxBytes: number): Promise<Uint8Array | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server misconfigured");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const res = await fetchWithTimeout(
    `${url}/storage/v1/object/authenticated/${bucket}/${encoded}`,
    { method: "GET", headers: { Authorization: `Bearer ${key}`, apikey: key } },
    { timeoutMs: 30_000, retries: 1 },
  );
  if (res.status === 400 || res.status === 404) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`storage answered ${res.status}`);
  }
  return await readCapped(res, maxBytes);
}

function isStaffLogin(caller: Caller): caller is Extract<Caller, { kind: "user" }> {
  if (caller.kind !== "user") return false;
  return caller.roles.includes("builder") || caller.roles.includes("employee");
}

export function scrub(text: string, key: string): string {
  return key ? text.split(key).join("[key]") : text;
}

interface Body {
  account_id?: unknown;
  kind?: unknown;
  model?: unknown;
  aspect_ratio?: unknown;
  run_id?: unknown;
  brief_id?: unknown;
  request?: unknown;
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const caller = await (deps.resolveCaller ?? defaultResolveCaller)(req);
  if (caller instanceof Response) return caller;
  if (!isStaffLogin(caller)) return json({ error: "Forbidden: staff only" }, 403);

  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return json({ error: "The request is too large. Use smaller reference images." }, 413);

  let body: Body;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: "The request is too large. Use smaller reference images." }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Body must be JSON: { account_id, kind, model, aspect_ratio, request }" }, 400);
  }

  const accountId = typeof body.account_id === "string" && body.account_id.trim() ? body.account_id.trim() : null;
  const kind = typeof body.kind === "string" ? body.kind : "";
  const model = kind === "rewrite" ? BRIEF_MODEL : typeof body.model === "string" ? body.model : "";
  const aspect = typeof body.aspect_ratio === "string" ? body.aspect_ratio : null;
  const runId = typeof body.run_id === "string" && UUID.test(body.run_id) ? body.run_id.toLowerCase() : null;
  const briefId = typeof body.brief_id === "string" && UUID.test(body.brief_id) ? body.brief_id.toLowerCase() : null;
  const request = body.request as { contents?: unknown } | undefined;

  if (!KINDS.has(kind)) return json({ error: "kind must be generate, layers, recognize or rewrite" }, 400);
  if (body.brief_id != null && (!briefId || !accountId || kind === "rewrite")) {
    return json({ error: "A generation brief must be linked to the selected client" }, 400);
  }
  if (kind === "rewrite" && !accountId) return json({ error: "Choose a client for this brief" }, 400);
  if (kind !== "rewrite" && !ALLOWED_MODELS.has(model)) return json({ error: `Model not allowed: ${model.slice(0, 60)}` }, 400);
  if (aspect !== null && !ASPECTS.has(aspect)) return json({ error: "aspect_ratio must be 1:1, 4:5 or 9:16" }, 400);
  if (!request || typeof request !== "object" || !Array.isArray(request.contents) || request.contents.length === 0) {
    return json({ error: "request must be a Gemini generateContent body with contents" }, 400);
  }

  if (accountId) {
    try {
      if (!(await (deps.accountExists ?? defaultAccountExists)(accountId))) return json({ error: "Unknown client account" }, 400);
    } catch {
      return json({ error: "The client account could not be checked." }, 500);
    }
  }
  const authorization = req.headers.get("Authorization") ?? "";
  if (briefId && accountId) {
    try {
      if (!(await (deps.canUseBrief ?? defaultCanUseBrief)(authorization, briefId, accountId))) {
        return json({ error: "This brief is unavailable for the selected client" }, 400);
      }
    } catch {
      return json({ error: "The saved brief could not be checked." }, 500);
    }
  }

  const env = deps.env ?? ((name: string) => Deno.env.get(name));
  const key = env("GEMINI_API_KEY")?.trim() ?? "";
  const now = deps.now ?? (() => Date.now());
  const started = now();
  const log = deps.log ?? defaultLog;
  const record = (success: boolean, error: string | null) =>
    log({
      account_id: accountId,
      user_id: caller.userId,
      kind,
      model,
      aspect_ratio: aspect,
      run_id: runId,
      ...(briefId ? { brief_id: briefId } : {}),
      success,
      error: error ? scrub(error, key).slice(0, 1000) : null,
      duration_ms: Math.max(0, now() - started),
    }).catch((e) => console.error("ad-studio-generate: log failed:", e instanceof Error ? e.message : e));

  if (!key) {
    await record(false, "GEMINI_API_KEY is not set");
    return json({ error: "Ad Studio is not set up on this server yet (no Gemini key)." }, 503);
  }

  // Stored references: checked and loaded here, replaced with inlineData before anything is sent.
  try {
    await resolveStoredRefs(request, accountId, {
      loadVaultItem: (id) => (deps.loadVaultItem ?? defaultLoadVaultItem)(authorization, id),
      loadLibraryRow: deps.loadLibraryRow ?? defaultLoadLibraryRow,
      download: deps.download ?? defaultDownload,
    });
  } catch (e) {
    if (e instanceof StoredRefError) return json({ error: e.message }, e.status);
    return json({ error: "The saved references could not be loaded." }, 500);
  }

  const fetcher: FetchLike = deps.fetch ??
    ((input, init) => fetchWithTimeout(input, init, { timeoutMs: 140_000, retries: 0 }));
  let res: Response;
  try {
    res = await fetcher(`${GEMINI_BASE}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(request),
    });
  } catch (error) {
    const msg = scrub(error instanceof Error ? error.message : String(error), key);
    await record(false, `network: ${msg}`);
    return json({ error: "Gemini could not be reached. Try again." }, 502);
  }

  const text = await res.text();
  if (!res.ok) {
    let message = `Gemini answered ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    } catch { /* not JSON */ }
    message = scrub(message, key);
    await record(false, `${res.status}: ${message}`);
    // Pass Gemini's status through for 400s so the editor can retry with another config, as the
    // original app did; everything else is a 502.
    return json({ error: message, upstream_status: res.status }, res.status === 400 ? 400 : 502);
  }

  await record(true, null);
  return new Response(scrub(text, key), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

// Tests import the handler with AD_STUDIO_GENERATE_NO_SERVE set.
if (!Deno.env.get("AD_STUDIO_GENERATE_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
