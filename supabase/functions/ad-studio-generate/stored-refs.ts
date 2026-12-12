// Stored references for ad-studio-generate (Ad Studio US-012).
//
// Besides inline base64 images, a request part may name a stored image by row id:
//
//   { storedRef: { source: "vault", id: "<inspiration_items.id>" } }
//   { storedRef: { source: "library", id: "<ad_studio_references.id>" } }
//
// The client never sends a bucket or a path. Each stored part is resolved on the server:
//
//   vault    the row is read with the caller's own JWT, so the Vault row rules decide what the
//            caller may see (today: staff see every item). A row the caller cannot see is treated
//            exactly like an unknown id. The picture is the thumbnail, else the file when it is an
//            image, else the thumbnail frame saved for an uploaded video (its signed URL names
//            the path). Only well-formed Vault paths are used.
//   library  the row is read with the service role and must belong to the request's account_id.
//
// The file is then downloaded with the service role, capped per image, checked by its first bytes
// (png, jpeg or webp only), and the part is replaced in place with { inlineData } exactly like an
// uploaded reference. The same image named twice is downloaded once.

import { isSignableVaultPath } from "../_shared/vault-paths.ts";
import { MAX_IMAGE_BYTES, REFERENCES_BUCKET, sniffImageType, toBase64, TooLargeError } from "../_shared/ad-studio-references.ts";

export const VAULT_BUCKET = "inspiration-media";
export const LIBRARY_BUCKET = REFERENCES_BUCKET;
/** Most stored references one request may name. */
export const MAX_STORED_REFS = 8;
/** Largest single stored image. */
export const MAX_STORED_REF_BYTES = MAX_IMAGE_BYTES;
/** Largest total of stored images in one request, so the Gemini body stays a sane size. */
export const MAX_STORED_TOTAL_BYTES = 40 * 1024 * 1024;

