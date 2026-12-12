// Reads and writes for the studio inventory (US-026): Bins and Products under Production. Every
// write goes through a checked function from migration 20261212144702, which refuses anyone who
// is not builder or employee; signed-in staff hold only a read grant on the tables. Photos live in
// the private inventory-photos bucket (staff read and write) and are shown through signed links.
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/pagedSelect";
import { DashboardError, db, unwrap, unwrapOne } from "./api";
import { loadProps } from "./propsApi";
import type { Prop } from "./propsModel";
import {
  PHOTO_BUCKET,
  fitSize,
  photoPath,
  type BinKind,
  type ClientOption,
  type ClientProduct,
  type Condition,
  type ProductItem,
  type StorageBin,
} from "./inventoryModel";

export interface InventoryData {
  bins: StorageBin[];
  products: ClientProduct[];
  items: ProductItem[];
  props: Prop[];
  clients: ClientOption[];
}

const BIN_COLUMNS = "id, code, kind, area, notes, active";
const PRODUCT_COLUMNS = "id, client_slug, name, active";
const ITEM_COLUMNS = "id, client_product_id, bin_id, quantity, condition, received_on, notes, photo_path, outcome, checked_at, updated_at";

export const loadBins = () => unwrap(db.from("storage_bins").select<StorageBin[]>(BIN_COLUMNS).order("code"));
export const loadClientProducts = (clientSlug = "") => fetchAllPages<ClientProduct>((from, to) => {
  const query = db.from("client_products").select<ClientProduct[]>(PRODUCT_COLUMNS);
  return unwrap((clientSlug ? query.eq("client_slug", clientSlug) : query).order("name").order("id").range(from, to));
});
export const loadProductItems = () => unwrap(db.from("product_inventory").select<ProductItem[]>(ITEM_COLUMNS).order("updated_at", { ascending: false }));
export const loadClientOptions = () => unwrap(db.from("clients").select<ClientOption[]>("slug, name, active").order("name"));

export async function loadInventory(): Promise<InventoryData> {
  const [bins, products, items, props, clients] = await Promise.all([loadBins(), loadClientProducts(), loadProductItems(), loadProps(), loadClientOptions()]);
  return { bins, products, items, props, clients };
}

export interface BinArgs {
  code: string;
  kind: BinKind;
  area: string | null;
  notes: string | null;
  active: boolean;
}

export async function saveBin(id: string | null, a: BinArgs): Promise<StorageBin> {
  const row = await unwrapOne(db.rpc<StorageBin>("save_storage_bin", { p_id: id, p_code: a.code, p_kind: a.kind, p_area: a.area, p_notes: a.notes, p_active: a.active }));
  if (!row?.id) throw new DashboardError({ message: "The bin was not saved." });
  return row;
}

/** Adds a product to a client's list (or returns the one with that name), or renames or (de)activates one. */
export async function saveClientProduct(id: string | null, clientSlug: string, name: string, active = true): Promise<ClientProduct> {
  const row = await unwrapOne(db.rpc<ClientProduct>("save_client_product", { p_id: id, p_client_slug: clientSlug, p_name: name, p_active: active }));
  if (!row?.id) throw new DashboardError({ message: "The product was not saved." });
  return row;
}

export interface ProductItemArgs {
  client_product_id: string;
  bin_id: string | null;
  quantity: number;
  condition: Condition | null;
  received_on: string | null;
  notes: string | null;
  photo_path: string | null;
}

export async function saveProductItem(id: string | null, a: ProductItemArgs): Promise<ProductItem> {
  const row = await unwrapOne(db.rpc<ProductItem>("save_product_inventory", {
    p_id: id, p_client_product_id: a.client_product_id, p_bin_id: a.bin_id, p_quantity: a.quantity, p_condition: a.condition,
    p_received_on: a.received_on, p_notes: a.notes, p_photo_path: a.photo_path,
  }));
  if (!row?.id) throw new DashboardError({ message: "The product was not saved." });
  return row;
}

export async function deleteProductItem(id: string): Promise<void> {
  await unwrap(db.rpc("delete_product_inventory", { p_id: id }));
}

export async function setPropInventory(id: string, quantity: number, condition: Condition | null, photo: string | null): Promise<void> {
  await unwrap(db.rpc("set_prop_inventory", { p_id: id, p_quantity: quantity, p_condition: condition, p_photo_path: photo }));
}

export async function moveItem(kind: "prop" | "product", id: string, binId: string | null): Promise<void> {
  await unwrap(db.rpc("move_inventory_item", { p_kind: kind, p_id: id, p_bin_id: binId }));
}

/** 'here' (seen in its bin) or an outcome (gone). */
export async function markItem(kind: "prop" | "product", id: string, state: string): Promise<void> {
  await unwrap(db.rpc("mark_inventory_item", { p_kind: kind, p_id: id, p_state: state }));
}

// ---------------------------------------------------------------- photos

/** Cuts a phone photo down to a JPEG of at most 1600 px on the longest side. Falls back to the file as it is. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = fitSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob ?? file;
  } catch {
    return file;
  }
}

/** Uploads a photo for an item and returns its storage path. */
export async function uploadPhoto(kind: "prop" | "product", id: string, file: File): Promise<string> {
  const blob = await shrinkPhoto(file);
  const type = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
  const path = photoPath(kind, id, crypto.randomUUID());
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: type, upsert: false });
  if (error) throw new DashboardError({ message: `The photo did not upload: ${error.message}` });
  return path;
}

/** Signed links (one hour) for the given photo paths, keyed by path. */
export async function signedPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(unique, 3600);
  if (error || !data) return {};
  const out: Record<string, string> = {};
  for (const d of data) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
  return out;
}

export async function removePhoto(path: string): Promise<void> {
  await supabase.storage.from(PHOTO_BUCKET).remove([path]);
}
