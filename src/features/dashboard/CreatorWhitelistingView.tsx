// Creators > Tracking > Whitelisting (US-003): Ellie's "Whitelisted Creators" tab. One row per
// creator per whitelisted ad, filtered by the client picker at the top of the section, every cell
// edited in place. Rows to follow up on (follow-up date today or past) sit at the top; rows whose
// whitelist ends within 14 days are amber and ended ones red. Payment terms show as typed.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTrackingError } from "./useTrackingError";
import { EmptyState, ErrorState, LoadingState, useConfirm } from "@/components/page-kit";
import { addWhitelistRow, deleteWhitelistRow, loadWhitelisting, saveWhitelistCell } from "./creatorWhitelistingApi";
import { ENDING_CLASS, WHITELIST_TABLE, endingState, followUpDue, sortWhitelist, type WhitelistColumn, type WhitelistRow } from "./creatorWhitelistingModel";
import { isLink, isoDay } from "./creatorTrackingModel";

const INPUT = "h-8 w-full rounded border border-transparent bg-transparent px-1 text-xs hover:border-input focus:border-input focus:outline-none";

function frozenOffsets(): Map<string, number> {
  const m = new Map<string, number>();
  let left = 0;
  for (const c of WHITELIST_TABLE.filter((c) => c.frozen)) {
    m.set(c.field, left);
    left += c.width;
  }
  return m;
}
const FROZEN_LEFT = frozenOffsets();

const rowLabel = (r: WhitelistRow) => (r.creator_name ?? "").trim() || "new row";

