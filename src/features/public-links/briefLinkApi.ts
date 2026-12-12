// Staff side of the brief link per asset (US-007). Staff make or reuse one link per ClickUp asset,
// copy it, see how often it was opened, and revoke it. Writes go through the checked functions of
// migration 20261221054632 (staff only); the open count is read from public_link_registry.
// US-017 (20261221100001): a Tracking row copies a brief link of its own (it shows that creator's
// Rolka upload link and ticks "Upload link sent"), and each asset can hold a Rolka upload link.
import { supabase } from "@/integrations/supabase/client";
import { generateBoardToken } from "@/features/dashboard/approvalBoardsModel";
import type { LinkStat } from "./linkStats";

export interface BriefLink {
  id: string;
  clickup_task_id: string;
  token: string;
  created_at: string;
}

/** A Tracking row's own brief link, with the upload link it shows and when it was first sent. */
export interface RowBriefLink extends BriefLink {
  upload_link: string | null;
  upload_link_sent_at: string | null;
}

interface Result<T> {
  data: T | null;
  error: { message: string; code?: string } | null;
}
type Q<T> = PromiseLike<Result<T>> & {
  eq(c: string, v: unknown): Q<T>;
  is(c: string, v: null): Q<T>;
  maybeSingle(): PromiseLike<Result<T extends (infer R)[] ? R : T>>;
};
interface Untyped {
  from(t: string): {
    select<T = unknown[]>(c: string): Q<T>;
    upsert(v: Record<string, unknown>, o?: { onConflict?: string }): PromiseLike<Result<unknown>>;
    delete(): { eq(c: string, v: unknown): PromiseLike<Result<unknown>> };
  };
  rpc<T = unknown>(name: string, args: Record<string, unknown>): PromiseLike<Result<T>>;
}
const db = supabase as unknown as Untyped;

function fail(e: { message: string } | null, fallback: string): never {
  throw new Error(e?.message || fallback);
}

/** The asset's live link, or null when it has none. */
export async function loadBriefLink(clickupTaskId: string): Promise<{ link: BriefLink | null; stat: LinkStat | null }> {
  const { data, error } = await db.from("asset_brief_links").select<BriefLink[]>("id, clickup_task_id, token, created_at").eq("clickup_task_id", clickupTaskId).eq("revoked", false).is("creator_production_id", null).maybeSingle();
  if (error) fail(error, "The brief link could not load.");
  if (!data) return { link: null, stat: null };
  const s = await db.from("public_link_registry").select<LinkStat[]>("open_count, last_opened_at").eq("link_type", "asset_brief").eq("link_id", data.id).maybeSingle();
  return { link: data, stat: s.data ?? null };
}

/** The asset's live link, made now when it has none. */
export async function ensureBriefLink(clickupTaskId: string, clientSlug: string | null): Promise<BriefLink> {
  const { data, error } = await db.rpc<BriefLink[]>("asset_brief_link_for_task", { p_clickup_task_id: clickupTaskId, p_new_token: generateBoardToken(), p_client_slug: clientSlug });
  if (error) fail(error, "The brief link could not be made.");
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) throw new Error("The brief link could not be made.");
  return row;
}

export async function revokeBriefLink(id: string): Promise<void> {
  const { error } = await db.rpc<boolean>("revoke_asset_brief_link", { p_id: id });
  if (error) fail(error, "The brief link could not be revoked.");
}

/** A Tracking row's own brief link, made now when it has none. Ticks the row's "Upload link sent" when it has an upload link. */
export async function ensureRowBriefLink(trackingRowId: string): Promise<RowBriefLink> {
  const { data, error } = await db.rpc<RowBriefLink[]>("creator_production_brief_link", { p_row_id: trackingRowId, p_new_token: generateBoardToken() });
  if (error) fail(error, "The brief link could not be made.");
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) throw new Error("The brief link could not be made.");
  return row;
}

/** The asset's Rolka upload link, or null. */
export async function loadAssetUploadLink(clickupTaskId: string): Promise<string | null> {
  const { data, error } = await db.from("asset_upload_links").select<{ upload_link: string }[]>("upload_link").eq("clickup_task_id", clickupTaskId).maybeSingle();
  if (error) fail(error, "The upload link could not load.");
  return data?.upload_link ?? null;
}

/** Saves (or, with null, removes) the asset's Rolka upload link. */
export async function saveAssetUploadLink(clickupTaskId: string, uploadLink: string | null): Promise<void> {
  const { error } = uploadLink
    ? await db.from("asset_upload_links").upsert({ clickup_task_id: clickupTaskId, upload_link: uploadLink }, { onConflict: "clickup_task_id" })
    : await db.from("asset_upload_links").delete().eq("clickup_task_id", clickupTaskId);
  if (error) fail(error, "The upload link could not be saved.");
}

/** A pasted upload link as it is saved: trimmed, blank is none, and it must be a web address. */
export function cleanUploadLink(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (!/^https?:\/\/\S+$/i.test(t) || t.length > 2000) throw new Error("Paste the whole Rolka link, starting with https://");
  return t;
}
