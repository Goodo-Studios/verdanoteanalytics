/**
 * Ad Studio export history and usage (US-008). Every export of a picked client is kept as a PNG in
 * the private brand-assets bucket (<account>/exports/) with a row in ad_studio_exports. Usage is
 * per client per week and month from ad_studio_usage(). Staff only, through the staff session.
 */
import { supabase } from "@/integrations/supabase/client";
import { db, unwrap } from "@/features/dashboard/api";
import { BRAND_ASSETS_BUCKET } from "@/lib/brand-fonts";

export type ExportAspect = "1:1" | "4:5" | "9:16";

export interface ExportRow {
  id: string;
  account_id: string;
  user_id: string;
  aspect_ratio: ExportAspect;
  storage_path: string;
  width: number;
  height: number;
  created_at: string;
}

export interface ExportWithUrl extends ExportRow {
  url: string | null;
}

export interface UsageRow {
  account_id: string;
  account_name: string;
  period: "week" | "month";
  period_start: string;
  generations: number;
  exports: number;
}

export function exportPath(accountId: string, aspect: ExportAspect, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `${accountId}/exports/${stamp}-${aspect.replace(":", "x")}-${crypto.randomUUID().slice(0, 8)}.png`;
}

/** Save a copy of an exported PNG and record it. */
export async function saveExport(args: { accountId: string; blob: Blob; aspect: ExportAspect; width: number; height: number }): Promise<ExportRow> {
  const path = exportPath(args.accountId, args.aspect);
  const { error: upErr } = await supabase.storage.from(BRAND_ASSETS_BUCKET).upload(path, args.blob, { contentType: "image/png", upsert: false });
  if (upErr) throw new Error(`The export could not be saved: ${upErr.message}`);
  const rows = await unwrap(
    db
      .from("ad_studio_exports")
      .insert<ExportRow[]>({ account_id: args.accountId, aspect_ratio: args.aspect, storage_path: path, width: args.width, height: args.height })
      .select("id, account_id, user_id, aspect_ratio, storage_path, width, height, created_at"),
  );
  if (rows.length !== 1) throw new Error("The export was saved but not recorded.");
  return rows[0];
}

/** A client's past exports, newest first, with download links valid for an hour. */
export async function listExports(accountId: string, limit = 30): Promise<ExportWithUrl[]> {
  const rows = await unwrap(
    db
      .from("ad_studio_exports")
      .select<ExportRow[]>("id, account_id, user_id, aspect_ratio, storage_path, width, height, created_at")
      .eq("account_id", accountId)
      .order("created_at", { ascending: false })
      .range(0, limit - 1),
  );
  if (rows.length === 0) return [];
  const { data } = await supabase.storage.from(BRAND_ASSETS_BUCKET).createSignedUrls(rows.map((r) => r.storage_path), 3600, { download: true });
  const urls = new Map((data ?? []).map((d) => [d.path, d.signedUrl]));
  return rows.map((r) => ({ ...r, url: urls.get(r.storage_path) ?? null }));
}

/** Generations and exports per client, per week and per month, for the last few months. */
export async function loadUsage(months = 3): Promise<UsageRow[]> {
  return unwrap(db.rpc<UsageRow[]>("ad_studio_usage", { p_months: months }));
}

/** Monday of the week (UTC) and first of the month (UTC) for a date, as YYYY-MM-DD. */
export function periodStarts(now: Date = new Date()): { week: string; month: string } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(d.getTime() - day * 86_400_000);
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { week: monday.toISOString().slice(0, 10), month: first.toISOString().slice(0, 10) };
}
