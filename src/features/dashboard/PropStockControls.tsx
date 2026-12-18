// The studio-inventory, buy list and return controls of the prop checklist (US-057). They sit inside
// the checklist on the call sheet (LiveSheetPanels). The inventory match is a plain name comparison,
// never the AI, and a person's choice wins. How a prop gets to the studio stays the sourcing choice.
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/page-kit";
import { matchSheetProps, updateProp } from "./callSheetsApi";
import type { SheetProp } from "./callSheetsModel";
import { buyList, buyListCsv, suggestedLink, suggestedReturnBy, type StockStatus } from "./propStockModel";

type Run = (fn: () => Promise<string>) => Promise<boolean>;

const STOCK_OPTIONS: { value: StockStatus; label: string }[] = [
  { value: "have_it", label: "Have it (studio)" },
  { value: "need_to_buy", label: "Need to buy" },
];

/** Match inventory and export the buy list. */
export function PropToolbar({ sheetId, props, busy, run }: { sheetId: string; props: SheetProp[]; busy: boolean; run: Run }) {
  const toBuy = buyList(props.map((p) => ({ item: p.item, quantity: p.quantity, stock_status: p.stock_status ?? null, have_it: p.have_it, buy_link: p.buy_link ?? null })));
  const download = () => {
    const blob = new Blob([buyListCsv(toBuy)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "buy-list.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <Button type="button" size="sm" variant="outline" disabled={busy || props.length === 0} onClick={() => void run(async () => {
        const n = await matchSheetProps(sheetId);
        return n ? `Checked the studio inventory: ${n} prop${n === 1 ? "" : "s"} updated.` : "Checked the studio inventory: nothing changed.";
      })}>Match studio inventory</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy || toBuy.length === 0} onClick={download}>Buy list ({toBuy.length})</Button>
    </>
  );
}

/** One prop's stock answer, product link and purchase and return details. */
export function PropRowStock({ p, busy, run }: { p: SheetProp; busy: boolean; run: Run }) {
  const save = (patch: Parameters<typeof updateProp>[1], message: string) => void run(async () => { await updateProp(p.id, patch); return message; });
  return (
    <div className="flex basis-full flex-wrap items-end gap-2" data-testid={`prop-stock-${p.id}`}>
      <SelectField
        label={`Studio stock for ${p.item}`}
        hideLabel
        value={p.stock_status ?? ""}
        disabled={busy}
        placeholder="Not checked against the inventory"
        options={STOCK_OPTIONS}
        onChange={(e) => save({ stock_status: (e.target.value || null) as StockStatus | null, stock_overridden: e.target.value !== "" }, `Stock saved for ${p.item}.`)}
      />
      {p.stock_overridden && <span className="text-xs text-muted-foreground">set by hand</span>}
      {p.stock_status === "need_to_buy" && (
        <>
          <TextField
            label={`Product link for ${p.item}`}
            hideLabel
            placeholder={suggestedLink(p.item)}
            defaultValue={p.buy_link ?? ""}
            key={`${p.id}-${p.buy_link ?? ""}`}
            disabled={busy}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v !== (p.buy_link ?? "")) save({ buy_link: v || null }, `Product link saved for ${p.item}.`);
            }}
          />
          <TextField
            label={`Bought on for ${p.item}`}
            type="date"
            value={p.purchased_on ?? ""}
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value || null;
              save({ purchased_on: v, ...(v && !p.return_by ? { return_by: suggestedReturnBy(v) } : {}) }, `Purchase date saved for ${p.item}.`);
            }}
          />
          <TextField label={`Return by for ${p.item}`} type="date" value={p.return_by ?? ""} disabled={busy} onChange={(e) => save({ return_by: e.target.value || null }, `Return-by date saved for ${p.item}.`)} />
          <label className="flex h-10 items-center gap-1 text-xs">
            <input type="checkbox" checked={p.return_needed === true} disabled={busy} aria-label={`Return needed: ${p.item}`} onChange={(e) => save({ return_needed: e.target.checked }, e.target.checked ? `${p.item} will show as a return.` : `${p.item} no longer needs a return.`)} />
            Return needed
          </label>
        </>
      )}
    </div>
  );
}
