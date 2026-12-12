import { useState } from "react";
import { Button } from "@/components/ui/button";
import { productsForClient, type ClientProduct } from "./inventoryModel";
import type { useTrackingProducts } from "./useTrackingProducts";

const normalized = (name: string) => name.trim().toLowerCase();

export function ProductManager({ clientSlug, catalog }: {
  clientSlug: string;
  catalog: ReturnType<typeof useTrackingProducts>;
}) {
  const [editing, setEditing] = useState("");
  const [name, setName] = useState("");
  const { products, error, busy, save, reload } = catalog;
  const options = productsForClient(products ?? [], clientSlug, true);
  const selected = options.find((item) => item.id === editing);
  return (
    <>
      {error && <p role="alert" className="text-sm text-destructive">{error} {!products && <button type="button" onClick={reload}>Retry</button>}</p>}
      {clientSlug && products && (
        <details className="text-sm">
          <summary className="cursor-pointer">Manage products</summary>
          <p className="my-2 text-xs text-muted-foreground">Inventory shares this list. Previous tracking rows keep their original product names.</p>
          <form className="flex flex-wrap gap-2" onSubmit={async (event) => {
            event.preventDefault();
            if (await save(selected?.id ?? null, name, selected?.active ?? true)) {
              setEditing("");
              setName("");
            }
          }}>
            <select aria-label="Product to manage" className="rounded border px-2" disabled={busy} value={editing}
              onChange={(event) => {
                setEditing(event.target.value);
                setName(options.find((item) => item.id === event.target.value)?.name ?? "");
              }}>
              <option value="">New product</option>
              {options.map((item) => <option key={item.id} value={item.id}>{item.name}{item.active ? "" : " (inactive)"}</option>)}
            </select>
            <input aria-label="Product name" placeholder="Product name" className="rounded border px-2" required maxLength={200}
              disabled={busy} value={name} onChange={(event) => setName(event.target.value)} />
            <Button size="sm" type="submit" disabled={busy || !name.trim() || name.trim() === selected?.name}>{selected ? "Rename product" : "Add product"}</Button>
            {selected && <Button size="sm" type="button" variant="outline" disabled={busy}
              onClick={() => void save(selected.id, selected.name, !selected.active)}>{selected.active ? "Deactivate" : "Reactivate"}</Button>}
          </form>
        </details>
      )}
    </>
  );
}

export function ProductCell({ label, value, clientSlug, products, onSave }: {
  label: string;
  value: string | null;
  clientSlug: string;
  products: ClientProduct[] | null;
  onSave: (value: string) => void;
}) {
  const choices = productsForClient(products ?? [], clientSlug);
  const matched = choices.find((item) => normalized(item.name) === normalized(value ?? ""));
  return (
    <select aria-label={label} className="h-8 w-full rounded bg-transparent px-1 text-xs hover:border" disabled={!products}
      value={matched?.name ?? value ?? ""} onChange={(event) => onSave(event.target.value)}>
      <option value="">Choose product</option>
      {value && !matched && <option disabled value={value}>{value}{products ? " (off list)" : ""}</option>}
      {choices.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
    </select>
  );
}
