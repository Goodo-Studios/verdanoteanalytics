// Contractor invoices (PRD US-043, US-044): contractors send invoices on the public form at
// /invoice (no login), and staff review them under Production > Invoices: submitted, approved,
// ready to pay, paid (or rejected). Rows come from the contractor_invoice_list view (migration
// 20261212052932, staff read only). The tax answer is not in that view; the detail view reads it
// from contractor_invoice_private one invoice at a time. Pure helpers only.

/** The public form. It opens on this site with no login. */
export const INVOICE_FORM_PATH = "/invoice";
/**
 * The invoice link. The call sheet (US-013) shows this to talent and crew: when the call sheet's
 * invoice link setting is built, it should default to invoiceFormLink().
 */
export const invoiceFormLink = (origin: string = window.location.origin): string => `${origin}${INVOICE_FORM_PATH}`;

// ------------------------------------------------------------------ form options (match the Google Form)

export const INVOICE_ROLES = ["Creator (UGC)", "Actor (On set talent)", "Other"] as const;
export const EXPENSE_CATEGORIES = ["Creators", "Talent", "Production Help", "Location", "Props", "Other"] as const;
export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;
export const PAYMENT_TERMS = ["Due on receipt", "Net 7", "Net 14", "Net 30", "Other"] as const;
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR",
  "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;
export const OUTSIDE_US = "Outside the US";

export const INVOICE_FILE_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;
export const INVOICE_FILE_MAX_BYTES = 20 * 1024 * 1024;

export interface InvoiceForm {
  legalName: string;
  role: string;
  signedContract: string;
  taxKind: "" | "ssn" | "entity";
  entityName: string;
  state: string;
  country: string;
  contractMonth: string;
  expenseCategory: string;
  amountDue: string;
  paymentTerms: string[];
  workDate: string;
  clientName: string;
  hours: string;
  reimbursementNeeded: "" | "Yes" | "No";
  reimbursementAmount: string;
  invoiceDueDate: string;
  invoiceNumber: string;
}

export const EMPTY_INVOICE_FORM: InvoiceForm = {
  legalName: "", role: "", signedContract: "", taxKind: "", entityName: "", state: "", country: "",
  contractMonth: "", expenseCategory: "", amountDue: "", paymentTerms: [], workDate: "", clientName: "",
  hours: "", reimbursementNeeded: "", reimbursementAmount: "", invoiceDueDate: "", invoiceNumber: "",
};

const MONEY = /^\$?\s*\d[\d,]*(\.\d{1,2})?$/;
export const isMoney = (s: string): boolean => MONEY.test(s.trim()) && Number(s.replace(/[$,\s]/g, "")) > 0;

/** The first problem with the answers, in form order, as a plain sentence. Null when it can be sent. */
export function invoiceFormProblem(f: InvoiceForm, files: { invoice: boolean; receipt: boolean }): string | null {
  if (!f.legalName.trim()) return "Please enter your legal name.";
  if (!f.role) return "Please choose your role.";
  if (!f.taxKind) return "Please say whether you work under your SSN or a legal entity.";
  if (f.taxKind === "entity" && !f.entityName.trim()) return "Please enter the name of your legal entity.";
  if (!f.state) return "Please choose the state you work and live in.";
  if (f.state === OUTSIDE_US && !f.country.trim()) return "Please enter the country you work and live in.";
  if (!f.contractMonth) return "Please choose the contract month.";
  if (!f.expenseCategory) return "Please choose an expense category.";
  if (!isMoney(f.amountDue)) return "Please enter the total amount due as a number, for example 1250.00.";
  if (f.paymentTerms.length === 0) return "Please choose your payment terms.";
  if (!f.workDate.trim()) return "Please enter the date of work.";
  if (!f.clientName.trim()) return "Please enter the client your work is for.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.invoiceDueDate)) return "Please choose the date the invoice is due.";
  if (!f.invoiceNumber.trim()) return "Please enter your invoice number.";
  if (f.reimbursementNeeded === "Yes") {
    if (!isMoney(f.reimbursementAmount)) return "Please enter the total reimbursement amount.";
    if (!files.receipt) return "Please add the receipt for your reimbursement.";
  }
  return null;
}

