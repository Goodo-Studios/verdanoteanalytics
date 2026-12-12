import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { type Caller, resolveCaller } from "../_shared/internal-auth.ts";
import type { FetchLike } from "../_shared/meeting-recaps.ts";
import { dayLengthMinutes, DEFAULT_GEAR_MODEL, draftGearList, type DraftGear, GearModelError, type GearInput } from "../_shared/gear-list.ts";

// generate-gear-list (US-016): drafts Ricky's gear checklist from a call sheet's shot list (shots,
// shot count, the day's length from the schedule blocks, and the Director and Camera/gear notes).
//
// Staff:  POST { call_sheet_id, replace? } -> { items }
//   - 409 { error: "has_edits", reviewed, count } when the list was reviewed or a person added,
//     changed or packed items, unless replace is true. The page asks first.
//   - 422 { error: "no_shots" } when the sheet has no shots yet.
//   - On success the sheet's gear and its review mark are replaced by the new draft (origin 'ai',
//     unpacked). The battery line is set from the day's length.
// Daily job (service role): POST { auto: true } -> { drafted, failed }
//   - drafts a list for each live call sheet whose shoot is two days out (UTC date), has shots and
//     has no gear yet. It never replaces a list.
//
// Fails closed: without ANTHROPIC_API_KEY it answers 503 and makes no request and no read.
// Gate: a builder or employee login for one sheet; the service role only for { auto: true }.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Sheets one daily run drafts at most, so the job stays inside its time limit. */
export const AUTO_LIMIT = 10;

export interface SheetForGear {
  revoked: boolean;
  input: GearInput;
  revision: string;
  shootId: string;
  itemCount: number;
  /** Items a person added, changed or packed. */
  editedCount: number;
  reviewed: boolean;
}

export interface GearStore {
  load(callSheetId: string): Promise<SheetForGear | null>;
  replace(callSheetId: string, gear: DraftGear[], snapshot: { revision: string; shootId: string }, actor: string | null): Promise<"saved" | "stale" | "forbidden">;
  /** Live call sheets for shoots on `shootDate` that have shots and no gear rows. */
  dueSheets(shootDate: string): Promise<string[]>;
}