export const STORED_SOURCES = new Set(["vault", "library"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_FILE = /\.(png|jpe?g|webp)$/i;

export type StoredSource = "vault" | "library";

export interface StoredRef {
  source: StoredSource;
  id: string;
}

export interface VaultRow {
  id: string;
  thumbnail_path: string | null;
  file_path: string | null;
  thumbnail_url: string | null;
}

export interface LibraryRow {
  id: string;
  account_id: string;
  storage_path: string;
}

export interface StoredRefDeps {
  /** The Vault row as the caller sees it (null when unknown or not visible to the caller). */
  loadVaultItem: (id: string) => Promise<VaultRow | null>;
  /** The library row (service role). */
  loadLibraryRow: (id: string) => Promise<LibraryRow | null>;
  /** The file bytes (service role); null when the file is missing. Throws TooLargeError past maxBytes. */
  download: (bucket: string, path: string, maxBytes: number) => Promise<Uint8Array | null>;
}

export class StoredRefError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** The storage path inside a Supabase Storage URL for a bucket (signed, public or authenticated). */
export function pathFromStorageUrl(url: string | null | undefined, bucket: string): string | null {
  if (!url) return null;
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const prefix = /^\/storage\/v1\/object\/(?:sign|public|authenticated)\//;
  if (!prefix.test(pathname)) return null;
  const rest = pathname.replace(prefix, "");
  if (!rest.startsWith(`${bucket}/`)) return null;
  try {
    return rest.slice(bucket.length + 1).split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/** The picture of a Vault item to use as a reference, or null when it has none. */
export function vaultPicturePath(row: Pick<VaultRow, "thumbnail_path" | "file_path" | "thumbnail_url">): string | null {
  if (row.thumbnail_path && isSignableVaultPath(row.thumbnail_path)) return row.thumbnail_path;
  if (row.file_path && IMAGE_FILE.test(row.file_path) && isSignableVaultPath(row.file_path)) return row.file_path;
  const fromUrl = pathFromStorageUrl(row.thumbnail_url, VAULT_BUCKET);
  if (fromUrl && isSignableVaultPath(fromUrl)) return fromUrl;
  return null;
}

interface Slot {
  parts: unknown[];
  index: number;
  ref: StoredRef;
}

/** Every stored part in a generateContent body, checked. Throws StoredRefError (400) on a bad one. */
export function collectStoredRefs(request: { contents?: unknown }): Slot[] {
  const slots: Slot[] = [];
  const contents = Array.isArray(request.contents) ? request.contents : [];
  for (const content of contents) {
    const parts = content && typeof content === "object" ? (content as { parts?: unknown }).parts : undefined;
    if (!Array.isArray(parts)) continue;
    parts.forEach((part, index) => {
      if (!part || typeof part !== "object" || !("storedRef" in part)) return;
      const raw = (part as { storedRef?: unknown }).storedRef as { source?: unknown; id?: unknown } | null;
      if (
        Object.keys(part).length !== 1 || !raw || typeof raw !== "object" ||
        Object.keys(raw).some((k) => k !== "source" && k !== "id")
      ) {
        throw new StoredRefError("A stored reference must be { storedRef: { source, id } } and nothing else.", 400);
      }
      if (typeof raw.source !== "string" || !STORED_SOURCES.has(raw.source)) {
        throw new StoredRefError("A stored reference source must be vault or library.", 400);
      }
      if (typeof raw.id !== "string" || !UUID.test(raw.id)) {
        throw new StoredRefError("A stored reference id must be a row id.", 400);
      }
      slots.push({ parts, index, ref: { source: raw.source as StoredSource, id: raw.id.toLowerCase() } });
    });
  }
  if (slots.length > MAX_STORED_REFS) {
    throw new StoredRefError(`Use at most ${MAX_STORED_REFS} saved references at a time.`, 400);
  }
  return slots;
}

async function locate(ref: StoredRef, accountId: string | null, deps: StoredRefDeps): Promise<{ bucket: string; path: string }> {
  if (ref.source === "vault") {
    let row: VaultRow | null;
    try {
      row = await deps.loadVaultItem(ref.id);
    } catch {
      throw new StoredRefError("The Vault could not be read.", 500);
    }
    if (!row) throw new StoredRefError("A Vault reference was not found.", 404);
    const path = vaultPicturePath(row);
    if (!path) throw new StoredRefError("A Vault reference has no picture to use.", 400);
    return { bucket: VAULT_BUCKET, path };
  }
  if (!accountId) throw new StoredRefError("Pick a client to use its library images.", 400);
  let row: LibraryRow | null;
  try {
    row = await deps.loadLibraryRow(ref.id);
  } catch {
    throw new StoredRefError("The reference library could not be read.", 500);
  }
  if (!row) throw new StoredRefError("A library reference was not found.", 404);
  if (row.account_id !== accountId) throw new StoredRefError("A library reference belongs to another client.", 403);
  // The library keeps files under <account>/references/; anything else is not a reference file.
  const path = row.storage_path ?? "";
  if (!path.startsWith(`${row.account_id}/references/`) || path.split("/").some((p) => p === "" || p === "." || p === "..")) {
    throw new StoredRefError("A library reference has no usable file.", 400);
  }
  return { bucket: LIBRARY_BUCKET, path };
}

/**
 * Replace every stored part of the body with { inlineData } in place. Returns how many parts were
 * replaced. Throws StoredRefError with the status to answer.
 */
export async function resolveStoredRefs(
  request: { contents?: unknown },
  accountId: string | null,
  deps: StoredRefDeps,
): Promise<number> {
  const slots = collectStoredRefs(request);
  if (slots.length === 0) return 0;

  const loaded = new Map<string, { mimeType: string; data: string }>();
  let total = 0;
  for (const slot of slots) {
    const key = `${slot.ref.source}:${slot.ref.id}`;
    if (loaded.has(key)) continue;
    const { bucket, path } = await locate(slot.ref, accountId, deps);
    let bytes: Uint8Array | null;
    try {
      bytes = await deps.download(bucket, path, MAX_STORED_REF_BYTES);
    } catch (e) {
      if (e instanceof TooLargeError) {
        throw new StoredRefError(`A saved reference is larger than ${Math.round(MAX_STORED_REF_BYTES / 1024 / 1024)} MB.`, 413);
      }
      throw new StoredRefError("A saved reference could not be loaded.", 502);
    }
    if (!bytes) throw new StoredRefError("The file of a saved reference is missing.", 404);
    if (bytes.length > MAX_STORED_REF_BYTES) {
      throw new StoredRefError(`A saved reference is larger than ${Math.round(MAX_STORED_REF_BYTES / 1024 / 1024)} MB.`, 413);
    }
    total += bytes.length;
    if (total > MAX_STORED_TOTAL_BYTES) {
      throw new StoredRefError(`The saved references add up to more than ${Math.round(MAX_STORED_TOTAL_BYTES / 1024 / 1024)} MB.`, 413);
    }
    const mimeType = sniffImageType(bytes);
    if (!mimeType) throw new StoredRefError("A saved reference is not a png, jpeg or webp image.", 415);
    loaded.set(key, { mimeType, data: toBase64(bytes) });
  }

  for (const slot of slots) {
    const image = loaded.get(`${slot.ref.source}:${slot.ref.id}`)!;
    slot.parts[slot.index] = { inlineData: { mimeType: image.mimeType, data: image.data } };
  }
  return slots.length;
}
