// Prop returns on the production calendar (US-057): purchased props marked "return needed" with a
// return-by date in the month shown, soonest first, so a return window is seen before it closes.
// A failed load shows a short note instead of hiding the problem.
import { useEffect, useState } from "react";
import { loadReturnsDue } from "./callSheetsApi";
import { formatDay } from "./model";
import { returnLabel, returnsDue, type ReturnProp } from "./propStockModel";

export function PropReturnsDue({ from, to, today }: { from: string; to: string; today: string }) {
  const [rows, setRows] = useState<ReturnProp[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    loadReturnsDue(from, to).then(
      (r) => !cancelled && setRows(returnsDue(r)),
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [from, to]);
  if (failed) return <p className="text-xs text-muted-foreground" data-testid="returns-due-error">Prop returns could not be loaded.</p>;
  if (!rows || rows.length === 0) return null;
  return (
    <section aria-label="Prop returns due" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="returns-due">
      <h2 className="font-semibold">Props to return this month</h2>
      <ul className="mt-1 space-y-0.5">
        {rows.map((r) => (
          <li key={r.id}>
            <span className="font-medium tabular-nums">{formatDay(r.return_by as string)}</span>{" "}
            {r.quantity > 1 ? `${r.quantity} x ` : ""}{r.item}
            {r.client_name ? ` (${r.client_name})` : ""} <span className="text-xs text-muted-foreground">{returnLabel(r.return_by as string, today)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
