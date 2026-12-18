// Public location boards and call sheets, behind the `public-link` function. Location boards are
// read only; a call sheet also takes a "got it" tick per shot (US-009). The database functions
// scope to the token; this file shapes each answer from an explicit key list, signs location
// photos with the service role, and never lets a storage path out.
import { jsonResponse, statusResponse } from "./public-link.ts";
import { signMany } from "./public-board.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const token = (v: unknown): string | null => {
  const s = str(v);
  return s && /^[A-Za-z0-9_-]{32,128}$/.test(s) ? s : null;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const httpUrl = (v: unknown): string | null => {
  const s = str(v);
  return s && /^https?:\/\//i.test(s) ? s : null;
};

export async function getLocationBoard(db: Db, tokenHash: string, countOpen: boolean): Promise<Response> {
  const { data, error } = await db.rpc("public_location_board_get", { p_token_hash: tokenHash, p_count_open: countOpen });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status !== "ok") return statusResponse(String(data.status));
  const locations = arr(data.locations);
  const paths = locations.flatMap((l) => arr(l.photos).map((p) => str(p.path) ?? ""));
  const urls = await signMany(db, "location-photos", paths);
  return jsonResponse({
    label: str(data.label),
    client_name: str(data.client_name) ?? "",
    locations: locations.map((l) => ({
      location_id: str(l.location_id),
      name: str(l.name),
      neighborhood: str(l.neighborhood),
      rental_type: str(l.rental_type),
      rooms: strs(l.rooms),
      attributes: strs(l.attributes),
      // The Airbnb or Peerspace page (migration 20261220100001), http(s) only.
      listing_url: httpUrl(l.listing_url),
      photos: arr(l.photos).map((p) => ({ id: str(p.id), caption: str(p.caption), url: urls.get(str(p.path) ?? "") ?? null })),
    })),
  });
}

export async function getCallSheet(db: Db, tokenHash: string, countOpen: boolean): Promise<Response> {
  const { data, error } = await db.rpc("public_call_sheet_get", { p_token_hash: tokenHash, p_count_open: countOpen });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status !== "ok") return statusResponse(String(data.status));
  const loc = data.location && typeof data.location === "object" ? (data.location as Record<string, unknown>) : null;
  const roles = data.roles && typeof data.roles === "object" ? (data.roles as Record<string, unknown>) : {};
  // The prop checklist (US-015), read only. A failed read shows the sheet without it.
  const propsRes = await db.rpc("public_call_sheet_props", { p_token_hash: tokenHash });
  const propData = !propsRes.error && propsRes.data && typeof propsRes.data === "object" && propsRes.data.status === "ok" ? propsRes.data : null;
  const propItems = propData ? arr(propData.props) : [];
  // Ricky's gear checklist (US-016), read only. A failed read shows the sheet without it.
  const gearRes = await db.rpc("public_call_sheet_gear", { p_token_hash: tokenHash });
  const gearData = !gearRes.error && gearRes.data && typeof gearRes.data === "object" && gearRes.data.status === "ok" ? gearRes.data : null;
  const gearItems = gearData ? arr(gearData.gear) : [];
  // The published run of show (US-059), read only. Nothing shows until a person publishes it, and a
  // failed read shows the sheet without it.
  const rosRes = await db.rpc("public_call_sheet_run_of_show", { p_token_hash: tokenHash });
  const rosData = !rosRes.error && rosRes.data && typeof rosRes.data === "object" && rosRes.data.status === "ok" && rosRes.data.published === true ? rosRes.data : null;
  const rosItems = rosData ? arr(rosData.items) : [];
  // Every key is listed here on purpose: rate notes and internal notes never leave (US-013).
  return jsonResponse({
    call_time: str(data.call_time),
    wrap_time_estimate: str(data.wrap_time_estimate),
    general_notes: str(data.general_notes),
    shoot_date: str(data.shoot_date),
    shoot_location: str(data.shoot_location),
    client_name: str(data.client_name) ?? "",
    updated_at: str(data.updated_at),
    talent: arr(data.talent).map((t) => ({
      name: str(t.name),
      phone: str(t.phone),
      email: str(t.email),
      person_number: num(t.person_number),
      call_time: str(t.call_time),
      wardrobe: str(t.wardrobe),
      talent_notes: str(t.talent_notes),
      asset_ids: strs(t.asset_ids),
    })),
    assets: arr(data.assets).map((a) => ({ id: str(a.id), name: str(a.name) ?? "Asset", brief_token: token(a.brief_token) })),
    shots: arr(data.shots).map((x) => ({
      id: str(x.id),
      asset_id: str(x.asset_id),
      description: str(x.description) ?? "",
      est_minutes: num(x.est_minutes),
      got_it: x.got_it === true,
      got_it_at: str(x.got_it_at),
      ...(typeof x.lens === "string" && x.lens ? { lens: x.lens } : {}),
      ...(typeof x.support === "string" && x.support ? { support: x.support } : {}),
      ...(typeof x.camera_motion === "string" && x.camera_motion ? { camera_motion: x.camera_motion } : {}),
    })),
    scripts: arr(data.scripts).map((x) => ({ asset_id: str(x.asset_id), body: str(x.body) ?? "" })),
    notes: arr(data.notes).map((x) => ({ id: str(x.id), kind: x.kind === "change" ? "change" : "note", body: str(x.body) ?? "", created_at: str(x.created_at) })),
    roles: { director: str(roles.director), production: str(roles.production), camera: str(roles.camera) },
    props: {
      generated: propItems.length > 0,
      items: propItems.map((p) => ({
        id: str(p.id),
        item: str(p.item) ?? "",
        quantity: num(p.quantity) ?? 1,
        asset_id: str(p.asset_id),
        sourcing: p.sourcing === "shipped_to_studio" || p.sourcing === "buy_in_person" ? p.sourcing : null,
        have_it: p.have_it === true,
      })),
    },
    run_of_show: {
      published: rosItems.length > 0,
      items: rosItems.map((i) => ({
        block: i.block === "optional" ? "optional" : "talent",
        text: str(i.text) ?? "",
        minutes: num(i.minutes),
        location: str(i.location),
        kind: i.kind === "talking" ? "talking" : "broll",
      })),
    },
    gear: {
      generated: gearItems.length > 0,
      reviewed: gearData?.reviewed === true,
      reviewed_by: gearData ? str(gearData.reviewed_by) : null,
      items: gearItems.map((g) => ({ id: str(g.id), item: str(g.item) ?? "", quantity: num(g.quantity) ?? 1, category: str(g.category), packed: g.packed === true })),
    },
    // Typed on the call sheet (migration 20261218060001), not read from Locations.
    location: loc
      ? {
          name: str(loc.name),
          address: str(loc.address),
          entry_instructions: str(loc.entry_instructions),
          parking_instructions: str(loc.parking_instructions),
          wifi: str(loc.wifi),
          contact: str(loc.contact),
          nearest_hospital: str(loc.nearest_hospital),
        }
      : null,
    schedule: arr(data.schedule).map((b) => ({
      id: str(b.id),
      label: str(b.label),
      start_time: str(b.start_time),
      end_time: str(b.end_time),
      location: str(b.location),
      notes: str(b.notes),
      talent: arr(b.talent).map((t) => ({ name: str(t.name) })),
      crew: arr(b.crew).map((c) => ({ id: str(c.id), name: str(c.name) })),
    })),
    crew: arr(data.crew).map((c) => ({ id: str(c.id), name: str(c.name), role: str(c.role), phone: str(c.phone), email: str(c.email) })),
  });
}


