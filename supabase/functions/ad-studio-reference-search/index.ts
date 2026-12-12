import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { type Caller, resolveCaller } from "../_shared/internal-auth.ts";
import { fetchWithTimeout } from "../_shared/fetch-with-timeout.ts";
import { clampInt } from "../_shared/input-limits.ts";
import type { FetchLike } from "../_shared/ad-studio-references.ts";
import { EmbedError, embedText, toVectorLiteral } from "../_shared/embeddings.ts";

// Ad Studio reference search (US-011): find a client's reference images by typing a sentence.
//
// POST { account_id, query, limit?, include_vault? } -> { references: [...], vault: [...] }
//
//   references  rows of ad_studio_references for account_id, most similar first:
//               { id, label, kind, tags, description, storage_path, similarity }
//   vault       only when include_vault is true, else []: Vault items (inspiration_items) whose
//               item_embeddings are closest to the same query vector, with an image to show:
//               { id, title, brand, thumbnail_path, file_path, similarity }
//
// The query is embedded once (OpenRouter, EMBED_MODEL and EMBED_DIMENSIONS in
// _shared/embeddings.ts, the same model and size as the Vault), then both RPCs run with the
// caller's own JWT through the anon key, so the row rules decide what comes back:
// match_ad_studio_references is security invoker over the staff-only table, and match_items reads
// only vault_visible_item_ids(). The service role is used only to resolve the caller.
//
// Gate: a builder or employee login, the same check as ad-studio-generate. Clients, logins with no
// role and the service role get 403 and nothing is embedded or read.

export const MAX_QUERY_CHARS = 300;
export const DEFAULT_LIMIT = 12;
export const MAX_LIMIT = 24;
/** Vault matches below this cosine similarity are left out (vault-search uses 0.4 for longer queries). */
export const VAULT_THRESHOLD = 0.3;

export interface ReferenceMatch {
  id: string;
  label: string;
  kind: string;
  tags: string[];
  description: string | null;
  storage_path: string;
  similarity: number;
}

export interface VaultMatch {
  id: string;
  title: string | null;
  brand: string | null;
  thumbnail_path: string | null;
  file_path: string | null;
  similarity: number;
}

export interface Deps {
  resolveCaller?: (req: Request) => Promise<Caller | Response>;
  env?: (name: string) => string | undefined;
  fetch?: FetchLike;
  /** match_ad_studio_references as the caller (authorization is the caller's own header). */
  matchReferences?: (authorization: string, accountId: string, vector: string, limit: number) => Promise<ReferenceMatch[]>;
  /** match_items plus the matched items' fields, as the caller. */
  matchVault?: (authorization: string, vector: string, limit: number) => Promise<VaultMatch[]>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

let service: SupabaseClient | null = null;
function serviceClient(): SupabaseClient {
  if (service) return service;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server misconfigured");
  service = createClient(url, key);
  return service;
}

/** A client that runs as the caller: the anon key plus the caller's Authorization header. */
function callerClient(authorization: string): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anon) throw new Error("Server misconfigured");
  return createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function defaultResolveCaller(req: Request): Promise<Caller | Response> {
  try {
    return await resolveCaller(req, serviceClient());
  } catch {
    return json({ error: "Server misconfigured" }, 500);
  }
}