/** What the form sends. The tax answer goes in tax_status and is never sent back. */
export function invoicePayload(f: InvoiceForm, paths: { invoice: string | null; receipt: string | null }): Record<string, string | null> {
  const reimb = f.reimbursementNeeded === "Yes";
  return {
    legal_name: f.legalName.trim(),
    role: f.role,
    signed_contract: f.signedContract || null,
    tax_status: f.taxKind === "ssn" ? "SSN" : `Legal entity: ${f.entityName.trim()}`,
    state_or_country: f.state === OUTSIDE_US ? f.country.trim() : f.state,
    contract_month: f.contractMonth,
    expense_category: f.expenseCategory,
    amount_due: f.amountDue.trim(),
    payment_terms: f.paymentTerms.join(", "),
    work_date: f.workDate.trim(),
    client_name: f.clientName.trim(),
    hours: f.hours.trim() || null,
    reimbursement_needed: reimb ? "Yes" : "No",
    reimbursement_amount: reimb ? f.reimbursementAmount.trim() : null,
    invoice_due_date: f.invoiceDueDate,
    invoice_number: f.invoiceNumber.trim(),
    invoice_path: paths.invoice,
    receipt_path: reimb ? paths.receipt : null,
  };
}

const FIELD_COPY: Record<string, string> = {
  legal_name: "Please enter your legal name.",
  role: "Please choose your role.",
  tax_status: "Please say whether you work under your SSN or a legal entity.",
  state_or_country: "Please enter where you work and live.",
  contract_month: "Please choose the contract month.",
  expense_category: "Please choose an expense category.",
  amount_due: "Please enter the total amount due as a number.",
  payment_terms: "Please choose your payment terms.",
  work_date: "Please enter the date of work.",
  client_name: "Please enter the client your work is for.",
  invoice_due_date: "Please choose the date the invoice is due.",
  invoice_number: "Please enter your invoice number.",
  reimbursement_amount: "Please enter the total reimbursement amount.",
  receipt: "Please add the receipt for your reimbursement.",
  files: "One of the files did not upload. Please add it again.",
};
export const invoiceFieldProblem = (field: string | undefined): string =>
  (field && FIELD_COPY[field]) || "Something in the form could not be read. Please check it and send again.";

/** The plain sentence for a file that cannot be used, or null when it is fine. */
export function checkInvoiceFile(file: { type: string; size: number }): string | null {
  if (!(INVOICE_FILE_TYPES as readonly string[]).includes(file.type)) return "Please use a PDF, a photo (JPG, PNG, WebP, HEIC) or a Word file.";
  if (file.size > INVOICE_FILE_MAX_BYTES) return "That file is over 20 MB. Please use a smaller one.";
  if (file.size < 1) return "That file is empty.";
  return null;
}

// ------------------------------------------------------------------ staff list

