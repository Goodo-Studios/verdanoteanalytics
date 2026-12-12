// Invoices: staff page under Production. Contractor invoices sent on the public form (/invoice)
// and the history imported from the "Contracts register" sheet, newest first. Filters by status,
// client, month and contractor, with totals for what is shown. A repeated invoice number from the
// same contractor is flagged on every such row and never rejected. Opening a row shows every
// answer, the files, the status history and, for staff only, the SSN or legal-entity answer.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, ErrorState, FilterBar, LoadingState, PageHeader, PageShell, SelectField, fmt$, type DataColumn } from "@/components/page-kit";
import { DashboardError } from "./api";
import { RecordModal } from "./RecordModal";
import { loadInvoiceDetail, loadInvoices, openInvoiceFile, setInvoiceNotes, setInvoiceStatus, type InvoiceDetail } from "./invoicesApi";
import {
  DEFAULT_INVOICE_FILTERS,
  INVOICE_STATUSES,
  MONTHS,
  NEXT_STATUS,
  STATUS_LABELS,
  filterInvoices,
  formatSent,
  invoiceFormLink,
  invoiceMonth,
  invoiceTotal,
  invoiceTotals,
  optionsOf,
  safeLinks,
  type InvoiceFilters,
  type InvoiceRow,
  type InvoiceStatus,
} from "./invoicesModel";
import { errorText } from "./model";

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return errorText(e.code, e.message || fallback);
  return e instanceof Error ? e.message : fallback;
}

export function RepeatedFlag() {
  return <span className="rounded bg-amber-100 px-1 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">Repeated invoice number</span>;
}

function amountCell(r: InvoiceRow) {
  if (r.amount_due === null) return <span className="text-xs text-muted-foreground">{r.amount_due_text ?? "None given"}</span>;
  return (
    <>
      <div>{fmt$(invoiceTotal(r))}</div>
      {r.reimbursement_amount ? <div className="text-xs text-muted-foreground">incl. {fmt$(Number(r.reimbursement_amount))} reimbursement</div> : null}
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-2 border-b py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="col-span-2 whitespace-pre-line break-words">{children || <span className="text-muted-foreground">None</span>}</dd>
    </div>
  );
}