async function defaultMatchReferences(authorization: string, accountId: string, vector: string, limit: number): Promise<ReferenceMatch[]> {
  const { data, error } = await callerClient(authorization).rpc("match_ad_studio_references", {
    p_account_id: accountId,
    p_query: vector,
    p_limit: limit,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as ReferenceMatch[];
}

async function defaultMatchVault(authorization: string, vector: string, limit: number): Promise<VaultMatch[]> {
  const db = callerClient(authorization);
  const { data: matches, error } = await db.rpc("match_items", {
    query_embedding: vector,
    match_threshold: VAULT_THRESHOLD,
    match_count: limit,
  });
  if (error) throw new Error(error.message);
  const list = (matches ?? []) as Array<{ item_id: string; similarity: number }>;
  if (list.length === 0) return [];
  const { data: items, error: itemsError } = await db
    .from("inspiration_items")
    .select("id, title, brand_name, thumbnail_path, file_path")
    .in("id", list.map((m) => m.item_id));
  if (itemsError) throw new Error(itemsError.message);
  const byId = new Map(
    ((items ?? []) as Array<{ id: string; title: string | null; brand_name: string | null; thumbnail_path: string | null; file_path: string | null }>)
      .map((i) => [i.id, i]),
  );
  const out: VaultMatch[] = [];
  for (const m of list) {
    const item = byId.get(m.item_id);
    if (!item) continue;
    out.push({
      id: item.id,
      title: item.title,
      brand: item.brand_name,
      thumbnail_path: item.thumbnail_path,
      file_path: item.file_path,
      similarity: m.similarity,
    });
  }
  return out;
}

const IMAGE_FILE = /\.(png|jpe?g|webp)$/i;

/** True when a Vault item has a picture to show: a thumbnail, or a file that is an image. */
export function hasVaultImage(item: Pick<VaultMatch, "thumbnail_path" | "file_path">): boolean {
  return !!item.thumbnail_path || (!!item.file_path && IMAGE_FILE.test(item.file_path));
}

function isStaffLogin(caller: Caller): caller is Extract<Caller, { kind: "user" }> {
  if (caller.kind !== "user") return false;
  return caller.roles.includes("builder") || caller.roles.includes("employee");
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const caller = await (deps.resolveCaller ?? defaultResolveCaller)(req);
  if (caller instanceof Response) return caller;
  if (!isStaffLogin(caller)) return json({ error: "Forbidden: staff only" }, 403);
  const authorization = req.headers.get("Authorization") ?? "";

  let body: { account_id?: unknown; query?: unknown; limit?: unknown; include_vault?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 10_000) return json({ error: "Body too large" }, 413);
    body = JSON.parse(raw);
    if (!body || typeof body !== "object") throw new Error("not an object");
  } catch {
    return json({ error: "Body must be JSON: { account_id, query }" }, 400);
  }
  const accountId = typeof body.account_id === "string" ? body.account_id.trim() : "";
  if (!accountId || accountId.length > 100 || accountId.includes("/")) return json({ error: "account_id is required" }, 400);
  const query = typeof body.query === "string" ? body.query.replace(/\s+/g, " ").trim() : "";
  if (!query) return json({ error: "Type what you are looking for." }, 400);
  if (query.length > MAX_QUERY_CHARS) return json({ error: `Keep the search under ${MAX_QUERY_CHARS} characters.` }, 400);
  const limit = clampInt(body.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  const includeVault = body.include_vault === true;

  const env = deps.env ?? ((name: string) => Deno.env.get(name));
  const key = env("OPENROUTER_API_KEY")?.trim() ?? "";
  const fetcher: FetchLike = deps.fetch ?? ((input, init) => fetchWithTimeout(input, init, { timeoutMs: 15_000, retries: 1 }));

  let vector: string;
  try {
    vector = toVectorLiteral(await embedText(fetcher, key, query));
  } catch (e) {
    const message = e instanceof EmbedError ? e.message : "The search could not be run.";
    return json({ error: `Search failed: ${message}` }, key ? 502 : 503);
  }

  let references: ReferenceMatch[];
  let vault: VaultMatch[] = [];
  try {
    const [refs, items] = await Promise.all([
      (deps.matchReferences ?? defaultMatchReferences)(authorization, accountId, vector, limit),
      includeVault ? (deps.matchVault ?? defaultMatchVault)(authorization, vector, limit) : Promise.resolve([] as VaultMatch[]),
    ]);
    references = refs.map((r) => ({
      id: r.id,
      label: r.label,
      kind: r.kind,
      tags: r.tags ?? [],
      description: r.description,
      storage_path: r.storage_path,
      similarity: r.similarity,
    }));
    vault = items.filter(hasVaultImage).map((i) => ({
      id: i.id,
      title: i.title,
      brand: i.brand,
      thumbnail_path: i.thumbnail_path,
      file_path: i.file_path,
      similarity: i.similarity,
    }));
  } catch {
    return json({ error: "Search failed: the library could not be read." }, 500);
  }
  return json({ references, vault });
}

// Tests import the handler with AD_STUDIO_REFERENCE_SEARCH_NO_SERVE set.
if (!Deno.env.get("AD_STUDIO_REFERENCE_SEARCH_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
