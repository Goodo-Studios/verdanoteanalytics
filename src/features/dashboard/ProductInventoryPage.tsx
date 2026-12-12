// Production > Products (US-026): client products held at the studio. Product (from that
// client's product list, which US-004's Tracking dropdown reuses), quantity, bin, received date,
// condition and notes. Filter by client or bin; gone items (Returned, Used up, Thrown away,
// Kept) are hidden unless asked for. The client's product list is kept here too: add, rename,
// retire.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, ErrorState, FilterBar, LoadingState, PageHeader, PageShell, SelectField, TextField, useConfirm, type DataColumn } from "@/components/page-kit";
import { DashboardError } from "./api";
import { deleteProductItem, loadInventory, markItem, saveClientProduct, saveProductItem, type InventoryData } from "./inventoryApi";
import {
  CONDITIONS,
  DEFAULT_PRODUCT_FILTERS,
  PRODUCT_OUTCOMES,
  filterProductRows,
  parseQuantity,
  productRows,
  productsForClient,
  sortBins,
  totalQuantity,
  type Condition,
  type ProductFilters,
  type ProductRow,
} from "./inventoryModel";
import { errorText } from "./model";

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return e.code === "P0002" ? "That item no longer exists." : errorText(e.code, e.message || fallback);
  return e instanceof Error ? e.message : fallback;
}

interface ItemForm {
  client_slug: string;
  product: string;
  quantity: string;
  bin_id: string;
  received_on: string;
  condition: "" | Condition;
  notes: string;
}

const EMPTY_FORM: ItemForm = { client_slug: "", product: "", quantity: "1", bin_id: "", received_on: "", condition: "", notes: "" };

function rowToForm(r: ProductRow): ItemForm {
  return { client_slug: r.client_slug, product: r.product_name, quantity: String(r.quantity), bin_id: r.bin_id ?? "", received_on: r.received_on ?? "", condition: r.condition ?? "", notes: r.notes ?? "" };
}

