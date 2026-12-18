// Production > Prop purchases (US-051): log a prop purchase once (cost, vendor, date, receipt) and
// this register reads from it, so nothing is typed a second time for the contract register or the
// Mercury receipt. "Matched to Mercury" is a box staff tick by hand for now.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, ErrorState, FilterBar, LoadingState, PageHeader, PageShell, SelectField, TextField, useConfirm, type DataColumn } from "@/components/page-kit";
import { DashboardError } from "./api";
import { loadClientOptions } from "./inventoryApi";
import type { ClientOption } from "./inventoryModel";
import { deletePurchase, loadPurchases, receiptUrl, removeReceipt, savePurchase, setMatched, uploadReceipt } from "./propPurchasesApi";
import {
  DEFAULT_PURCHASE_FILTERS,
  EMPTY_PURCHASE_FORM,
  filterPurchases,
  formatMoney,
  purchaseFormToValues,
  purchaseMonths,
  purchaseToForm,
  purchaseTotals,
  receiptProblem,
  type MatchFilter,
  type PropPurchase,
  type PurchaseFilters,
  type PurchaseForm,
} from "./propPurchasesModel";
import { errorText } from "./model";
import { monthLabel } from "./creatorTrackingModel";

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return errorText(e.code, e.message || fallback);
  return e instanceof Error ? e.message : fallback;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

function ReceiptLink({ path }: { path: string }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    const url = await receiptUrl(path);
    setBusy(false);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };
  return <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void open()}>Receipt</Button>;
}

export default function PropPurchasesPage() {
  const [purchases, setPurchases] = useState<PropPurchase[] | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [filters, setFilters] = useState<PurchaseFilters>(DEFAULT_PURCHASE_FILTERS);
  const [editing, setEditing] = useState<PropPurchase | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      const [p, c] = await Promise.all([loadPurchases(), loadClientOptions()]);
      setPurchases(p);
      setClients(c);
      setLoadError(null);
    } catch (e) {
      setLoadError(messageOf(e, "Could not load prop purchases."));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => filterPurchases(purchases ?? [], filters), [purchases, filters]);
  const totals = useMemo(() => purchaseTotals(shown), [shown]);
  const months = useMemo(() => purchaseMonths(purchases ?? []), [purchases]);
  const clientName = useCallback((slug: string | null) => (slug ? clients.find((c) => c.slug === slug)?.name ?? slug : ""), [clients]);

  const run = async (fn: () => Promise<string>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    let ok = true;
    try {
      setNotice(await fn());
    } catch (e) {
      setError(messageOf(e, "The change could not be saved."));
      ok = false;
    }
    await load();
    setBusy(false);
    return ok;
  };

  const save = (form: PurchaseForm, file: File | null) => {
    const parsed = purchaseFormToValues(form);
    if ("error" in parsed) return setError(parsed.error);
    if (file) {
      const problem = receiptProblem(file);
      if (problem) return setError(problem);
    }
    const prev = editing && editing !== "new" ? editing : null;
    void run(async () => {
      const path = file ? await uploadReceipt(file, todayIso()) : undefined;
      try {
        await savePurchase(prev?.id ?? null, parsed.values, path);
      } catch (e) {
        if (path) await removeReceipt(path);
        throw e;
      }
      if (path && prev?.receipt_path) await removeReceipt(prev.receipt_path);
      return `${prev ? "Saved" : "Logged"} ${parsed.values.item} (${formatMoney(parsed.values.cost)}).`;
    }).then((ok) => { if (ok) setEditing(null); });
  };

  const remove = async (p: PropPurchase) => {
    if (!(await confirm({ title: `Delete the ${p.item} purchase?`, description: "This removes it from the register and deletes its receipt.", actionLabel: "Delete" }))) return;
    void run(async () => {
      await deletePurchase(p.id);
      if (p.receipt_path) await removeReceipt(p.receipt_path);
      return `Deleted ${p.item}.`;
    });
  };

  const columns: DataColumn<PropPurchase>[] = [
    { key: "date", header: "Date", cell: (p) => p.purchased_on },
    {
      key: "item",
      header: "Item",
      cell: (p) => (
        <>
          <div className="font-medium">{p.item}</div>
          {p.notes && <div className="text-xs text-muted-foreground">{p.notes}</div>}
        </>
      ),
    },
    { key: "vendor", header: "Vendor", cell: (p) => p.vendor ?? "" },
    { key: "client", header: "Client", cell: (p) => clientName(p.client_slug) },
    { key: "cost", header: "Cost", cell: (p) => formatMoney(p.cost) },
    { key: "receipt", header: "Receipt", cell: (p) => (p.receipt_path ? <ReceiptLink path={p.receipt_path} /> : <span className="text-muted-foreground">None</span>) },
    {
      key: "matched",
      header: "Matched to Mercury",
      cell: (p) => (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            aria-label={`${p.item} matched to Mercury`}
            checked={p.mercury_matched}
            disabled={busy}
            onChange={(e) => { const v = e.target.checked; void run(async () => { await setMatched(p.id, v); return v ? `${p.item} matched to Mercury.` : `${p.item} is no longer marked matched.`; }); }}
          />
        </label>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      srOnlyHeader: true,
      cell: (p) => (
        <div className="flex gap-1">
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => { setEditing(p); setError(null); setNotice(null); }}>Edit</Button>
          <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void remove(p)}>Delete</Button>
        </div>
      ),
    },
  ];

  return (
    <PageShell wide data-testid="prop-purchases-page">
      <PageHeader title="Prop purchases" description="Log each prop purchase once, with its receipt. This register reads from it, so there is no second entry for the contract register or Mercury." />
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !purchases ? (
        <LoadingState label="Loading prop purchases" />
      ) : (
        <>
          {editing ? (
            <PurchaseEditor
              key={editing === "new" ? "new" : editing.id}
              initial={editing === "new" ? EMPTY_PURCHASE_FORM(todayIso()) : purchaseToForm(editing)}
              title={editing === "new" ? "Log a purchase" : `Edit ${editing.item}`}
              hasReceipt={editing !== "new" && !!editing.receipt_path}
              clients={clients}
              busy={busy}
              onSave={save}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div>
              <Button type="button" size="sm" variant="outline" onClick={() => { setEditing("new"); setError(null); setNotice(null); }}>Log a purchase</Button>
            </div>
          )}

          <FilterBar>
            <SelectField label="Month filter" hideLabel value={filters.month} onChange={(e) => setFilters((f) => ({ ...f, month: e.target.value }))} placeholder="Every month" options={months.map((m) => ({ value: m, label: monthLabel(m) }))} />
            <SelectField label="Mercury filter" hideLabel value={filters.match} onChange={(e) => setFilters((f) => ({ ...f, match: e.target.value as MatchFilter }))} options={[{ value: "all", label: "All purchases" }, { value: "unmatched", label: "Not matched to Mercury" }, { value: "matched", label: "Matched to Mercury" }]} />
          </FilterBar>

          <p className="text-sm text-muted-foreground" data-testid="purchase-totals">
            {totals.count} {totals.count === 1 ? "purchase" : "purchases"} · {formatMoney(totals.total)} · {totals.unmatched} not yet matched to Mercury ({formatMoney(totals.unmatchedTotal)})
          </p>
          {shown.length === 0 ? (
            <EmptyState title={purchases.length ? "No purchases match these filters." : "No prop purchases logged yet."} />
          ) : (
            <DataTable label="Prop purchases" columns={columns} rows={shown} rowKey={(p) => p.id} rowTestId={(p) => `purchase-row-${p.id}`} />
          )}
        </>
      )}
      {dialog}
    </PageShell>
  );
}

