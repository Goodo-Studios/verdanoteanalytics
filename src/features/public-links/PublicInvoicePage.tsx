// The contractor invoice form at /invoice, opened by anyone. No login, no staff menu. It replaces
// the Google Form behind the "Contracts register" sheet and asks the same questions. It asks
// public-apply (kind invoice) for a draft on load, uploads the invoice and the receipt to signed
// addresses inside that draft's folder of a private bucket, and submits with the draft id. A hidden
// field catches simple bots. The form only sends: it never reads anything back, so the SSN or
// legal-entity answer is never shown again after the submit. Staff review invoices under
// Production > Invoices. Nothing is emailed.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  EMPTY_INVOICE_FORM,
  EXPENSE_CATEGORIES,
  INVOICE_ROLES,
  MONTHS,
  OUTSIDE_US,
  PAYMENT_TERMS,
  US_STATES,
  checkInvoiceFile,
  invoiceFieldProblem,
  invoiceFormProblem,
  invoicePayload,
  type InvoiceForm,
} from "@/features/dashboard/invoicesModel";
import { FAILURE_COPY } from "./publicLinkApi";
import { HONEYPOT_FIELD, callApply, type ApplyResult } from "./applyApi";
import { PublicShell } from "./PublicShell";

const INPUT = "mt-1 block h-11 w-full rounded-md border bg-background px-3";

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="mt-4 block text-sm font-medium">
      {label}
      {children}
      {hint && <span className="mt-1 block text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

type FileKind = "invoice" | "receipt";
interface Uploaded {
  path: string;
  name: string;
}

async function uploadInvoiceFile(draftId: string, fileKind: FileKind, file: File): Promise<ApplyResult<Uploaded>> {
  const ticket = await callApply<{ path: string; bucket: string; token: string | null }>({
    kind: "invoice", action: "upload_url", draft_id: draftId, file_kind: fileKind, size: file.size, mime: file.type,
  });
  if (!ticket.ok) return ticket;
  if (!ticket.data.token) return { ok: false, reason: "error" };
  const { error } = await supabase.storage.from(ticket.data.bucket).uploadToSignedUrl(ticket.data.path, ticket.data.token, file, { contentType: file.type });
  if (error) {
    console.error("Invoice file upload failed", error);
    return { ok: false, reason: "error" };
  }
  return { ok: true, data: { path: ticket.data.path, name: file.name } };
}

const failureText = (reason: string): string => {
  if (reason === "too_many_files") return "That is too many files for one invoice.";
  if (reason === "bad_type") return "Please use a PDF, a photo (JPG, PNG, WebP, HEIC) or a Word file.";
  const copy = FAILURE_COPY[reason as keyof typeof FAILURE_COPY] ?? FAILURE_COPY.error;
  return `${copy.title}. ${copy.body}`;
};

export default function PublicInvoicePage() {
  const [draft, setDraft] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [f, setF] = useState<InvoiceForm>(EMPTY_INVOICE_FORM);
  const [files, setFiles] = useState<Record<FileKind, Uploaded | null>>({ invoice: null, receipt: null });
  const [uploading, setUploading] = useState<FileKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const trap = useRef<HTMLInputElement>(null);

  const begin = async () => {
    setStartError(null);
    const r = await callApply<{ draft_id: string }>({ kind: "invoice", action: "begin" });
    if (r.ok) setDraft(r.data.draft_id);
    else setStartError(FAILURE_COPY[r.reason === "too_many_files" || r.reason === "bad_type" ? "error" : r.reason].body);
  };
  useEffect(() => {
    void begin();
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  type TextKey = "legalName" | "entityName" | "country" | "amountDue" | "workDate" | "clientName" | "hours" | "reimbursementAmount" | "invoiceDueDate" | "invoiceNumber";
  const set = (k: TextKey) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const pick = (k: "role" | "signedContract" | "state" | "contractMonth" | "expenseCategory" | "reimbursementNeeded" | "taxKind") =>
    (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const toggleTerm = (term: string, on: boolean) =>
    setF((p) => ({ ...p, paymentTerms: on ? [...p.paymentTerms, term] : p.paymentTerms.filter((x) => x !== term) }));

  const chooseFile = async (kind: FileKind, file: File | undefined) => {
    if (!file || !draft) return;
    setMessage(null);
    const problem = checkInvoiceFile(file);
    if (problem) return setMessage(problem);
    setUploading(kind);
    const r = await uploadInvoiceFile(draft, kind, file);
    setUploading(null);
    if (r.ok) setFiles((p) => ({ ...p, [kind]: r.data }));
    else setMessage(r.reason === "expired" ? "This page has been open a long time. Please reload it and start again." : failureText(r.reason));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setMessage(null);
    const problem = invoiceFormProblem(f, { invoice: !!files.invoice, receipt: !!files.receipt });
    if (problem) return setMessage(problem);
    setBusy(true);
    const r = await callApply<{ ok: true }>({
      kind: "invoice", action: "submit", draft_id: draft,
      payload: invoicePayload(f, { invoice: files.invoice?.path ?? null, receipt: files.receipt?.path ?? null }),
      [HONEYPOT_FIELD]: trap.current?.value ?? "",
    });
    setBusy(false);
    if (r.ok) return setDone(true);
    if (r.reason === "invalid") return setMessage(invoiceFieldProblem(r.field));
    if (r.reason === "expired") return setMessage("This page has been open a long time. Please reload it and start again.");
    setMessage(failureText(r.reason));
  };

  if (done) {
    return (
      <PublicShell title="Thank you">
        <p role="status" className="text-muted-foreground">We got your invoice. Our team reviews invoices every week and pays them on the terms in your contract.</p>
        <Button type="button" variant="outline" className="mt-4" onClick={() => { setDone(false); setF(EMPTY_INVOICE_FORM); setFiles({ invoice: null, receipt: null }); void begin(); }}>
          Send another invoice
        </Button>
      </PublicShell>
    );
  }
  if (startError) {
    return (
      <PublicShell title="We could not open the form">
        <p role="alert" className="text-muted-foreground">{startError}</p>
        <Button type="button" className="mt-4" onClick={() => void begin()}>Try again</Button>
      </PublicShell>
    );
  }
  return (
    <PublicShell title="Submit an invoice to Goodo Studios">
      <form onSubmit={(e) => void submit(e)} noValidate aria-label="Contractor invoice">
        <p className="text-muted-foreground">For contractors, creators and talent working with Goodo Studios. One invoice per form.</p>
        <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
          <label>Leave this empty<input ref={trap} name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" /></label>
        </div>

        <Field label="Legal name"><input className={INPUT} value={f.legalName} onChange={set("legalName")} maxLength={200} autoComplete="name" /></Field>
        <Field label="Role">
          <select className={INPUT} value={f.role} onChange={pick("role")}>
            <option value="">Choose one</option>
            {INVOICE_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </Field>
        <Field label="Signed contract (optional)" hint="Have you signed your contract with Goodo?">
          <select className={INPUT} value={f.signedContract} onChange={pick("signedContract")}>
            <option value="">Choose one</option>
            <option value="Yes">Yes</option>
            <option value="No">No</option>
          </select>
        </Field>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Working under SSN or legal entity (like an LLC)</legend>
          <span className="block text-xs text-muted-foreground">Only Goodo's finance team sees this answer.</span>
          <label className="mt-1 flex items-center gap-2 text-sm"><input type="radio" name="taxKind" value="ssn" checked={f.taxKind === "ssn"} onChange={pick("taxKind")} /> SSN (as an individual)</label>
          <label className="mt-1 flex items-center gap-2 text-sm"><input type="radio" name="taxKind" value="entity" checked={f.taxKind === "entity"} onChange={pick("taxKind")} /> Legal entity (LLC or company)</label>
        </fieldset>
        {f.taxKind === "entity" && (
          <Field label="Legal entity name"><input className={INPUT} value={f.entityName} onChange={set("entityName")} maxLength={180} /></Field>
        )}
        <Field label="State of work and residence">
          <select className={INPUT} value={f.state} onChange={pick("state")}>
            <option value="">Choose one</option>
            {US_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            <option value={OUTSIDE_US}>{OUTSIDE_US}</option>
          </select>
        </Field>
        {f.state === OUTSIDE_US && (
          <Field label="Country"><input className={INPUT} value={f.country} onChange={set("country")} maxLength={100} autoComplete="country-name" /></Field>
        )}
        <Field label="Contract month">
          <select className={INPUT} value={f.contractMonth} onChange={pick("contractMonth")}>
            <option value="">Choose one</option>
            {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </Field>
        <Field label="Expense category">
          <select className={INPUT} value={f.expenseCategory} onChange={pick("expenseCategory")}>
            <option value="">Choose one</option>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Total amount due (USD)"><input className={INPUT} inputMode="decimal" value={f.amountDue} onChange={set("amountDue")} maxLength={20} placeholder="1250.00" /></Field>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Payment terms</legend>
          <span className="block text-xs text-muted-foreground">These are in the contract you signed with Goodo.</span>
          <div className="mt-1 grid gap-1 sm:grid-cols-2">
            {PAYMENT_TERMS.map((t) => (
              <label key={t} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.paymentTerms.includes(t)} onChange={(e) => toggleTerm(t, e.target.checked)} /> {t}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Date of work" hint="One date, or the first and last day, for example 11/3/2026 - 11/5/2026."><input className={INPUT} value={f.workDate} onChange={set("workDate")} maxLength={200} /></Field>
        <Field label="Client name your work is related to"><input className={INPUT} value={f.clientName} onChange={set("clientName")} maxLength={200} /></Field>
        <Field label="Number of hours (optional)"><input className={INPUT} inputMode="decimal" value={f.hours} onChange={set("hours")} maxLength={40} /></Field>
        <Field label="Reimbursement needed? (optional)" hint="Reimbursements should be agreed on in advance.">
          <select className={INPUT} value={f.reimbursementNeeded} onChange={pick("reimbursementNeeded")}>
            <option value="">Choose one</option>
            <option value="No">No</option>
            <option value="Yes">Yes</option>
          </select>
        </Field>
        {f.reimbursementNeeded === "Yes" && (
          <>
            <Field label="Total reimbursement amount (USD)"><input className={INPUT} inputMode="decimal" value={f.reimbursementAmount} onChange={set("reimbursementAmount")} maxLength={20} /></Field>
            <Field label="Reimbursement receipt" hint="Required for any reimbursement.">
              <input className="mt-1 block w-full text-sm" type="file" accept=".pdf,image/*,.docx" disabled={!draft || uploading !== null} onChange={(e) => void chooseFile("receipt", e.target.files?.[0])} />
              {uploading === "receipt" && <span className="mt-1 block text-xs text-muted-foreground">Uploading...</span>}
              {files.receipt && <span className="mt-1 block text-xs text-muted-foreground" data-testid="receipt-uploaded">Added: {files.receipt.name}</span>}
            </Field>
          </>
        )}
        <Field label="Date the invoice is due to be paid" hint="Based on the work date and the payment terms in your contract."><input className={INPUT} type="date" value={f.invoiceDueDate} onChange={set("invoiceDueDate")} /></Field>
        <Field label="Invoice number" hint="Your own invoice number. Use a new one for each invoice."><input className={INPUT} value={f.invoiceNumber} onChange={set("invoiceNumber")} maxLength={100} /></Field>
        <Field label="Invoice upload (recommended)" hint="PDF, photo or Word file, up to 20 MB.">
          <input className="mt-1 block w-full text-sm" type="file" accept=".pdf,image/*,.docx" disabled={!draft || uploading !== null} onChange={(e) => void chooseFile("invoice", e.target.files?.[0])} />
          {uploading === "invoice" && <span className="mt-1 block text-xs text-muted-foreground">Uploading...</span>}
          {files.invoice && <span className="mt-1 block text-xs text-muted-foreground" data-testid="invoice-uploaded">Added: {files.invoice.name}</span>}
        </Field>

        <div aria-live="polite" className="mt-4 min-h-5 text-sm">{message && <span role="alert" className="text-destructive">{message}</span>}</div>
        <Button type="submit" size="lg" className="mt-2 h-12 w-full" disabled={busy || !draft || uploading !== null}>{busy ? "Sending" : "Send my invoice"}</Button>
      </form>
    </PublicShell>
  );
}