export interface Deps {
  resolveCaller?: (req: Request) => Promise<Caller | Response>;
  env?: (name: string) => string | undefined;
  fetch?: FetchLike;
  store?: GearStore;
  now?: () => Date;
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

function databaseStore(env: (name: string) => string | undefined): GearStore {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Server misconfigured");
  const sb = createClient(url, key);
  return {
    async load(id) {
      const sheet = await sb.from("call_sheets").select("id, shoot_id, revoked").eq("id", id).maybeSingle();
      if (sheet.error) throw new Error(`call_sheets: ${sheet.error.message}`);
      if (!sheet.data) return null;
      const [shots, blocks, assets, roles, checklist] = await Promise.all([
        sb.from("call_sheet_shots").select("description, est_minutes, shoot_asset_id, position, lens, support, camera_motion").eq("call_sheet_id", id).order("position"),
        sb.from("shoot_schedule_blocks").select("start_time, end_time").eq("shoot_id", sheet.data.shoot_id),
        sb.from("shoot_assets").select("id, asset_name").eq("shoot_id", sheet.data.shoot_id),
        sb.from("call_sheet_role_notes").select("role, notes").eq("call_sheet_id", id),
        sb.rpc("call_sheet_checklist_state", { p_sheet: id, p_kind: "gear" }),
      ]);
      for (const r of [shots, blocks, assets, roles, checklist]) if (r.error) throw new Error(r.error.message);
      const assetName = new Map((assets.data as Row[]).map((a) => [String(a.id), typeof a.asset_name === "string" ? a.asset_name : null]));
      const notes = (roles.data as Row[]).filter((r) => r.role === "director" || r.role === "camera")
        .map((r) => `${r.role === "camera" ? "Camera/gear" : "Director"}: ${String(r.notes ?? "")}`).join("\n");
      return {
        revoked: sheet.data.revoked === true,
        input: {
          shots: (shots.data as Row[]).map((s) => ({
            description: String(s.description ?? ""),
            est_minutes: typeof s.est_minutes === "number" ? s.est_minutes : null,
            asset: s.shoot_asset_id ? assetName.get(String(s.shoot_asset_id)) ?? null : null,
            lens: typeof s.lens === "string" ? s.lens : null,
            support: typeof s.support === "string" ? s.support : null,
            camera_motion: typeof s.camera_motion === "string" ? s.camera_motion : null,
          })),
          dayMinutes: dayLengthMinutes(blocks.data as { start_time: string; end_time: string }[]),
          notes,
        },
        revision: checklist.data.revision,
        shootId: sheet.data.shoot_id,
        itemCount: checklist.data.count,
        editedCount: checklist.data.editedCount,
        reviewed: checklist.data.reviewed,
      };
    },
    async replace(id, list, snapshot, actor) {
      const result = await sb.rpc("replace_call_sheet_checklist", {
        p_sheet: id, p_shoot: snapshot.shootId, p_kind: "gear", p_revision: snapshot.revision, p_items: list,
        p_actor: actor, p_automatic: actor === null,
      });
      if (result.error) throw new Error(result.error.message);
      if (result.data !== "saved" && result.data !== "stale" && result.data !== "forbidden") {
        throw new Error("Unexpected checklist replacement result");
      }
      return result.data;
    },
    async dueSheets(shootDate) {
      const shoots = await sb.from("shoots").select("id").eq("shoot_date", shootDate);
      if (shoots.error) throw new Error(`shoots: ${shoots.error.message}`);
      const ids = (shoots.data as Row[]).map((s) => String(s.id));
      if (!ids.length) return [];
      const sheets = await sb.from("call_sheets").select("id").in("shoot_id", ids).eq("revoked", false);
      if (sheets.error) throw new Error(`call_sheets: ${sheets.error.message}`);
      const sheetIds = (sheets.data as Row[]).map((s) => String(s.id));
      if (!sheetIds.length) return [];
      const [shots, gear] = await Promise.all([
        sb.from("call_sheet_shots").select("call_sheet_id").in("call_sheet_id", sheetIds),
        sb.from("call_sheet_gear").select("call_sheet_id").in("call_sheet_id", sheetIds),
      ]);
      if (shots.error || gear.error) throw new Error("shots or gear could not be read");
      const withShots = new Set((shots.data as Row[]).map((r) => String(r.call_sheet_id)));
      const withGear = new Set((gear.data as Row[]).map((r) => String(r.call_sheet_id)));
      return sheetIds.filter((s) => withShots.has(s) && !withGear.has(s));
    },
  };
}

/** The UTC date two days after `now`, as YYYY-MM-DD. */
export function twoDaysOut(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 2)).toISOString().slice(0, 10);
}

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const caller = await (deps.resolveCaller ?? defaultResolveCaller)(req);
  if (caller instanceof Response) return caller;

  let body: { call_sheet_id?: unknown; replace?: unknown; auto?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Body must be JSON: { call_sheet_id, replace? } or { auto: true }" }, 400);
  }
  const auto = body.auto === true;
  if (auto ? caller.kind !== "service" : !isStaffLogin(caller)) return json({ error: "Forbidden" }, 403);
  const id = typeof body.call_sheet_id === "string" ? body.call_sheet_id.trim() : "";
  if (!auto && !UUID.test(id)) return json({ error: "call_sheet_id must be a uuid" }, 400);

  const env = deps.env ?? ((name: string) => Deno.env.get(name));
  const apiKey = env("ANTHROPIC_API_KEY")?.trim();
  if (!apiKey) return json({ error: "The gear model is not connected in this environment: ANTHROPIC_API_KEY is not set." }, 503);
  const model = env("ANTHROPIC_GEAR_MODEL")?.trim() || DEFAULT_GEAR_MODEL;

  let store: GearStore;
  try {
    store = deps.store ?? databaseStore(env);
  } catch {
    return json({ error: "Server misconfigured" }, 500);
  }

  if (auto) {
    let due: string[];
    try {
      due = await store.dueSheets(twoDaysOut((deps.now ?? (() => new Date()))()));
    } catch (error) {
      console.error("generate-gear-list auto:", error instanceof Error ? error.message : error);
      return json({ error: "Due call sheets could not be read." }, 500);
    }
    let drafted = 0;
    let failed = 0;
    for (const sheetId of due.slice(0, AUTO_LIMIT)) {
      try {
        const sheet = await store.load(sheetId);
        if (!sheet || sheet.revoked || !sheet.input.shots.length || sheet.itemCount > 0 || sheet.reviewed) continue;
        const draft = await draftGearList({ apiKey, model, input: sheet.input, fetch: deps.fetch });
        if (await store.replace(sheetId, draft, sheet, null) === "saved") drafted++;
      } catch (error) {
        failed++;
        console.error("generate-gear-list auto sheet:", sheetId, error instanceof Error ? error.message : error);
      }
    }
    return json({ due: due.length, drafted, failed });
  }

  if (caller.kind !== "user") return json({ error: "Forbidden" }, 403);

  let sheet: SheetForGear | null;
  try {
    sheet = await store.load(id);
  } catch (error) {
    console.error("generate-gear-list:", error instanceof Error ? error.message : error);
    return json({ error: "The call sheet could not be read." }, 500);
  }
  if (!sheet) return json({ error: "Call sheet not found" }, 404);
  if (sheet.revoked) return json({ error: "This call sheet's link is revoked. Restore it first." }, 409);
  if (!sheet.input.shots.length) return json({ error: "no_shots", message: "Add the shot list first; the gear list is drafted from it." }, 422);
  if ((sheet.reviewed || sheet.editedCount > 0) && body.replace !== true) {
    return json({ error: "has_edits", reviewed: sheet.reviewed, count: sheet.editedCount }, 409);
  }

  let gear: DraftGear[];
  try {
    gear = await draftGearList({ apiKey, model, input: sheet.input, fetch: deps.fetch });
  } catch (error) {
    if (error instanceof GearModelError && error.code === "auth_failed") return json({ error: "The model provider rejected ANTHROPIC_API_KEY." }, 503);
    const code = error instanceof GearModelError ? error.code : "provider_error";
    return json({ error: `The gear list could not be drafted (${code.replace(/_/g, " ")}). Nothing was changed.` }, 502);
  }
  try {
    const outcome = await store.replace(id, gear, sheet, caller.userId);
    if (outcome === "forbidden") return json({ error: "Forbidden: staff only" }, 403);
    if (outcome === "stale") {
      return json({ error: "stale_checklist", message: "The gear checklist or call sheet changed while drafting. Try again." }, 409);
    }
  } catch (error) {
    console.error("generate-gear-list save:", error instanceof Error ? error.message : error);
    return json({ error: "The gear list could not be saved." }, 500);
  }
  return json({ items: gear.length, model });
}

// Tests import the handler with GENERATE_GEAR_LIST_NO_SERVE set.
if (!Deno.env.get("GENERATE_GEAR_LIST_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
