import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { type Caller, resolveCaller } from "../_shared/internal-auth.ts";
import type { FetchLike } from "../_shared/meeting-recaps.ts";
import { DEFAULT_PROP_MODEL, draftPropList, type DraftProp, PropModelError, type PropSource } from "../_shared/prop-list.ts";

// generate-prop-list (US-015): drafts a call sheet's prop checklist from each linked asset's
// brief (ClickUp, as on the brief link page) and the script typed on the sheet.
//
// POST { call_sheet_id, replace_edited? } -> { items }
//   - 409 { error: "has_edits", count } when the sheet already has props a person added, changed,
//     sourced, checked or linked, unless replace_edited is true. The page asks first.
//   - 422 { error: "no_assets" } when the shoot has no linked assets (nothing to read).
//   - On success every prop of the sheet is replaced by the new draft (origin 'ai', no sourcing,
//     unchecked, unlinked). People set sourcing and "have it" afterwards.
//
// Fails closed: without ANTHROPIC_API_KEY it answers 503 and makes no request and no read.
// Gate: a builder or employee login (Chloe, Mariah and the rest of staff). Clients, logins with
// no role and the service role get 403.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SheetForProps {
  revoked: boolean;
  sources: PropSource[];
  revision: string;
  shootId: string;
  /** Props a person added or changed, sourced, checked or linked. */
  editedCount: number;
}

export interface PropStore {
  load(callSheetId: string): Promise<SheetForProps | null>;
  replace(callSheetId: string, props: DraftProp[], snapshot: { revision: string; shootId: string }, actor: string): Promise<"saved" | "stale" | "forbidden">;
}

export interface Deps {
  resolveCaller?: (req: Request) => Promise<Caller | Response>;
  env?: (name: string) => string | undefined;
  fetch?: FetchLike;
  store?: PropStore;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function defaultResolveCaller(req: Request): Promise<Caller | Response> {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "Server misconfigured" }, 500);
  return await resolveCaller(req, createClient(url, key));
}

const isStaffLogin = (c: Caller) => c.kind === "user" && (c.roles.includes("builder") || c.roles.includes("employee"));

interface Row {
  [k: string]: unknown;
}