/**
 * "Got it" on one shot from the public call sheet (US-009). The database checks the token, that
 * the link is live and that the shot is on this sheet. A malformed body still resolves the token
 * first, so a bad token answers like any other bad token. Last change wins.
 */
export async function tickShot(db: Db, tokenHash: string, body: Record<string, unknown>): Promise<Response> {
  const shotId = str(body.shot_id);
  const gotIt = typeof body.got_it === "boolean" ? body.got_it : null;
  const valid = !!shotId && UUID.test(shotId) && gotIt !== null;
  const { data, error } = await db.rpc("public_call_sheet_shot_tick", {
    p_token_hash: tokenHash,
    p_shot_id: valid ? shotId : null,
    p_got_it: valid ? gotIt : null,
  });
  if (error) return jsonResponse({ error: "server_error" }, 500);
  if (data === "ok" && valid) return jsonResponse({ ok: true });
  if (data === "invalid" || data === "ok") return jsonResponse({ error: "invalid" }, 400);
  return statusResponse(String(data));
}

/**
 * The talent-only page (US-055). One person's own call time, place, parking, wardrobe, notes,
 * scripts, brief links and time blocks. Every key is listed here on purpose, so a field the
 * database function ever added by mistake (a rate note, crew, another person) still cannot leave.
 */
export async function getTalentPage(db: Db, tokenHash: string, countOpen: boolean): Promise<Response> {
  const { data, error } = await db.rpc("public_talent_page_get", { p_token_hash: tokenHash, p_count_open: countOpen });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status !== "ok") return statusResponse(String(data.status));
  const loc = data.location && typeof data.location === "object" ? (data.location as Record<string, unknown>) : null;
  return jsonResponse({
    first_name: str(data.first_name) ?? "",
    person_number: num(data.person_number),
    client_name: str(data.client_name) ?? "",
    shoot_date: str(data.shoot_date),
    call_time: str(data.call_time),
    wrap_time_estimate: str(data.wrap_time_estimate),
    wardrobe: str(data.wardrobe),
    talent_notes: str(data.talent_notes),
    updated_at: str(data.updated_at),
    location: loc
      ? {
          name: str(loc.name),
          address: str(loc.address),
          entry_instructions: str(loc.entry_instructions),
          parking_instructions: str(loc.parking_instructions),
          nearest_hospital: str(loc.nearest_hospital),
        }
      : null,
    assets: arr(data.assets).map((a) => ({ name: str(a.name) ?? "Asset", script: str(a.script), brief_token: token(a.brief_token) })),
    schedule: arr(data.schedule).map((b) => ({
      label: str(b.label),
      start_time: str(b.start_time),
      end_time: str(b.end_time),
      location: str(b.location),
      notes: str(b.notes),
    })),
  });
}