export default function ProductInventoryPage() {
  const [data, setData] = useState<InventoryData | null>(null);
  const [filters, setFilters] = useState<ProductFilters>(DEFAULT_PRODUCT_FILTERS);
  const [editing, setEditing] = useState<ProductRow | "new" | null>(null);
  const [listClient, setListClient] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      setData(await loadInventory());
      setLoadError(null);
    } catch (e) {
      setLoadError(messageOf(e, "Could not load products."));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (data ? productRows(data.items, data.products, data.clients, data.bins) : []), [data]);
  const shown = useMemo(() => filterProductRows(rows, filters), [rows, filters]);
  const bins = useMemo(() => sortBins((data?.bins ?? []).filter((b) => b.active)), [data]);
  const clients = useMemo(() => (data?.clients ?? []).filter((c) => c.active), [data]);
  const set = (patch: Partial<ProductFilters>) => setFilters((f) => ({ ...f, ...patch }));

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

  const save = (form: ItemForm) => {
    const target = editing;
    let quantity: number;
    try {
      quantity = parseQuantity(form.quantity);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the quantity.");
      return;
    }
    if (!form.client_slug) return setError("Pick a client.");
    if (!form.product.trim()) return setError("Type or pick the product.");
    void run(async () => {
      const product = await saveClientProduct(null, form.client_slug, form.product);
      const prev = target && target !== "new" ? target : null;
      await saveProductItem(prev?.id ?? null, {
        client_product_id: product.id, bin_id: form.bin_id || null, quantity, condition: form.condition || null,
        received_on: form.received_on || null, notes: form.notes.trim() || null, photo_path: prev?.photo_path ?? null,
      });
      return `${prev ? "Saved" : "Added"} ${product.name}.`;
    }).then((ok) => { if (ok) setEditing(null); });
  };

  const remove = async (r: ProductRow) => {
    if (!(await confirm({ title: `Delete ${r.product_name}?`, description: "This removes the stock line. Mark it Returned or Used up instead to keep a record.", actionLabel: "Delete" }))) return;
    void run(async () => {
      await deleteProductItem(r.id);
      return `Deleted ${r.product_name}.`;
    });
  };

  const columns: DataColumn<ProductRow>[] = [
    {
      key: "product",
      header: "Product",
      cell: (r) => (
        <>
          <div className="font-medium">{r.product_name}</div>
          {r.notes && <div className="text-xs text-muted-foreground">{r.notes}</div>}
        </>
      ),
    },
    { key: "client", header: "Client", cell: (r) => r.client_name },
    { key: "qty", header: "Qty", cell: (r) => r.quantity },
    { key: "bin", header: "Bin", cell: (r) => (r.bin_code ? <Link className="underline" to={`/production/bins?bin=${encodeURIComponent(r.bin_code)}`}>{r.bin_code}</Link> : <span className="text-muted-foreground">No bin</span>) },
    { key: "received", header: "Received", cell: (r) => r.received_on ?? "" },
    { key: "condition", header: "Condition", cell: (r) => r.condition ?? "" },
    {
      key: "outcome",
      header: "Gone",
      cell: (r) => (
        <SelectField
          label={`${r.product_name} gone`}
          hideLabel
          value={r.outcome ?? ""}
          disabled={busy}
          onChange={(e) => { const v = e.target.value || "here"; void run(async () => { await markItem("product", r.id, v); return `${r.product_name}: ${v === "here" ? "at the studio" : v}.`; }); }}
          placeholder="Still here"
          options={PRODUCT_OUTCOMES.map((o) => ({ value: o, label: o }))}
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      srOnlyHeader: true,
      cell: (r) => (
        <div className="flex gap-1">
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => { setEditing(r); setError(null); setNotice(null); }}>Edit</Button>
          <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void remove(r)}>Delete</Button>
        </div>
      ),
    },
  ];

  return (
    <PageShell wide data-testid="products-page">
      <PageHeader title="Products" description="Client products held at the studio: how many, which bin, when they came in. Products come from each client's product list." />
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState label="Loading products" />
      ) : (
        <>
          {editing ? (
            <ItemEditor
              key={editing === "new" ? "new" : editing.id}
              initial={editing === "new" ? { ...EMPTY_FORM, client_slug: filters.client } : rowToForm(editing)}
              title={editing === "new" ? "Add a product" : `Edit ${editing.product_name}`}
              data={data}
              busy={busy}
              onSave={save}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => { setEditing("new"); setError(null); setNotice(null); }}>Add product</Button>
              <Button asChild size="sm" variant="outline"><Link to="/production/bins">Walk the bins</Link></Button>
            </div>
          )}

          <FilterBar search={{ value: filters.search, onChange: (v) => set({ search: v }), label: "Search products", placeholder: "Search product, client, bin, notes" }}>
            <SelectField label="Client filter" hideLabel value={filters.client} onChange={(e) => set({ client: e.target.value })} placeholder="Any client" options={clients.map((c) => ({ value: c.slug, label: c.name }))} />
            <SelectField label="Bin filter" hideLabel value={filters.bin} onChange={(e) => set({ bin: e.target.value })} placeholder="Any bin" options={[{ value: "none", label: "No bin" }, ...bins.map((b) => ({ value: b.id, label: b.code }))]} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={filters.showGone} onChange={(e) => set({ showGone: e.target.checked })} /> Show gone</label>
          </FilterBar>

          <p className="text-sm text-muted-foreground" data-testid="products-count">
            {shown.length} {shown.length === 1 ? "line" : "lines"} · {totalQuantity(shown)} {totalQuantity(shown) === 1 ? "unit" : "units"}
          </p>
          {shown.length === 0 ? (
            <EmptyState title={rows.length ? "No products match these filters." : "No client products at the studio yet."} />
          ) : (
            <DataTable label="Products" columns={columns} rows={shown} rowKey={(r) => r.id} rowTestId={(r) => `product-row-${r.id}`} />
          )}

          <ClientProductList data={data} client={listClient} setClient={setListClient} busy={busy} run={run} />
        </>
      )}
      {dialog}
    </PageShell>
  );
}

