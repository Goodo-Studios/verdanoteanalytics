// Reads and writes for Creators > Tracking > Whitelisting (US-003). Every call runs through the
// signed-in user's session, so the staff-only row rules on creator_whitelisting decide what
// happens (client logins and signed-out visitors get nothing; see
// supabase/tests/creator_whitelisting_test.sql).
import { db, unwrap } from "./api";
import { WHITELIST_COLUMNS, type WhitelistField, type WhitelistRow } from "./creatorWhitelistingModel";

/** Every whitelisting row, for one client or (client "") for every client. */
export async function loadWhitelisting(clientSlug: string): Promise<WhitelistRow[]> {
  let q = db.from("creator_whitelisting").select<WhitelistRow[]>(WHITELIST_COLUMNS);
  if (clientSlug) q = q.eq("client_slug", clientSlug);
  return unwrap(q.order("created_at").range(0, 1999));
}

/** Saves one cell. A save that changed no row (row gone, or no access) is an error, not a silent no-op. */
export async function saveWhitelistCell(id: string, field: WhitelistField, value: string | null): Promise<void> {
  const rows = await unwrap(db.from("creator_whitelisting").update<{ id: string }[]>({ [field]: value }).eq("id", id).select("id"));
  if (!rows.length) throw new Error("The change was not saved: the row is gone or you no longer have access.");
}

export async function addWhitelistRow(clientSlug: string): Promise<void> {
  await unwrap(db.from("creator_whitelisting").insert({ client_slug: clientSlug }));
}

export async function deleteWhitelistRow(id: string): Promise<void> {
  await unwrap(db.from("creator_whitelisting").delete().eq("id", id));
}
