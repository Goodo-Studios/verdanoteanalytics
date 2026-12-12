// Reads and status changes for the Invoices page. contractor_invoice_list is staff read only
// (migration 20261212052932). The tax answer is read one invoice at a time from
// contractor_invoice_private, only when staff open the detail view. A status change goes through
// set_contractor_invoice_status, which records who and when.
import { supabase } from "@/integrations/supabase/client";
import { db, unwrap, unwrapOne } from "./api";
import { INVOICE_LIST_COLUMNS, type InvoiceRow, type InvoiceStatus } from "./invoicesModel";

const PAGE = 1000;

export async function loadInvoices(): Promise<InvoiceRow[]> {
  const rows: InvoiceRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = await unwrap(
      db.from("contractor_invoice_list").select<InvoiceRow[]>(INVOICE_LIST_COLUMNS).order("submitted_at", { ascending: false }).range(from, from + PAGE - 1),
    );
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

export interface InvoiceEvent {
  id: number;
  from_status: InvoiceStatus | null;
  to_status: InvoiceStatus;
  changed_by: string | null;
  changed_at: string;
  note: string | null;
}

export interface InvoiceDetail {
  taxStatus: string | null;
  events: InvoiceEvent[];
}

export async function loadInvoiceDetail(id: string): Promise<InvoiceDetail> {
  const [priv, events] = await Promise.all([
    unwrapOne(db.from("contractor_invoice_private").select<{ tax_status: string | null }[]>("tax_status").eq("invoice_id", id).maybeSingle()),
    unwrap(
      db.from("contractor_invoice_status_events").select<InvoiceEvent[]>("id, from_status, to_status, changed_by, changed_at, note")
        .eq("invoice_id", id).order("changed_at", { ascending: true }),
    ),
  ]);
  return { taxStatus: priv?.tax_status ?? null, events };
}

export async function setInvoiceStatus(id: string, status: InvoiceStatus, note?: string): Promise<void> {
  await unwrap(db.rpc("set_contractor_invoice_status", { p_invoice_id: id, p_status: status, p_note: note ?? null }));
}

export async function setInvoiceNotes(id: string, notes: string): Promise<void> {
  await unwrap(db.rpc("set_contractor_invoice_notes", { p_invoice_id: id, p_notes: notes }));
}

/** A short-lived address to open an uploaded invoice or receipt. Staff only (storage policy). */
export async function openInvoiceFile(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("contractor-invoices").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw new Error("Could not open that file.");
  return data.signedUrl;
}