function ItemEditor({ initial, title, data, busy, onSave, onCancel }: { initial: ItemForm; title: string; data: InventoryData; busy: boolean; onSave: (f: ItemForm) => void; onCancel: () => void }) {
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<ItemForm>) => setForm((f) => ({ ...f, ...patch }));
  const names = form.client_slug ? productsForClient(data.products, form.client_slug) : [];
  return (
    <form aria-label={title} className="space-y-2 rounded-lg border p-3" onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="grid gap-2 sm:grid-cols-3">
        <SelectField label="Client" value={form.client_slug} onChange={(e) => set({ client_slug: e.target.value })} placeholder="Pick a client" options={data.clients.filter((c) => c.active || c.slug === form.client_slug).map((c) => ({ value: c.slug, label: c.name }))} />
        <TextField label="Product" value={form.product} onChange={(e) => set({ product: e.target.value })} list="product-names" autoComplete="off" hint="Pick from the list or type a new one." />
        <datalist id="product-names">{names.map((p) => <option key={p.id} value={p.name} />)}</datalist>
        <TextField label="Quantity" value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} inputMode="numeric" />
        <SelectField label="Bin" value={form.bin_id} onChange={(e) => set({ bin_id: e.target.value })} placeholder="No bin" options={sortBins(data.bins.filter((b) => b.active || b.id === form.bin_id)).map((b) => ({ value: b.id, label: b.code }))} />
        <TextField label="Received" type="date" value={form.received_on} onChange={(e) => set({ received_on: e.target.value })} />
        <SelectField label="Condition" value={form.condition} onChange={(e) => set({ condition: e.target.value as ItemForm["condition"] })} placeholder="Not noted" options={CONDITIONS.map((c) => ({ value: c, label: c }))} />
        <TextField label="Notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} className="sm:col-span-3" />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function ClientProductList({ data, client, setClient, busy, run }: { data: InventoryData; client: string; setClient: (s: string) => void; busy: boolean; run: (fn: () => Promise<string>) => Promise<boolean> }) {
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const list = client ? productsForClient(data.products, client, true) : [];
  return (
    <section className="space-y-2 rounded-lg border p-3" aria-label="Client product lists">
      <h2 className="text-sm font-semibold">Client product lists</h2>
      <p className="text-xs text-muted-foreground">Each client's products, used here and in the product picker on Tracking. Retire a product instead of deleting it.</p>
      <SelectField label="Client" value={client} onChange={(e) => setClient(e.target.value)} placeholder="Pick a client" options={data.clients.filter((c) => c.active).map((c) => ({ value: c.slug, label: c.name }))} className="max-w-xs" />
      {client && (
        <>
          <ul className="divide-y" aria-label="Products on the list">
            {list.length === 0 && <li className="py-2 text-sm text-muted-foreground">No products on this list yet.</li>}
            {list.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                {renaming?.id === p.id ? (
                  <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); const n = renaming.name; void run(async () => { await saveClientProduct(p.id, p.client_slug, n, p.active); return `Renamed to ${n.trim()}.`; }).then((ok) => { if (ok) setRenaming(null); }); }}>
                    <TextField label={`New name for ${p.name}`} hideLabel value={renaming.name} onChange={(e) => setRenaming({ id: p.id, name: e.target.value })} className="flex-1" />
                    <Button type="submit" size="sm" disabled={busy}>Save</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setRenaming(null)}>Cancel</Button>
                  </form>
                ) : (
                  <>
                    <span className={p.active ? "" : "text-muted-foreground line-through"}>{p.name}</span>
                    <span className="flex gap-2">
                      <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setRenaming({ id: p.id, name: p.name })}>Rename</Button>
                      <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void run(async () => { await saveClientProduct(p.id, p.client_slug, p.name, !p.active); return `${p.name}: ${p.active ? "retired" : "back on the list"}.`; })}>{p.active ? "Retire" : "Bring back"}</Button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const n = newName; if (!n.trim()) return; void run(async () => { const p = await saveClientProduct(null, client, n); return `${p.name} is on the list.`; }).then((ok) => { if (ok) setNewName(""); }); }}>
            <TextField label="Add a product to this list" hideLabel placeholder="Add a product to this list" value={newName} onChange={(e) => setNewName(e.target.value)} className="flex-1" />
            <Button type="submit" size="sm" disabled={busy}>Add</Button>
          </form>
        </>
      )}
    </section>
  );
}
