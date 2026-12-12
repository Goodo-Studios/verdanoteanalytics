// The public contractor invoice form, behind the `public-apply` function (kind "invoice").
// It replaces the Google Form behind the "Contracts register" sheet (PRD US-043).
//
// begin       makes a draft (one per form fill) and returns its id
// upload_url  checks size and type, then makes a signed upload address for one file inside
//             invoices/<draft id>/<invoice|receipt>/ in the private contractor-invoices bucket
// submit      checks that the named files are in this draft's folder, then hands the answers to
//             contractor_invoice_submit, which validates and writes the invoice (status submitted)
//
// Same protection as the application forms: the draft id (two hours, used once), limits per
// address, a hidden field and a three second minimum fill time. Nothing is read back: the answer
// to a submit is only { ok: true }, so the tax answer never comes back to the browser.
import { jsonResponse, rateHit, tooMany } from "./public-link.ts";
import { HONEYPOT_FIELD } from "./public-apply.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export const INVOICE_BUCKET = "contractor-invoices";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const INVOICE_FILE_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

function randomName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function beginInvoice(db: Db, ip: string): Promise<Response> {
  if (!(await rateHit(db, `invoice-begin:${ip}`, 10, 3600))) return tooMany(3600);
  const { data, error } = await db.rpc("contractor_invoice_begin", { p_ip_hash: ip });
  if (error) return jsonResponse({ error: "server_error" }, 500);
  if (!data) return tooMany(3600);
  return jsonResponse({ draft_id: data });
}

export async function invoiceUploadUrl(db: Db, ip: string, body: Record<string, unknown>): Promise<Response> {
  const draftId = str(body.draft_id);
  const fileKind = str(body.file_kind);
  const mime = str(body.mime)?.toLowerCase() ?? "";
  const size = typeof body.size === "number" && Number.isFinite(body.size) ? Math.floor(body.size) : 0;
  if (!draftId || !UUID.test(draftId) || (fileKind !== "invoice" && fileKind !== "receipt")) return jsonResponse({ error: "invalid" }, 400);
  if (!INVOICE_FILE_TYPES[mime]) return jsonResponse({ error: "bad_type" }, 400);
  if (!(await rateHit(db, `invoice-upload:${ip}`, 30, 3600))) return tooMany(3600);
  const { data, error } = await db.rpc("contractor_invoice_reserve_file", { p_draft_id: draftId, p_size: size, p_mime: mime });
  if (error || !data) return jsonResponse({ error: "server_error" }, 500);
  switch (data.status) {
    case "ok": break;
    case "not_found": return jsonResponse({ error: "not_found" }, 404);
    case "expired": case "used": return jsonResponse({ error: "expired" }, 410);
    case "too_many": return jsonResponse({ error: "too_many_files" }, 400);
    case "too_large": return jsonResponse({ error: "too_large" }, 413);
    default: return jsonResponse({ error: "bad_type" }, 400);
  }
  const path = `invoices/${draftId}/${fileKind}/${randomName()}.${INVOICE_FILE_TYPES[mime]}`;
  const { data: signed, error: signError } = await db.storage.from(INVOICE_BUCKET).createSignedUploadUrl(path);
  if (signError || !signed?.signedUrl) return jsonResponse({ error: "server_error" }, 500);
  return jsonResponse({ path, bucket: INVOICE_BUCKET, upload_url: signed.signedUrl, token: signed.token ?? null });
}

/** True when `path` is a real file in this draft's folder for that kind of file. */
async function fileExists(db: Db, draftId: string, fileKind: "invoice" | "receipt", path: string): Promise<boolean> {
  const folder = `invoices/${draftId}/${fileKind}`;
  if (!path.startsWith(`${folder}/`)) return false;
  const { data } = await db.storage.from(INVOICE_BUCKET).list(folder, { limit: 100 });
  return (Array.isArray(data) ? data : []).some((o: { name?: string }) => `${folder}/${o.name}` === path);
}

export async function submitInvoice(db: Db, ip: string, body: Record<string, unknown>): Promise<Response> {
  const draftId = str(body.draft_id);
  if (!draftId || !UUID.test(draftId)) return jsonResponse({ error: "invalid" }, 400);
  const trap = body[HONEYPOT_FIELD];
  if (trap !== undefined && trap !== null && String(trap).trim() !== "") return jsonResponse({ ok: true });
  if (!(await rateHit(db, `invoice-submit:${ip}`, 10, 3600))) return tooMany(3600);
  const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? (body.payload as Record<string, unknown>) : null;
  if (!payload) return jsonResponse({ error: "invalid", field: "payload" }, 400);

  const invoicePath = str(payload.invoice_path);
  const receiptPath = str(payload.receipt_path);
  if (invoicePath && !(await fileExists(db, draftId, "invoice", invoicePath))) return jsonResponse({ error: "invalid", field: "files" }, 400);
  if (receiptPath && !(await fileExists(db, draftId, "receipt", receiptPath))) return jsonResponse({ error: "invalid", field: "files" }, 400);

  const { data, error } = await db.rpc("contractor_invoice_submit", {
    p_draft_id: draftId, p_ip_hash: ip, p_payload: payload, p_invoice_path: invoicePath, p_receipt_path: receiptPath,
  });
  if (error || typeof data !== "string") return jsonResponse({ error: "server_error" }, 500);
  if (data === "ok" || data === "too_fast") return jsonResponse({ ok: true });
  if (data === "not_found") return jsonResponse({ error: "not_found" }, 404);
  if (data === "expired" || data === "used") return jsonResponse({ error: "expired" }, 410);
  if (data === "too_many") return tooMany(3600);
  if (data.startsWith("invalid:")) return jsonResponse({ error: "invalid", field: data.slice(8) }, 400);
  return jsonResponse({ error: "server_error" }, 500);
}