function TextCell({ row, col, onSave }: { row: WhitelistRow; col: WhitelistColumn; onSave: (v: string | null) => void }) {
  const value = (row[col.field] as string | null) ?? "";
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="flex items-center gap-1">
      <input aria-label={`${col.label} for ${rowLabel(row)}`} className={INPUT} value={draft} title={draft} onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { if (draft.trim() !== value.trim()) onSave(draft.trim() || null); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
      {col.kind === "link" && isLink(value) ? <a href={value.trim()} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs underline">open</a> : null}
    </div>
  );
}

export function CreatorWhitelistingView({ clientSlug, clientName }: { clientSlug: string; clientName: (slug: string) => string }) {
  const today = isoDay(new Date());
  const [rows, setRows] = useState<WhitelistRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useTrackingError(`${clientSlug ? clientName(clientSlug) : "all clients"}, Whitelisting`);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      setRows(await loadWhitelisting(clientSlug));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load the whitelisting table.");
    }
  }, [clientSlug]);
  useEffect(() => { setRows(null); void load(); }, [load]);

  const shown = useMemo(() => sortWhitelist(rows ?? [], today, clientName), [rows, today, clientName]);
  const dueCount = useMemo(() => shown.filter((r) => followUpDue(r, today)).length, [shown, today]);

  const save = async (row: WhitelistRow, col: WhitelistColumn, raw: string | null) => {
    const value = raw && raw.trim() ? raw.trim() : null;
    if (col.kind === "date" && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) { setError("Pick a date."); return; }
    setError(null);
    setRows((rs) => (rs ?? []).map((r) => (r.id === row.id ? { ...r, [col.field]: value } : r)));
    try {
      await saveWhitelistCell(row.id, col.field, value);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The change could not be saved.");
      void load();
    }
  };

  const add = async () => {
    if (!clientSlug) return;
    setError(null);
    try {
      await addWhitelistRow(clientSlug);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The row could not be added.");
    }
  };

  const remove = async (row: WhitelistRow) => {
    if (!(await confirm({ title: `Delete the whitelisting row for ${rowLabel(row)}?`, description: "This removes the row from the whitelisting table. It cannot be undone.", actionLabel: "Delete" }))) return;
    try {
      await deleteWhitelistRow(row.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The row could not be deleted.");
    }
    void load();
  };

  const renderCell = (row: WhitelistRow, col: WhitelistColumn) => {
    switch (col.kind) {
      case "client":
        return <span className="text-xs font-medium">{clientName(row.client_slug)}</span>;
      case "text":
      case "link":
        return <TextCell row={row} col={col} onSave={(v) => void save(row, col, v)} />;
      case "date":
        return <input type="date" aria-label={`${col.label} for ${rowLabel(row)}`} className={INPUT} value={(row[col.field] as string | null) ?? ""} onChange={(e) => void save(row, col, e.target.value)} />;
      case "select":
        return (
          <select aria-label={`${col.label} for ${rowLabel(row)}`} className={`${INPUT} cursor-pointer`} value={(row[col.field] as string | null) ?? ""} onChange={(e) => void save(row, col, e.target.value)}>
            <option value="">{col.label}</option>
            {col.options!.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        );
    }
  };

  return (
    <div className="space-y-3" data-testid="whitelisting-view">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-xs text-muted-foreground">{rows ? `${dueCount} to follow up on today or earlier.` : ""}</span>
        <div className="ml-auto flex items-center gap-2">
          {!clientSlug && <span className="text-xs text-muted-foreground">Pick a client at the top to add a row.</span>}
          <Button type="button" size="sm" variant="outline" disabled={!clientSlug} onClick={() => void add()}>Add whitelisting row</Button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !rows ? (
        <LoadingState label="Loading the whitelisting table" />
      ) : shown.length === 0 ? (
        <EmptyState title={`No whitelisted creators${clientSlug ? ` for ${clientName(clientSlug)}` : ""}.`} description="Add a row when a creator signs a whitelisting contract." />
      ) : (
        <div className="max-h-[75vh] overflow-auto rounded-lg border" data-testid="whitelisting-table">
          <table className="border-separate border-spacing-0 text-left text-xs" style={{ minWidth: WHITELIST_TABLE.reduce((n, c) => n + c.width, 60) }}>
            <thead className="sticky top-0 z-20">
              <tr>
                {WHITELIST_TABLE.map((c) => (
                  <th key={c.field} scope="col" style={{ width: c.width, minWidth: c.width, left: c.frozen ? FROZEN_LEFT.get(c.field) : undefined }} className={`border-b bg-muted px-1 py-2 font-semibold ${c.frozen ? "sticky z-30" : ""}`}>{c.label}</th>
                ))}
                <th scope="col" className="border-b bg-muted px-1"><span className="sr-only">Row actions</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const ending = endingState(row, today);
                const due = followUpDue(row, today);
                const bg = ending ? ENDING_CLASS[ending] : "bg-background";
                return (
                  <tr key={row.id} data-testid={`whitelist-row-${row.id}`} data-ending={ending ?? undefined} data-followup={due ? "due" : undefined} className={ending ? ENDING_CLASS[ending] : ""}>
                    {WHITELIST_TABLE.map((c) => (
                      <td key={c.field} data-testid={`wl-cell-${row.id}-${c.field}`}
                        style={{ width: c.width, minWidth: c.width, maxWidth: c.width, left: c.frozen ? FROZEN_LEFT.get(c.field) : undefined }}
                        className={`border-b px-1 py-0.5 align-middle ${c.frozen ? `sticky z-10 ${bg}` : ""} ${c.field === "follow_up_on" && due ? "font-semibold text-red-900" : ""}`}>
                        {renderCell(row, c)}
                      </td>
                    ))}
                    <td className="border-b px-1"><Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-label={`Delete the whitelisting row for ${rowLabel(row)}`} onClick={() => void remove(row)}>Delete</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{rows ? `${shown.length} ${shown.length === 1 ? "row" : "rows"}.` : ""} Follow-ups due today or earlier are listed first. Amber: the whitelist ends within 14 days. Red: it has ended. Payment terms show as typed.</p>
      {dialog}
    </div>
  );
}
