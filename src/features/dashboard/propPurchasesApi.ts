// Reads and writes for Production > Prop purchases (US-051). Every call runs through the signed-in
// user's session, so the staff-only row rules on prop_purchases and the prop-receipts bucket decide
// what happens (client logins and signed-out visitors get nothing).
import { supabase } from "@/integrations/supabase/client";
import { DashboardError, db, unwrap } from "./api";
import { PURCHASE_COLUMNS, RECEIPT_BUCKET, receiptPath, receiptProblem, type PropPurchase, type PurchaseValues } from "./propPurchasesModel";

export const loadPurchases = () => unwrap(db.from("prop_purchases").select<PropPurchase[]>(PURCHASE_COLUMNS).order("purchased_on", { ascending: false }).range(0, 4999));

/** Adds a purchase, or saves changes to one. A save that changed no row is an error, never a silent no-op. */
export async function savePurchase(id: string | null, v: PurchaseValues, receipt: string | null | undefined): Promise<PropPurchase> {
  const row: Record<string, unknown> = { ...v };
  if (receipt !== undefined) row.receipt_path = receipt;
  const rows = id
    ? await unwrap(db.from("prop_purchases").update<PropPurchase[]>(row).eq("id", id).select(PURCHASE_COLUMNS))
    : await unwrap(db.from("prop_purchases").insert<PropPurchase[]>(row).select(PURCHASE_COLUMNS));
  if (!rows.length) throw new DashboardError({ message: "The purchase was not saved: it is gone or you no longer have access." });
  return rows[0];
}

export async function setMatched(id: string, matched: boolean): Promise<void> {
  const rows = await unwrap(db.from("prop_purchases").update<{ id: string }[]>({ mercury_matched: matched }).eq("id", id).select("id"));
  if (!rows.length) throw new DashboardError({ message: "The flag was not saved: the purchase is gone or you no longer have access." });
}

export async function deletePurchase(id: string): Promise<void> {
  await unwrap(db.from("prop_purchases").delete().eq("id", id));
}

/** Uploads a receipt and returns its storage path. */
export async function uploadReceipt(file: File, today: string): Promise<string> {
  const problem = receiptProblem(file);
  if (problem) throw new DashboardError({ message: problem });
  const path = receiptPath(today, crypto.randomUUID(), file.type);
  const { error } = await supabase.storage.from(RECEIPT_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new DashboardError({ message: `The receipt did not upload: ${error.message}` });
  return path;
}

/** One-hour signed link for a receipt, or null when it cannot be signed. */
export async function receiptUrl(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from(RECEIPT_BUCKET).createSignedUrl(path, 3600);
  return error || !data ? null : data.signedUrl;
}

export async function removeReceipt(path: string): Promise<void> {
  await supabase.storage.from(RECEIPT_BUCKET).remove([path]);
}
