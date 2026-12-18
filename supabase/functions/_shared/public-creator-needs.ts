// The public creator-needs form (US-048), behind the `public-link` function. One permanent link
// per client; a strategist opens it with no login and says what creators the client needs for a
// month. get returns only the client's name, the month and the answers already saved; set saves
// them. Explicit key lists on both sides, so nothing else leaves the database function.
import { jsonResponse, statusResponse } from "./public-link.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function getCreatorNeeds(db: Db, tokenHash: string, body: Record<string, unknown>): Promise<Response> {
  const month = str(body.month);
  if (!month || !MONTH_RE.test(month)) return jsonResponse({ error: "invalid" }, 400);
  const { data, error } = await db.rpc("public_creator_needs_get", { p_token_hash: tokenHash, p_month: month });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status !== "ok") return statusResponse(String(data.status));
  return jsonResponse({
    client_name: str(data.client_name) ?? "",
    month,
    answered: data.answered === true,
    creators_count: typeof data.creators_count === "number" ? data.creators_count : null,
    creator_type: str(data.creator_type),
    must_haves: str(data.must_haves),
    kids_on_camera: data.kids_on_camera === true,
    alcohol: data.alcohol === true,
    other_disclosures: str(data.other_disclosures),
  });
}

export async function setCreatorNeeds(db: Db, tokenHash: string, body: Record<string, unknown>): Promise<Response> {
  const month = str(body.month);
  const count = typeof body.creators_count === "number" && Number.isInteger(body.creators_count) ? body.creators_count : null;
  if (!month || !MONTH_RE.test(month) || count === null || count < 0 || count > 50) return jsonResponse({ error: "invalid" }, 400);
  const { data, error } = await db.rpc("public_creator_needs_set", {
    p_token_hash: tokenHash,
    p_month: month,
    p_creators_count: count,
    p_creator_type: str(body.creator_type)?.slice(0, 301) ?? null,
    p_must_haves: str(body.must_haves)?.slice(0, 2001) ?? null,
    p_kids: body.kids_on_camera === true,
    p_alcohol: body.alcohol === true,
    p_other: str(body.other_disclosures)?.slice(0, 1001) ?? null,
    p_answered_by: str(body.answered_by)?.slice(0, 200) ?? null,
  });
  if (error) return jsonResponse({ error: "server_error" }, 500);
  if (data === "ok") return jsonResponse({ ok: true });
  if (data === "invalid") return jsonResponse({ error: "invalid" }, 400);
  return statusResponse(String(data));
}
