// Reads for Creators > Creator needs (US-048), through the signed-in user's session (staff-only row
// rules). The link comes from a checked function that refuses anyone who is not builder or employee.
import { db, unwrap } from "./api";
import { NEED_COLUMNS, type CreatorNeed } from "./creatorNeedsModel";

export const loadNeeds = (month: string) => unwrap(db.from("creator_needs").select<CreatorNeed[]>(NEED_COLUMNS).eq("month", month).order("answered_at", { ascending: false }).range(0, 499));

/** The secret in a client's creator needs form link (made on first use). */
export async function ensureNeedsLink(clientSlug: string): Promise<string> {
  const token = await unwrap(db.rpc<string>("creator_needs_link", { p_client_slug: clientSlug, p_renew: false }));
  if (!token) throw new Error("The form link was not made.");
  return token;
}