function PurchaseEditor({ initial, title, hasReceipt, clients, busy, onSave, onCancel }: { initial: PurchaseForm; title: string; hasReceipt: boolean; clients: ClientOption[]; busy: boolean; onSave: (f: PurchaseForm, file: File | null) => void; onCancel: () => void }) {
  const [form, setForm] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const set = (patch: Partial<PurchaseForm>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <form aria-label={title} className="space-y-2 rounded-lg border p-3" onSubmit={(e) => { e.preventDefault(); onSave(form, file); }}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="grid gap-2 sm:grid-cols-3">
        <TextField label="What was bought" value={form.item} onChange={(e) => set({ item: e.target.value })} autoComplete="off" />
        <TextField label="Cost" value={form.cost} onChange={(e) => set({ cost: e.target.value })} inputMode="decimal" hint="Dollars, for example 12.50." />
        <TextField label="Vendor" value={form.vendor} onChange={(e) => set({ vendor: e.target.value })} autoComplete="off" />
        <TextField label="Purchase date" type="date" value={form.purchased_on} onChange={(e) => set({ purchased_on: e.target.value })} />
        <SelectField label="Client (optional)" value={form.client_slug} onChange={(e) => set({ client_slug: e.target.value })} placeholder="No client" options={clients.filter((c) => c.active || c.slug === form.client_slug).map((c) => ({ value: c.slug, label: c.name }))} />
        <label className="block text-sm">
          Receipt (photo or PDF){hasReceipt ? ", replaces the current one" : ""}
          <input type="file" aria-label="Receipt" accept="image/jpeg,image/png,image/webp,application/pdf" className="mt-1 block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <TextField label="Notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} className="sm:col-span-3" />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