export const INVOICE_STATUSES = ["submitted", "approved", "ready_to_pay", "paid", "rejected"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const STATUS_LABELS: Record<InvoiceStatus, string> = {
  submitted: "Submitted",
  approved: "Approved",
  ready_to_pay: "Ready to pay",
  paid: "Paid",
  rejected: "Rejected",
};
/** The usual next step for each status, for the one-click button on the detail view. */
export const NEXT_STATUS: Partial<Record<InvoiceStatus, InvoiceStatus>> = {
  submitted: "approved",
  approved: "ready_to_pay",
  ready_to_pay: "paid",
};

export interface InvoiceRow {
  id: string;
  source: "form" | "sheet";
  legal_name: string;
  role: string | null;
  signed_contract: string | null;
  state_or_country: string | null;
  contract_month: string | null;
  expense_category: string | null;
  amount_due: number | null;
  amount_due_text: string | null;
  payment_terms: string | null;
  work_date: string | null;
  client_name: string | null;
  hours: string | null;
  reimbursement_needed: boolean | null;
  reimbursement_amount: number | null;
  invoice_due_date: string | null;
  invoice_number: string | null;
  invoice_file_path: string | null;
  receipt_file_path: string | null;
  invoice_links: string[];
  receipt_links: string[];
  status: InvoiceStatus;
  status_changed_at: string | null;
  status_changed_by: string | null;
  staff_notes: string | null;
  submitted_at: string;
  repeated_invoice_number: boolean;
}

/** Every list column. The tax answer is deliberately not one of them. */
export const INVOICE_LIST_COLUMNS =
  "id, source, legal_name, role, signed_contract, state_or_country, contract_month, expense_category, amount_due, amount_due_text, " +
  "payment_terms, work_date, client_name, hours, reimbursement_needed, reimbursement_amount, invoice_due_date, invoice_number, " +
  "invoice_file_path, receipt_file_path, invoice_links, receipt_links, status, status_changed_at, status_changed_by, staff_notes, " +
  "submitted_at, repeated_invoice_number";

export interface InvoiceFilters {
  search: string;
  status: string;
  client: string;
  month: string;
  contractor: string;
}
export const DEFAULT_INVOICE_FILTERS: InvoiceFilters = { search: "", status: "", client: "", month: "", contractor: "" };

const norm = (s: string | null | undefined): string => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The month an invoice belongs to: its contract month, or the month it was sent in when that is blank. */
export function invoiceMonth(r: Pick<InvoiceRow, "contract_month" | "submitted_at">): string {
  const m = MONTHS.find((x) => norm(x) === norm(r.contract_month));
  if (m) return m;
  const d = new Date(r.submitted_at);
  return Number.isNaN(d.getTime()) ? "" : MONTHS[d.getUTCMonth()];
}

export function filterInvoices(rows: InvoiceRow[], f: InvoiceFilters): InvoiceRow[] {
  const q = norm(f.search);
  return rows.filter((r) => {
    if (f.status && r.status !== f.status) return false;
    if (f.client && norm(r.client_name) !== norm(f.client)) return false;
    if (f.contractor && norm(r.legal_name) !== norm(f.contractor)) return false;
    if (f.month && invoiceMonth(r) !== f.month) return false;
    if (q) {
      const hay = [r.legal_name, r.client_name, r.invoice_number, r.role, r.expense_category, r.staff_notes].map(norm).join(" ");
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Distinct values in a column, spelled the way they first appear, sorted. */
export function optionsOf(rows: InvoiceRow[], pick: (r: InvoiceRow) => string | null): string[] {
  const seen = new Map<string, string>();
  for (const r of rows) {
    const v = (pick(r) ?? "").trim().replace(/\s+/g, " ");
    if (v && !seen.has(norm(v))) seen.set(norm(v), v);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** What one invoice asks for in total: amount due plus any reimbursement. */
export const invoiceTotal = (r: Pick<InvoiceRow, "amount_due" | "reimbursement_amount">): number =>
  Number(r.amount_due ?? 0) + Number(r.reimbursement_amount ?? 0);

export interface InvoiceTotals {
  count: number;
  amount: number;
  byStatus: Record<InvoiceStatus, { count: number; amount: number }>;
}
export function invoiceTotals(rows: InvoiceRow[]): InvoiceTotals {
  const byStatus = Object.fromEntries(INVOICE_STATUSES.map((s) => [s, { count: 0, amount: 0 }])) as InvoiceTotals["byStatus"];
  let amount = 0;
  for (const r of rows) {
    const t = invoiceTotal(r);
    amount += t;
    const b = byStatus[r.status];
    if (b) {
      b.count += 1;
      b.amount += t;
    }
  }
  return { count: rows.length, amount, byStatus };
}

/** Links to Drive files from the sheet, kept only when they are http(s). */
export const safeLinks = (links: string[] | null | undefined): string[] =>
  (links ?? []).filter((l) => /^https?:\/\/\S+$/i.test(l.trim()));

export function formatSent(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Denver" });
}
