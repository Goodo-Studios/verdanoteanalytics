/**
 * Ad Studio reference library (US-010; table ad_studio_references, migration 20261219140001).
 * Saved reference images per client: products, lifestyle shots, packaging, logos. Files live in
 * the private brand-assets bucket under <account>/references/<uuid>.<ext>.
 *
 * Staff only: the row and storage rules refuse clients, so every call here runs with the staff
 * session. Descriptions and tags come from the ad-studio-reference-describe function, which reads
 * the file on the server; store imports go through ad-studio-reference-import.
 */
import { supabase } from "@/integrations/supabase/client";
import { db, unwrap } from "@/features/dashboard/api";
import { BRAND_ASSETS_BUCKET } from "@/lib/brand-fonts";
import { buildIlikeOr, VAULT_ITEM_SEARCH_COLUMNS, VAULT_TEXT_SEARCH_MIN_LENGTH } from "@/features/vault/utils/textSearch";

export const REFERENCE_KINDS = ["product", "lifestyle", "packaging", "logo", "other"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

export const KIND_LABELS: Record<ReferenceKind, string> = {
  product: "Product",
  lifestyle: "Lifestyle",
  packaging: "Packaging",
  logo: "Logo",
  other: "Other",
};

export interface ReferenceRow {
  id: string;
  account_id: string;
  storage_path: string;
  label: string;
  kind: ReferenceKind;
  tags: string[];
  description: string | null;
  source_url: string | null;
  created_at: string;
}

export const MAX_REFERENCE_BYTES = 10 * 1024 * 1024;
export const REFERENCE_TYPES: Record<string, { ext: string }> = {
  "image/png": { ext: "png" },
  "image/jpeg": { ext: "jpg" },
  "image/webp": { ext: "webp" },
};
const EXT_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

const COLUMNS = "id, account_id, storage_path, label, kind, tags, description, source_url, created_at";

/** The image type of a file (by MIME type, else by extension), or null when it is not png, jpeg or webp. */
export function referenceType(file: { name: string; type: string }): string | null {
  if (REFERENCE_TYPES[file.type]) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return !file.type && EXT_TYPES[ext] ? EXT_TYPES[ext] : null;
}

/** Why a file cannot be a reference image, or null when it can. */
export function referenceFileProblem(file: { name: string; type: string; size: number }): string | null {
  if (!referenceType(file)) return `${file.name} is not a png, jpeg or webp image.`;
  if (file.size > MAX_REFERENCE_BYTES) return `${file.name} is larger than 10 MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}

/** A label from a file name: no extension, separators to spaces. */
export function labelFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return (base || "Reference").slice(0, 200);
}

/** Tags typed as "a, b, c": lowercase, unique, at most 20. */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(",")) {
    const t = raw.trim().toLowerCase().slice(0, 40);
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 20);
}

export async function listReferences(accountId: string, ids?: string[]): Promise<ReferenceRow[]> {
  if (ids?.length === 0) return [];
  const query = db.from("ad_studio_references").select<ReferenceRow[]>(COLUMNS).eq("account_id", accountId);
  return unwrap((ids ? query.in("id", ids) : query).order("created_at", { ascending: false }));
}

/** Upload one image and add its row. The file is removed again when the row cannot be added. */
export async function uploadReference(accountId: string, file: File): Promise<ReferenceRow> {
  const problem = referenceFileProblem(file);
  if (problem) throw new Error(problem);
  const type = referenceType(file)!;
  const path = `${accountId}/references/${crypto.randomUUID()}.${REFERENCE_TYPES[type].ext}`;
  const { error } = await supabase.storage.from(BRAND_ASSETS_BUCKET).upload(path, file, { contentType: type, upsert: false });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  try {
    const rows = await unwrap(
      db
        .from("ad_studio_references")
        .insert<ReferenceRow[]>({ account_id: accountId, storage_path: path, label: labelFromFileName(file.name), kind: "other" })
        .select(COLUMNS),
    );
    if (rows.length !== 1) throw new Error("The reference was not saved.");
    return rows[0];
  } catch (e) {
    await supabase.storage.from(BRAND_ASSETS_BUCKET).remove([path]);
    throw e;
  }
}

export async function updateReference(id: string, patch: Partial<Pick<ReferenceRow, "label" | "kind" | "tags">>): Promise<ReferenceRow> {
  const rows = await unwrap(db.from("ad_studio_references").update<ReferenceRow[]>(patch).eq("id", id).select(COLUMNS));
  if (rows.length !== 1) throw new Error("The reference was not saved.");
  return rows[0];
}

/** Remove the stored file, then the row. */
export async function deleteReference(ref: Pick<ReferenceRow, "id" | "storage_path">): Promise<void> {
  const { error } = await supabase.storage.from(BRAND_ASSETS_BUCKET).remove([ref.storage_path]);
  if (error) throw new Error(`Could not delete the file: ${error.message}`);
  await unwrap(db.from("ad_studio_references").delete().eq("id", ref.id));
}

/** Signed thumbnail URLs for many paths in one call. Paths that fail are left out. */
export async function signedReferenceUrls(paths: string[], expiresIn = 3600): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data, error } = await supabase.storage.from(BRAND_ASSETS_BUCKET).createSignedUrls(paths, expiresIn);
  if (error) throw new Error(error.message);
  const out: Record<string, string> = {};
  for (const item of data ?? []) if (item.path && item.signedUrl && !item.error) out[item.path] = item.signedUrl;
  return out;
}

async function functionError(error: { message?: string; context?: unknown }, fallback: string): Promise<Error> {
  let message = error.message || fallback;
  if (error.context instanceof Response) {
    try {
      const body = await error.context.clone().json();
      if (body && typeof body.error === "string") message = body.error;
    } catch {
      // not JSON
    }
  }
  return new Error(message);
}

export interface DescribeResult {
  description: string;
  tags: string[];
  /** False when the description was saved but the search index step failed (see note). */
  embedded?: boolean;
  note?: string;
}

/**
 * Ask the server to describe a saved image. Returns the saved description and tags. The server
 * then indexes the row for search (US-011); `embedded` is false when only that step failed.
 */
export async function describeReference(id: string): Promise<DescribeResult> {
  const { data, error } = await supabase.functions.invoke("ad-studio-reference-describe", { body: { reference_id: id } });
  if (error) throw await functionError(error, "Describing the image failed");
  return data as DescribeResult;
}

/** Index an already described image for search, with no new description (US-011). */
export async function embedReference(id: string): Promise<void> {
  const { error } = await supabase.functions.invoke("ad-studio-reference-describe", { body: { reference_id: id, mode: "embed" } });
  if (error) throw await functionError(error, "Indexing the image failed");
}

/** Ids of an account's rows that have a description but are not indexed for search yet. */
export async function listUnindexedReferenceIds(accountId: string): Promise<string[]> {
  const rows = await unwrap(
    db.from("ad_studio_references").select<{ id: string }[]>("id").eq("account_id", accountId).not("description", "is", null).is("embedding", null),
  );
  return rows.map((r) => r.id);
}

// ------------------------------------------------------------------ search (US-011)

export const VAULT_BUCKET = "inspiration-media";

/** The id a library image gets in Ad Studio's reference list, so the strip and search add it once. */
export const libraryReferenceId = (row: { id: string }) => `library-${row.id}`;
/** The id a Vault picture gets in Ad Studio's reference list. */
export const vaultReferenceId = (item: { id: string }) => `vault-${item.id}`;
export const MAX_SEARCH_CHARS = 300;

export interface ReferenceSearchMatch {
  id: string;
  label: string;
  kind: ReferenceKind;
  tags: string[];
  description: string | null;
  storage_path: string;
  similarity: number;
}

export interface VaultSearchMatch {
  id: string;
  title: string | null;
  brand: string | null;
  thumbnail_path: string | null;
  file_path: string | null;
  similarity: number;
}

export interface ReferenceSearchResult {
  references: ReferenceSearchMatch[];
  vault: VaultSearchMatch[];
}

/** Find a client's references (and, when asked, Vault items) by a typed sentence. */
export async function searchReferences(args: { accountId: string; query: string; includeVault: boolean; limit?: number }): Promise<ReferenceSearchResult> {
  const { data, error } = await supabase.functions.invoke("ad-studio-reference-search", {
    body: { account_id: args.accountId, query: args.query, include_vault: args.includeVault, ...(args.limit ? { limit: args.limit } : {}) },
  });
  if (error) throw await functionError(error, "The search failed");
  const out = data as Partial<ReferenceSearchResult> | null;
  return { references: out?.references ?? [], vault: out?.vault ?? [] };
}

const IMAGE_PATH = /\.(png|jpe?g|webp)$/i;
const OTHER_IMAGE_PATH = /\.(gif|avif|heic|heif|bmp|tiff?)$/i;

/**
 * The storage path inside a Supabase Storage URL of the Vault bucket, or null. An uploaded video
 * keeps its thumbnail frame only as a signed URL (thumbnail_url), which names the path.
 */
export function vaultPathFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const match = pathname.match(/^\/storage\/v1\/object\/(?:sign|public|authenticated)\/([^/]+)\/(.+)$/);
  if (!match || match[1] !== VAULT_BUCKET) return null;
  try {
    return match[2].split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/**
 * The Vault picture to show and add: the thumbnail, else the file when it is an image, else the
 * thumbnail frame saved for an uploaded video. ad-studio-generate picks the same one on the server.
 */
export function vaultImagePath(item: Pick<VaultSearchMatch, "thumbnail_path" | "file_path"> & { thumbnail_url?: string | null }): string | null {
  if (item.thumbnail_path) return item.thumbnail_path;
  if (item.file_path && IMAGE_PATH.test(item.file_path)) return item.file_path;
  return vaultPathFromUrl(item.thumbnail_url);
}

/** A Vault item as the Ad Studio picker lists it. */
export interface VaultPickerItem {
  id: string;
  title: string | null;
  brand_name: string | null;
  platform: string | null;
  thumbnail_path: string | null;
  thumbnail_url: string | null;
  file_path: string | null;
  status: string;
  created_at: string;
}

/** The picture a picker item adds, or why it cannot be added. */
export function vaultPickerPicture(item: VaultPickerItem): { path: string; reason: null } | { path: null; reason: string } {
  const path = vaultImagePath(item);
  if (path) return { path, reason: null };
  if (item.file_path && OTHER_IMAGE_PATH.test(item.file_path)) return { path: null, reason: "Only png, jpeg or webp images can be used" };
  if (item.file_path) return { path: null, reason: "This video has no thumbnail yet" };
  return { path: null, reason: "No saved image" };
}

export const VAULT_PICKER_PAGE_SIZE = 24;
const PICKER_COLUMNS = "id, title, brand_name, platform, thumbnail_path, thumbnail_url, file_path, status, created_at";

/**
 * One page of the caller's own Vault items, newest first (the Vault library shows the same set),
 * optionally filtered by the Vault's plain-text search over the item columns.
 */
export async function listVaultPickerItems(args: { query?: string; offset?: number; limit?: number } = {}): Promise<{
  items: VaultPickerItem[];
  nextOffset: number | null;
}> {
  const offset = args.offset ?? 0;
  const limit = args.limit ?? VAULT_PICKER_PAGE_SIZE;
  const { data: auth } = await supabase.auth.getSession();
  const userId = auth.session?.user.id;
  if (!userId) throw new Error("Sign in to see the Vault.");
  let q = supabase.from("inspiration_items").select(PICKER_COLUMNS).eq("user_id", userId);
  const term = (args.query ?? "").trim();
  if (term.length >= VAULT_TEXT_SEARCH_MIN_LENGTH) q = q.or(buildIlikeOr(term, VAULT_ITEM_SEARCH_COLUMNS));
  const { data, error } = await q.order("created_at", { ascending: false }).range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);
  const items = (data ?? []) as unknown as VaultPickerItem[];
  return { items, nextOffset: items.length < limit ? null : offset + items.length };
}

/** Signed URLs for Vault pictures in one call. Paths that fail are left out. */
export async function signedVaultUrls(paths: string[], expiresIn = 3600): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data, error } = await supabase.storage.from(VAULT_BUCKET).createSignedUrls(paths, expiresIn);
  if (error) throw new Error(error.message);
  const out: Record<string, string> = {};
  for (const item of data ?? []) if (item.path && item.signedUrl && !item.error) out[item.path] = item.signedUrl;
  return out;
}

/** Download a Vault picture with the staff session and return it as a data URL with its type. */
export async function vaultImageDataUrl(item: Pick<VaultSearchMatch, "thumbnail_path" | "file_path">): Promise<{ dataUrl: string; mimeType: string }> {
  const path = vaultImagePath(item);
  if (!path) throw new Error("This Vault item has no picture.");
  const { data, error } = await supabase.storage.from(VAULT_BUCKET).download(path);
  if (error || !data) throw new Error(`Could not load the image: ${error?.message ?? "no file"}`);
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const mimeType = REFERENCE_TYPES[data.type] ? data.type : EXT_TYPES[ext] ?? "image/jpeg";
  const dataUrl = await blobToDataUrl(data.type === mimeType ? data : new Blob([data], { type: mimeType }));
  return { dataUrl, mimeType };
}

/** One call of ad-studio-reference-import: a bounded slice of the store import. */
export interface ImportResult {
  imported: number;
  skipped: number;
  failed: number;
  stopped_early: boolean;
  /** Images in the store feed (after the 60 image cap). */
  found: number;
  new_ids: string[];
}

/** One import call. The server stops early after about 40 s or 20 images; call again to continue. */
export async function importStoreReferences(accountId: string, storeUrl: string): Promise<ImportResult> {
  const { data, error } = await supabase.functions.invoke("ad-studio-reference-import", { body: { account_id: accountId, store_url: storeUrl } });
  if (error) throw await functionError(error, "The import failed");
  return data as ImportResult;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error("Could not read the image"));
    r.readAsDataURL(blob);
  });
}

/** Download a library image with the staff session and return it as a data URL with its type. */
export async function referenceDataUrl(ref: Pick<ReferenceRow, "storage_path">): Promise<{ dataUrl: string; mimeType: string }> {
  const { data, error } = await supabase.storage.from(BRAND_ASSETS_BUCKET).download(ref.storage_path);
  if (error || !data) throw new Error(`Could not load the image: ${error?.message ?? "no file"}`);
  const ext = ref.storage_path.split(".").pop()?.toLowerCase() ?? "";
  const mimeType = REFERENCE_TYPES[data.type] ? data.type : EXT_TYPES[ext] ?? "image/png";
  const dataUrl = await blobToDataUrl(data.type === mimeType ? data : new Blob([data], { type: mimeType }));
  return { dataUrl, mimeType };
}