function databaseStore(env: (name: string) => string | undefined): PropStore {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server misconfigured");
  const sb = createClient(url, key);
  return {
    async load(id) {
      const sheet = await sb.from("call_sheets").select("id, shoot_id, revoked").eq("id", id).maybeSingle();
      if (sheet.error) throw new Error(`call_sheets: ${sheet.error.message}`);
      if (!sheet.data) return null;
      const [assets, scripts, checklist] = await Promise.all([
        sb.from("shoot_assets").select("id, clickup_task_id, asset_name, position, created_at").eq("shoot_id", sheet.data.shoot_id).order("position"),
        sb.from("call_sheet_scripts").select("shoot_asset_id, body").eq("call_sheet_id", id),
        sb.rpc("call_sheet_checklist_state", { p_sheet: id, p_kind: "props" }),
      ]);
      for (const r of [assets, scripts, checklist]) if (r.error) throw new Error(r.error.message);
      const taskIds = (assets.data as Row[]).map((a) => String(a.clickup_task_id));
      const briefs = taskIds.length
        ? await sb.from("os_tasks").select("clickup_task_id, description_markdown, brief, description").in("clickup_task_id", taskIds)
        : { data: [] as Row[], error: null };
      if (briefs.error) throw new Error(`os_tasks: ${briefs.error.message}`);
      const briefBy = new Map((briefs.data as Row[]).map((b) => [
        String(b.clickup_task_id),
        [b.description_markdown, b.brief, b.description].map((v) => (typeof v === "string" ? v.trim() : "")).find(Boolean) ?? "",
      ]));
      const scriptBy = new Map((scripts.data as Row[]).map((s) => [String(s.shoot_asset_id), typeof s.body === "string" ? s.body : ""]));
      return {
        revoked: sheet.data.revoked === true,
        sources: (assets.data as Row[]).map((a) => ({
          id: String(a.id),
          name: typeof a.asset_name === "string" && a.asset_name.trim() ? a.asset_name.trim() : "Untitled asset",
          brief: briefBy.get(String(a.clickup_task_id)) ?? "",
          script: scriptBy.get(String(a.id)) ?? "",
        })),
        revision: checklist.data.revision,
        shootId: sheet.data.shoot_id,
        editedCount: checklist.data.editedCount,
      };
    },
    async replace(id, list, snapshot, actor) {
      const result = await sb.rpc("replace_call_sheet_checklist", {
        p_sheet: id, p_shoot: snapshot.shootId, p_kind: "props", p_revision: snapshot.revision, p_items: list,
        p_actor: actor, p_automatic: false,
      });
      if (result.error) throw new Error(result.error.message);
      if (result.data !== "saved" && result.data !== "stale" && result.data !== "forbidden") {
        throw new Error("Unexpected checklist replacement result");
      }
      return result.data;
    },
  };
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const caller = await (deps.resolveCaller ?? defaultResolveCaller)(req);
  if (caller instanceof Response) return caller;
  if (caller.kind !== "user" || !isStaffLogin(caller)) return json({ error: "Forbidden: staff only" }, 403);

  let body: { call_sheet_id?: unknown; replace_edited?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Body must be JSON: { call_sheet_id, replace_edited? }" }, 400);
  }
  const id = typeof body.call_sheet_id === "string" ? body.call_sheet_id.trim() : "";
  if (!UUID.test(id)) return json({ error: "call_sheet_id must be a uuid" }, 400);
  const replaceEdited = body.replace_edited === true;

  const env = deps.env ?? ((name: string) => Deno.env.get(name));
  const apiKey = env("ANTHROPIC_API_KEY")?.trim();
  if (!apiKey) return json({ error: "The prop model is not connected in this environment: ANTHROPIC_API_KEY is not set." }, 503);
  const model = env("ANTHROPIC_PROP_MODEL")?.trim() || DEFAULT_PROP_MODEL;

  let store: PropStore;
  let sheet: SheetForProps | null;
  try {
    store = deps.store ?? databaseStore(env);
    sheet = await store.load(id);
  } catch (error) {
    console.error("generate-prop-list:", error instanceof Error ? error.message : error);
    return json({ error: "The call sheet could not be read." }, 500);
  }
  if (!sheet) return json({ error: "Call sheet not found" }, 404);
  if (sheet.revoked) return json({ error: "This call sheet's link is revoked. Restore it first." }, 409);
  if (!sheet.sources.length) return json({ error: "no_assets", message: "Link the shoot's assets on the Production calendar first." }, 422);
  if (!sheet.sources.some((s) => s.brief.trim() || s.script.trim())) {
    return json({ error: "no_text", message: "None of the linked assets has a brief or a script yet." }, 422);
  }
  if (sheet.editedCount > 0 && !replaceEdited) return json({ error: "has_edits", count: sheet.editedCount }, 409);

  let props: DraftProp[];
  try {
    props = await draftPropList({ apiKey, model, sources: sheet.sources, fetch: deps.fetch });
  } catch (error) {
    if (error instanceof PropModelError && error.code === "auth_failed") return json({ error: "The model provider rejected ANTHROPIC_API_KEY." }, 503);
    const code = error instanceof PropModelError ? error.code : "provider_error";
    return json({ error: `The prop list could not be drafted (${code.replace(/_/g, " ")}). Nothing was changed.` }, 502);
  }

  try {
    const outcome = await store.replace(id, props, sheet, caller.userId);
    if (outcome === "forbidden") return json({ error: "Forbidden: staff only" }, 403);
    if (outcome === "stale") {
      return json({ error: "stale_checklist", message: "The prop checklist or call sheet changed while drafting. Try again." }, 409);
    }
  } catch (error) {
    console.error("generate-prop-list save:", error instanceof Error ? error.message : error);
    return json({ error: "The prop list could not be saved." }, 500);
  }
  return json({ items: props.length, model });
}

// Tests import the handler with GENERATE_PROP_LIST_NO_SERVE set.
if (!Deno.env.get("GENERATE_PROP_LIST_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
