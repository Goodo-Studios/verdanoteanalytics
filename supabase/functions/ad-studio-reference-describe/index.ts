import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { type Caller, resolveCaller } from "../_shared/internal-auth.ts";
import { fetchWithTimeout } from "../_shared/fetch-with-timeout.ts";
import {
  type Described,
  DescribeError,
  describeImage,
  type FetchLike,
  MAX_IMAGE_BYTES,
  mergeTags,
  REFERENCES_BUCKET,
  sniffImageType,
} from "../_shared/ad-studio-references.ts";

// Ad Studio reference library (US-010): describe one saved reference image.
//
// POST { reference_id } -> { id, description, tags }
//
// Reads the image from the private brand-assets bucket on the server (the browser never sends
// image bytes here), asks Gemini flash for a one or two sentence description and 3 to 8 lowercase
// tags, and saves both on the ad_studio_references row (tags are added to any staff already set).
// When Gemini fails the row is left as it was (description stays null) and the reply is a 502 with
// a readable error; the upload itself already succeeded.
//
// One image per call. The model is DESCRIBE_MODEL in _shared/ad-studio-references.ts. Memory: the
// stored file is held once, and its base64 is written straight into the request body buffer (no
// base64 string, no JSON copy), so even a 10 MB image stays well inside the worker limit.
//
// Gate: a builder or employee login, the same check as ad-studio-generate. Clients, logins with no
// role and the service role get 403 and nothing is read or sent.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReferenceRow {
  id: string;
  account_id: string;
  storage_path: string;
  tags: string[] | null;
}

export interface Deps {
  resolveCaller?: (req: Request) => Promise<Caller | Response>;
  env?: (name: string) => string | undefined;
  fetch?: FetchLike;
  loadReference?: (id: string) => Promise<ReferenceRow | null>;
  download?: (path: string) => Promise<Uint8Array>;
  save?: (id: string, described: Described) => Promise<void>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

let client: SupabaseClient | null = null;
function serviceClient(): SupabaseClient {
  if (client) return client;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server misconfigured");
  client = createClient(url, key);
  return client;
}

async function defaultResolveCaller(req: Request): Promise<Caller | Response> {
  try {
    return await resolveCaller(req, serviceClient());
  } catch {
    return json({ error: "Server misconfigured" }, 500);
  }
}

async function defaultLoadReference(id: string): Promise<ReferenceRow | null> {
  const { data, error } = await serviceClient()
    .from("ad_studio_references")
    .select("id, account_id, storage_path, tags")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as ReferenceRow | null;
}

async function defaultDownload(path: string): Promise<Uint8Array> {
  const { data, error } = await serviceClient().storage.from(REFERENCES_BUCKET).download(path);
  if (error || !data) throw new Error(error?.message ?? "no file");
  return new Uint8Array(await data.arrayBuffer());
}

async function defaultSave(id: string, described: Described): Promise<void> {
  const { error } = await serviceClient()
    .from("ad_studio_references")
    .update({ description: described.description, tags: described.tags })
    .eq("id", id);
  if (error) throw new Error(error.message);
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

  let body: { reference_id?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 10_000) return json({ error: "Body too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Body must be JSON: { reference_id }" }, 400);
  }
  const id = typeof body?.reference_id === "string" && UUID.test(body.reference_id) ? body.reference_id.toLowerCase() : null;
  if (!id) return json({ error: "reference_id must be a reference id" }, 400);

  let row: ReferenceRow | null;
  try {
    row = await (deps.loadReference ?? defaultLoadReference)(id);
  } catch {
    return json({ error: "The reference could not be read." }, 500);
  }
  if (!row) return json({ error: "No such reference" }, 404);

  let bytes: Uint8Array;
  try {
    bytes = await (deps.download ?? defaultDownload)(row.storage_path);
  } catch {
    return json({ error: "The image file could not be read from storage." }, 500);
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) return json({ error: "The image is larger than 10 MB." }, 413);
  const type = sniffImageType(bytes);
  if (!type) return json({ error: "The file is not a png, jpeg or webp image." }, 415);

  const env = deps.env ?? ((name: string) => Deno.env.get(name));
  const key = env("GEMINI_API_KEY")?.trim() ?? "";
  const fetcher: FetchLike = deps.fetch ?? ((input, init) => fetchWithTimeout(input, init, { timeoutMs: 45_000, retries: 1 }));

  let described: Described;
  try {
    described = await describeImage(fetcher, key, bytes, type);
  } catch (e) {
    const message = e instanceof DescribeError ? e.message : "Describing the image failed.";
    return json({ error: `Could not describe the image: ${message}` }, key ? 502 : 503);
  }

  const tags = mergeTags(row.tags, described.tags);
  try {
    await (deps.save ?? defaultSave)(row.id, { description: described.description, tags });
  } catch {
    return json({ error: "The description could not be saved." }, 500);
  }
  return json({ id: row.id, description: described.description, tags });
}

// Tests import the handler with AD_STUDIO_REFERENCE_DESCRIBE_NO_SERVE set.
if (!Deno.env.get("AD_STUDIO_REFERENCE_DESCRIBE_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
