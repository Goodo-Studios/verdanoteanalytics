/**
 * Contractor invoices (US-043).
 *
 * - The public form at /invoice starts an invoice draft, checks the answers before sending, sends
 *   the Google Form's answers, and thanks the contractor. It never shows the tax answer back.
 * - The staff Invoices page lists invoices, filters by status, client, month and contractor,
 *   shows totals, flags a repeated invoice number on both rows (both stay Submitted), and the
 *   detail view shows the staff-only tax answer and changes the status.
 * Row rules, the staff-only wall and the import are in supabase/tests/contractor_invoices_test.sql;
 * the edge function is in supabase/functions/public-apply/index.test.ts.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InvoiceRow } from "@/features/dashboard/invoicesModel";

const callApply = vi.fn();
const loadInvoices = vi.fn();
const loadInvoiceDetail = vi.fn();
const setInvoiceStatus = vi.fn();

vi.mock("@/features/public-links/applyApi", () => ({
  HONEYPOT_FIELD: "company_website",
  callApply: (...a: unknown[]) => callApply(...a),
}));
vi.mock("@/features/dashboard/invoicesApi", () => ({
  loadInvoices: () => loadInvoices(),
  loadInvoiceDetail: (...a: unknown[]) => loadInvoiceDetail(...a),
  setInvoiceStatus: (...a: unknown[]) => setInvoiceStatus(...a),
  setInvoiceNotes: vi.fn(),
  openInvoiceFile: vi.fn(),
}));
vi.mock("@/features/dashboard/api", () => ({ DashboardError: class extends Error {} }));

import PublicInvoicePage from "@/features/public-links/PublicInvoicePage";
import InvoicesPage from "@/features/dashboard/InvoicesPage";
import {
  EMPTY_INVOICE_FORM,
  INVOICE_LIST_COLUMNS,
  filterInvoices,
  invoiceFormLink,
  invoiceFormProblem,
  invoiceMonth,
  invoicePayload,
  invoiceTotals,
  isMoney,
  DEFAULT_INVOICE_FILTERS,
} from "@/features/dashboard/invoicesModel";

const inv = (id: string, extra: Partial<InvoiceRow> = {}): InvoiceRow => ({
  id, source: "form", legal_name: "Casey Contractor", role: "Creator (UGC)", signed_contract: null, state_or_country: "CO",
  contract_month: "November", expense_category: "Creators", amount_due: 100, amount_due_text: null, payment_terms: "Net 30",
  work_date: "11/3/2026", client_name: "Example Client", hours: null, reimbursement_needed: false, reimbursement_amount: null,
  invoice_due_date: "2026-12-03", invoice_number: "12", invoice_file_path: null, receipt_file_path: null, invoice_links: [],
  receipt_links: [], status: "submitted", status_changed_at: null, status_changed_by: null, staff_notes: null,
  submitted_at: "2026-12-01T18:00:00Z", repeated_invoice_number: false, ...extra,
});

const GOOD = {
  ...EMPTY_INVOICE_FORM, legalName: "Casey Contractor", role: "Creator (UGC)", taxKind: "ssn" as const, state: "CO",
  contractMonth: "November", expenseCategory: "Creators", amountDue: "$1,250.50", paymentTerms: ["Net 30"],
  workDate: "11/3/2026", clientName: "Example Client", invoiceDueDate: "2026-12-03", invoiceNumber: "12",
};

beforeEach(() => {
  callApply.mockReset();
  loadInvoices.mockReset();
  loadInvoiceDetail.mockReset();
  setInvoiceStatus.mockReset();
});

describe("invoice helpers", () => {
  it("checks every required answer", () => {
    const none = { invoice: false, receipt: false };
    expect(invoiceFormProblem(GOOD, none)).toBeNull();
    expect(invoiceFormProblem({ ...GOOD, legalName: " " }, none)).toMatch(/legal name/);
    expect(invoiceFormProblem({ ...GOOD, taxKind: "" }, none)).toMatch(/SSN/);
    expect(invoiceFormProblem({ ...GOOD, taxKind: "entity" }, none)).toMatch(/legal entity/);
    expect(invoiceFormProblem({ ...GOOD, state: "Outside the US" }, none)).toMatch(/country/);
    expect(invoiceFormProblem({ ...GOOD, amountDue: "about 300" }, none)).toMatch(/amount/);
    expect(invoiceFormProblem({ ...GOOD, paymentTerms: [] }, none)).toMatch(/payment terms/);
    expect(invoiceFormProblem({ ...GOOD, invoiceDueDate: "" }, none)).toMatch(/due/);
    expect(invoiceFormProblem({ ...GOOD, invoiceNumber: "" }, none)).toMatch(/invoice number/);
    expect(invoiceFormProblem({ ...GOOD, reimbursementNeeded: "Yes", reimbursementAmount: "40" }, none)).toMatch(/receipt/);
    expect(invoiceFormProblem({ ...GOOD, reimbursementNeeded: "Yes", reimbursementAmount: "40" }, { invoice: false, receipt: true })).toBeNull();
  });

  it("reads money the way the database does", () => {
    expect(isMoney("$1,250.50")).toBe(true);
    expect(isMoney("300")).toBe(true);
    expect(isMoney("0")).toBe(false);
    expect(isMoney("300 USD")).toBe(false);
  });

  it("builds the payload, with the tax answer only in tax_status", () => {
    const p = invoicePayload({ ...GOOD, taxKind: "entity", entityName: " Casey LLC ", state: "Outside the US", country: "Canada", paymentTerms: ["Net 14", "Net 30"] }, { invoice: "invoices/d/invoice/a.pdf", receipt: "invoices/d/receipt/b.pdf" });
    expect(p).toMatchObject({ tax_status: "Legal entity: Casey LLC", state_or_country: "Canada", payment_terms: "Net 14, Net 30", invoice_path: "invoices/d/invoice/a.pdf", receipt_path: null, reimbursement_needed: "No" });
  });

  it("never lists the tax answer", () => {
    expect(INVOICE_LIST_COLUMNS).not.toMatch(/tax/);
  });

  it("files an invoice under its contract month, or the month it was sent", () => {
    expect(invoiceMonth({ contract_month: " october ", submitted_at: "2026-12-01T18:00:00Z" })).toBe("October");
    expect(invoiceMonth({ contract_month: null, submitted_at: "2026-03-08T19:00:00Z" })).toBe("March");
  });

  it("filters by status, client, month and contractor, and totals what is shown", () => {
    const rows = [
      inv("a"),
      inv("b", { status: "paid", client_name: "other client", amount_due: 50, reimbursement_amount: 10 }),
      inv("c", { legal_name: "Other Person", contract_month: "October" }),
    ];
    expect(filterInvoices(rows, { ...DEFAULT_INVOICE_FILTERS, status: "paid" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterInvoices(rows, { ...DEFAULT_INVOICE_FILTERS, client: "Other Client" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterInvoices(rows, { ...DEFAULT_INVOICE_FILTERS, month: "October" }).map((r) => r.id)).toEqual(["c"]);
    expect(filterInvoices(rows, { ...DEFAULT_INVOICE_FILTERS, contractor: "casey contractor" }).map((r) => r.id)).toEqual(["a", "b"]);
    const t = invoiceTotals(rows);
    expect(t.count).toBe(3);
    expect(t.amount).toBe(260);
    expect(t.byStatus.paid).toEqual({ count: 1, amount: 60 });
    expect(t.byStatus.submitted.count).toBe(2);
  });

  it("gives the call sheet a link to the form", () => {
    expect(invoiceFormLink("https://www.verdanote.com")).toBe("https://www.verdanote.com/invoice");
  });
});

describe("the public invoice form", () => {
  const choose = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("starts an invoice draft, sends the answers and says thank you without showing them back", async () => {
    callApply.mockImplementation((body: { action: string }) => Promise.resolve(body.action === "begin" ? { ok: true, data: { draft_id: "d1" } } : { ok: true, data: { ok: true } }));
    render(<PublicInvoicePage />);
    await waitFor(() => expect(callApply).toHaveBeenCalledWith({ kind: "invoice", action: "begin" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my invoice" })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Send my invoice" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/legal name/);
    expect(callApply).toHaveBeenCalledTimes(1);

    choose("Legal name", "Casey Contractor");
    choose(/^Role/, "Creator (UGC)");
    fireEvent.click(screen.getByLabelText(/Legal entity \(LLC or company\)/));
    choose("Legal entity name", "Casey Studio LLC");
    choose(/^State of work/, "CO");
    choose(/^Contract month/, "November");
    choose(/^Expense category/, "Creators");
    choose(/^Total amount due/, "1250.50");
    fireEvent.click(screen.getByLabelText("Net 30"));
    choose(/^Date of work/, "11/3/2026");
    choose(/^Client name/, "Example Client");
    choose(/^Date the invoice is due/, "2026-12-03");
    choose(/^Invoice number/, "12");
    fireEvent.click(screen.getByRole("button", { name: "Send my invoice" }));

    expect(await screen.findByText(/We got your invoice/)).toBeInTheDocument();
    const sent = callApply.mock.calls[1][0];
    expect(sent).toMatchObject({ kind: "invoice", action: "submit", draft_id: "d1", company_website: "" });
    expect(sent.payload).toMatchObject({
      legal_name: "Casey Contractor", tax_status: "Legal entity: Casey Studio LLC", amount_due: "1250.50", payment_terms: "Net 30",
      invoice_number: "12", invoice_path: null, receipt_path: null,
    });
    expect(document.body.textContent).not.toContain("Casey Studio LLC");
  });

  it("names a field the server refuses", async () => {
    callApply.mockImplementation((body: { action: string }) => Promise.resolve(body.action === "begin" ? { ok: true, data: { draft_id: "d1" } } : { ok: false, reason: "invalid", field: "amount_due" }));
    render(<PublicInvoicePage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my invoice" })).toBeEnabled());
    choose("Legal name", "Casey");
    choose(/^Role/, "Other");
    fireEvent.click(screen.getByLabelText(/SSN \(as an individual\)/));
    choose(/^State of work/, "TX");
    choose(/^Contract month/, "May");
    choose(/^Expense category/, "Talent");
    choose(/^Total amount due/, "100");
    fireEvent.click(screen.getByLabelText("Due on receipt"));
    choose(/^Date of work/, "5/1/2026");
    choose(/^Client name/, "Example");
    choose(/^Date the invoice is due/, "2026-05-01");
    choose(/^Invoice number/, "1");
    fireEvent.click(screen.getByRole("button", { name: "Send my invoice" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/total amount due/);
  });
});

describe("the staff Invoices page", () => {
  it("flags invoice number 12 sent twice by the same contractor on both rows, and both stay Submitted", async () => {
    loadInvoices.mockResolvedValue([
      inv("a", { repeated_invoice_number: true }),
      inv("b", { repeated_invoice_number: true, invoice_number: "#12", submitted_at: "2026-12-02T18:00:00Z" }),
      inv("c", { legal_name: "Other Person", status: "paid" }),
    ]);
    render(<InvoicesPage />);
    const a = await screen.findByTestId("invoice-a");
    const b = screen.getByTestId("invoice-b");
    const c = screen.getByTestId("invoice-c");
    expect(within(a).getByText("Repeated invoice number")).toBeInTheDocument();
    expect(within(b).getByText("Repeated invoice number")).toBeInTheDocument();
    expect(within(c).queryByText("Repeated invoice number")).toBeNull();
    expect(within(a).getByTestId("invoice-status")).toHaveTextContent("Submitted");
    expect(within(b).getByTestId("invoice-status")).toHaveTextContent("Submitted");
    expect(screen.getByTestId("invoices-count")).toHaveTextContent("3 shown · 3 in total");
    expect(screen.getByTestId("invoice-form-link")).toHaveTextContent(/\/invoice$/);

    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "paid" } });
    expect(screen.getByTestId("invoices-count")).toHaveTextContent("1 shown · 3 in total");
    expect(screen.getByTestId("invoice-totals")).toHaveTextContent("1 shown, $100");
  });

  it("opens an invoice, shows the staff-only tax answer and moves it to the next status", async () => {
    loadInvoices.mockResolvedValue([inv("a")]);
    loadInvoiceDetail.mockResolvedValue({ taxStatus: "SSN", events: [{ id: 1, from_status: null, to_status: "submitted", changed_by: null, changed_at: "2026-12-01T18:00:00Z", note: "Submitted on the invoice form" }] });
    setInvoiceStatus.mockResolvedValue(undefined);
    render(<InvoicesPage />);
    fireEvent.click(await screen.findByTestId("invoice-a"));
    const detail = await screen.findByTestId("invoice-detail");
    await waitFor(() => expect(within(detail).getByTestId("invoice-tax-status")).toHaveTextContent("SSN"));
    expect(within(detail).getByTestId("invoice-history")).toHaveTextContent("Submitted on the invoice form");
    fireEvent.click(within(detail).getByRole("button", { name: "Mark approved" }));
    await waitFor(() => expect(setInvoiceStatus).toHaveBeenCalledWith("a", "approved"));
    expect(loadInvoices).toHaveBeenCalledTimes(2);
  });

  it("does not load any tax answer for the list", async () => {
    loadInvoices.mockResolvedValue([inv("a")]);
    render(<InvoicesPage />);
    await screen.findByTestId("invoice-a");
    expect(loadInvoiceDetail).not.toHaveBeenCalled();
  });
});