function InvoiceDetailView({ row, onChanged }: { row: InvoiceRow; onChanged: () => Promise<void> }) {
  const [detail, setDetail] = useState<InvoiceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState(row.staff_notes ?? "");

  const load = useCallback(async () => {
    try {
      setDetail(await loadInvoiceDetail(row.id));
    } catch (e) {
      setError(messageOf(e, "Could not load this invoice."));
    }
  }, [row.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = async (status: InvoiceStatus) => {
    setBusy(true);
    setError(null);
    try {
      await setInvoiceStatus(row.id, status);
      await onChanged();
      await load();
    } catch (e) {
      setError(messageOf(e, "Could not change the status."));
    }
    setBusy(false);
  };
  const saveNotes = async () => {
    setBusy(true);
    setError(null);
    try {
      await setInvoiceNotes(row.id, notes);
      await onChanged();
    } catch (e) {
      setError(messageOf(e, "Could not save the notes."));
    }
    setBusy(false);
  };
  const open = async (path: string) => {
    try {
      window.open(await openInvoiceFile(path), "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(messageOf(e, "Could not open that file."));
    }
  };

  const next = NEXT_STATUS[row.status];
  const links = safeLinks(row.invoice_links);
  const receipts = safeLinks(row.receipt_links);
  return (
    <div className="space-y-4" data-testid="invoice-detail">
      <div>
        <h2 className="text-lg font-semibold">{row.legal_name}</h2>
        <p className="text-sm text-muted-foreground">
          Invoice {row.invoice_number || "with no number"} · {STATUS_LABELS[row.status]} · sent {formatSent(row.submitted_at)}
          {row.source === "sheet" ? " · from the Contracts register sheet" : ""}
        </p>
        {row.repeated_invoice_number && <div className="mt-1"><RepeatedFlag /></div>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {next && <Button type="button" size="sm" disabled={busy} onClick={() => void change(next)}>Mark {STATUS_LABELS[next].toLowerCase()}</Button>}
        <SelectField label="Set status" value={row.status} onChange={(e) => void change(e.target.value as InvoiceStatus)} disabled={busy}
          options={INVOICE_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))} />
      </div>
      <dl>
        <Row label="Role">{row.role}</Row>
        <Row label="Client">{row.client_name}</Row>
        <Row label="Contract month">{row.contract_month}</Row>
        <Row label="Expense category">{row.expense_category}</Row>
        <Row label="Amount due">{row.amount_due === null ? row.amount_due_text : fmt$(Number(row.amount_due))}</Row>
        <Row label="Reimbursement">{row.reimbursement_needed ? `Yes, ${fmt$(Number(row.reimbursement_amount ?? 0))}` : row.reimbursement_needed === false ? "No" : null}</Row>
        <Row label="Payment terms">{row.payment_terms}</Row>
        <Row label="Date of work">{row.work_date}</Row>
        <Row label="Hours">{row.hours}</Row>
        <Row label="Invoice due">{row.invoice_due_date}</Row>
        <Row label="State or country">{row.state_or_country}</Row>
        <Row label="Signed contract">{row.signed_contract}</Row>
        <Row label="SSN or legal entity (staff only)">
          <span data-testid="invoice-tax-status">{detail ? detail.taxStatus : "Loading..."}</span>
        </Row>
        <Row label="Invoice file">
          {row.invoice_file_path && <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => void open(row.invoice_file_path!)}>Open invoice</Button>}
          {links.map((l, i) => <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="block text-primary underline">Invoice file {links.length > 1 ? i + 1 : ""} (Drive)</a>)}
        </Row>
        <Row label="Receipt">
          {row.receipt_file_path && <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => void open(row.receipt_file_path!)}>Open receipt</Button>}
          {receipts.map((l, i) => <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="block text-primary underline">Receipt {receipts.length > 1 ? i + 1 : ""} (Drive)</a>)}
        </Row>
      </dl>
      <label className="block text-sm font-medium">
        Staff notes
        <textarea className="mt-1 block w-full rounded-md border bg-background p-2 text-sm" rows={3} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <Button type="button" size="sm" variant="outline" disabled={busy || notes === (row.staff_notes ?? "")} onClick={() => void saveNotes()}>Save notes</Button>
      <div>
        <h3 className="text-sm font-medium">Status history</h3>
        <ul className="mt-1 space-y-1 text-sm" data-testid="invoice-history">
          {(detail?.events ?? []).map((ev) => (
            <li key={ev.id}>
              {formatSent(ev.changed_at)}: {ev.from_status ? `${STATUS_LABELS[ev.from_status]} to ` : ""}{STATUS_LABELS[ev.to_status]}
              {ev.changed_by ? " by a team member" : ""}{ev.note ? ` (${ev.note})` : ""}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function InvoicesPage() {
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [filters, setFilters] = useState<InvoiceFilters>(DEFAULT_INVOICE_FILTERS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const link = invoiceFormLink();

  const load = useCallback(async () => {
    try {
      setRows(await loadInvoices());
      setLoadError(null);
    } catch (e) {
      setLoadError(messageOf(e, "Could not load invoices."));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const all = useMemo(() => rows ?? [], [rows]);
  const shown = useMemo(() => filterInvoices(all, filters), [all, filters]);
  const totals = useMemo(() => invoiceTotals(shown), [shown]);
  const clients = useMemo(() => optionsOf(all, (r) => r.client_name), [all]);
  const contractors = useMemo(() => optionsOf(all, (r) => r.legal_name), [all]);
  const opened = all.find((r) => r.id === openId) ?? null;
  const set = (patch: Partial<InvoiceFilters>) => setFilters((f) => ({ ...f, ...patch }));

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Link copied.");
    } catch (e) {
      console.error("Copying the invoice link failed", e);
      setNotice("Could not copy. Select the link and copy it by hand.");
    }
  };

  const columns: DataColumn<InvoiceRow>[] = [
    {
      key: "contractor",
      header: "Contractor",
      sortValue: (r) => r.legal_name.toLowerCase(),
      cell: (r) => (
        <>
          <div className="font-medium">{r.legal_name}</div>
          <div className="text-xs text-muted-foreground">{r.role}</div>
        </>
      ),
    },
    { key: "client", header: "Client", sortValue: (r) => (r.client_name ?? "").toLowerCase(), cell: (r) => r.client_name },
    {
      key: "number",
      header: "Invoice #",
      cell: (r) => (
        <>
          <div>{r.invoice_number}</div>
          {r.repeated_invoice_number && <RepeatedFlag />}
        </>
      ),
    },
    { key: "month", header: "Month", sortValue: (r) => MONTHS.indexOf(invoiceMonth(r) as (typeof MONTHS)[number]), cell: (r) => invoiceMonth(r) },
    { key: "amount", header: "Amount", align: "right", sortValue: (r) => invoiceTotal(r), cell: amountCell },
    { key: "due", header: "Due", cell: (r) => r.invoice_due_date },
    { key: "status", header: "Status", sortValue: (r) => INVOICE_STATUSES.indexOf(r.status), cell: (r) => <span data-testid="invoice-status">{STATUS_LABELS[r.status]}</span> },
    { key: "sent", header: "Sent", sortValue: (r) => r.submitted_at, cell: (r) => formatSent(r.submitted_at) },
  ];

  return (
    <PageShell wide data-testid="invoices-page">
      <PageHeader title="Invoices" description="Contractor invoices: review, approve, mark ready to pay and paid." />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Invoice form link:</span>
        <a href={link} target="_blank" rel="noreferrer" className="break-all underline" data-testid="invoice-form-link">{link}</a>
        <Button type="button" size="sm" variant="outline" onClick={() => void copyLink()}>Copy link</Button>
      </div>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}

      <FilterBar search={{ value: filters.search, onChange: (v) => set({ search: v }), label: "Search invoices", placeholder: "Search contractor, client, invoice number, notes" }}>
        <SelectField label="Status filter" hideLabel value={filters.status} onChange={(e) => set({ status: e.target.value })} placeholder="Any status"
          options={INVOICE_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))} />
        <SelectField label="Client filter" hideLabel value={filters.client} onChange={(e) => set({ client: e.target.value })} placeholder="Any client"
          options={clients.map((c) => ({ value: c, label: c }))} />
        <SelectField label="Month filter" hideLabel value={filters.month} onChange={(e) => set({ month: e.target.value })} placeholder="Any month"
          options={MONTHS.map((m) => ({ value: m, label: m }))} />
        <SelectField label="Contractor filter" hideLabel value={filters.contractor} onChange={(e) => set({ contractor: e.target.value })} placeholder="Any contractor"
          options={contractors.map((c) => ({ value: c, label: c }))} />
      </FilterBar>

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !rows ? (
        <LoadingState label="Loading invoices" />
      ) : (
        <>
          <div className="flex flex-wrap gap-4 text-sm" data-testid="invoice-totals">
            <span><span className="font-medium">{totals.count}</span> shown, {fmt$(totals.amount)}</span>
            {INVOICE_STATUSES.map((s) => (
              <span key={s} className="text-muted-foreground">{STATUS_LABELS[s]}: {totals.byStatus[s].count} ({fmt$(totals.byStatus[s].amount)})</span>
            ))}
          </div>
          <p className="text-sm text-muted-foreground" data-testid="invoices-count">{shown.length} shown · {all.length} in total</p>
          {shown.length === 0 ? (
            <EmptyState title={all.length === 0 ? "No invoices yet." : "No invoices match these filters."} />
          ) : (
            <DataTable label="Invoices" columns={columns} rows={shown} rowKey={(r) => r.id} rowTestId={(r) => `invoice-${r.id}`} onRowClick={(r) => setOpenId(r.id)} />
          )}
        </>
      )}
      <RecordModal open={opened !== null} label={opened ? `Invoice from ${opened.legal_name}` : "Invoice"} onClose={() => setOpenId(null)}>
        {opened && <InvoiceDetailView key={opened.id} row={opened} onChanged={load} />}
      </RecordModal>
    </PageShell>
  );
}
