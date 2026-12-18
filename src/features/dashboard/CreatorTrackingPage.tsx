// Creators > Tracking (US-001): the home for creator progress once a creator is client approved.
// It works like Ellie's "Creator Production Tracking - 2026" sheet: one row per creator per asset,
// her columns in her order with Client, Asset and Creator frozen on the left, one month at a time
// like her monthly tabs, every cell edited inline (saved on change, no form), and status cells
// colored green (done), amber (in progress) or red (late) so anything not green stands out.
// The client picker at the top of the section filters by client; the month, status and
// "Not green" filters are on the page. Clicking a linked asset opens its task panel, and a linked
// asset has "Copy brief link" (US-007) for the creator's no-login brief. US-017: each row holds the
// creator's Rolka upload link; "Copy brief link" on a row copies that row's own link, which shows
// the upload link, ticks "Upload Link" with the date, and records when the creator opened it. A second view,
// Whitelisting (US-003), holds Ellie's "Whitelisted Creators" tab (CreatorWhitelistingView).
// A link with ?row= (from Creators > Calendar, US-030) scrolls to that row and outlines it.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useRolePrefix } from "@/hooks/useRolePath";
import { useSelectedClientSlug } from "@/contexts/ClientSelectionContext";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState, PageHeader, PageShell, useConfirm } from "@/components/page-kit";
import { OpenAssetPanel } from "@/features/home/OpenAssetPanel";
import { AssetStatusChip } from "@/features/home/AssetStatusChip";
import { type AssetStatus, useAssetStatuses } from "@/hooks/useTaskStatuses";
import { BriefLinkControls } from "@/features/public-links/BriefLinkControls";
import type { RowBriefLink } from "@/features/public-links/briefLinkApi";
import { loadBrandsAndTeam, type BrandOption } from "./api";
import { addRow, deleteRow, loadClientAssets, loadTracking, saveCell, type AssetChoice } from "./creatorTrackingApi";
import { CreatorWhitelistingView } from "./CreatorWhitelistingView";
import { TrackingNudges } from "./TrackingNudges";
import { CreatorDraftsPanel } from "./CreatorDraftsPanel";
import { useTrackingError } from "./useTrackingError";
import { ProductManager, ProductCell } from "./TrackingProducts";
import { useTrackingProducts } from "./useTrackingProducts";
import { productsForClient, type ClientProduct } from "./inventoryModel";
import { loadProductHistory, type ProductHistoryRow } from "./creatorTrackingApi";
import { extractTracking } from "@/lib/carrierTracking";
import {
  COLUMNS,
  STATUSES,
  TONE_CLASS,
  cellTone,
  cellValue,
  filterRows,
  isLink,
  isoDay,
  monthLabel,
  parseMonth,
  reminderChecked,
  shipmentField,
  sortRows,
  type ColumnDef,
  type Field,
  type TrackingRow,
} from "./creatorTrackingModel";

const INPUT = "h-8 w-full rounded border border-transparent bg-transparent px-1 text-xs hover:border-input focus:border-input focus:outline-none";

function frozenOffsets(): Map<Field, number> {
  const m = new Map<Field, number>();
  let left = 0;
  for (const c of COLUMNS.filter((c) => c.frozen)) {
    m.set(c.field, left);
    left += c.width;
  }
  return m;
}
const FROZEN_LEFT = frozenOffsets();

function rowLabel(r: TrackingRow): string {
  return (r.creator_name ?? "").trim() || (r.asset_name ?? "").trim() || "new row";
}

/** Links for a product or prop tracking cell: number pulled out, carrier detected, click-through (US-021). */
function TrackingLinks({ text, rowId, field }: { text: string | null; rowId: string; field: string }) {
  const links = extractTracking(text);
  if (!links.length) return null;
  return (
    <span className="flex shrink-0 gap-1" data-testid={`track-${rowId}-${field}`}>
      {links.map((l) => <a key={l.number} href={l.url} target="_blank" rel="noopener noreferrer" title={`Track ${l.number}`} className="text-xs underline">{l.carrier ?? "Track"}</a>)}
    </span>
  );
}

const TRACKING_FIELDS = new Set(["product_tracking", "prop_tracking"]);

function TextCell({ row, col, onSave }: { row: TrackingRow; col: ColumnDef; onSave: (v: string | null) => void }) {
  const prefix = useRolePrefix();
  const value = (row[col.field] as string | null) ?? "";
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="flex items-center gap-1">
      <input aria-label={`${col.label} for ${rowLabel(row)}`} className={INPUT} value={draft} title={draft} onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { if (draft.trim() !== value.trim()) onSave(draft); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
      {(col.field === "contract_link" || col.kind === "link") && isLink(value) ? <a href={value.trim()} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs underline">open</a> : null}
      {TRACKING_FIELDS.has(col.field) ? <TrackingLinks text={value} rowId={row.id} field={col.field} /> : null}
      {col.field === "creator_name" && row.creator_id ? <Link to={`${prefix}/creators/${row.creator_id}`} data-testid={`creator-link-${row.id}`} className="shrink-0 text-xs underline" title="Open the creator page">open</Link> : null}
    </div>
  );
}

const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const shortTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function AssetCell({ row, status, onOpen, onLink, onCopied }: { row: TrackingRow; status: AssetStatus | undefined; onOpen: (id: string) => void; onLink: (a: AssetChoice) => void; onCopied: (r: RowBriefLink) => void }) {
  const [choices, setChoices] = useState<AssetChoice[] | null>(null);
  const [picking, setPicking] = useState(false);
  const name = (row.asset_name ?? "").trim();
  if (row.clickup_task_id) {
    return (
      <div className="text-xs">
        <button type="button" className="w-full truncate text-left font-medium underline" title={name} onClick={() => onOpen(row.clickup_task_id!)}>{name || "Untitled asset"}</button>
        <AssetStatusChip status={status} clickupTaskId={row.clickup_task_id} />
        <BriefLinkControls compact clickupTaskId={row.clickup_task_id} clientSlug={row.client_slug} trackingRowId={row.id} onRowCopied={onCopied} />
        {row.brief_opened_at && <div className="text-[11px] text-muted-foreground" data-testid={`brief-opened-${row.id}`} title={new Date(row.brief_opened_at).toLocaleString()}>Opened {shortTime(row.brief_opened_at)}</div>}
      </div>
    );
  }
  return (
    <div className="text-xs">
      <div className="truncate" title={name}>{name || <span className="text-muted-foreground">No name</span>}</div>
      {picking ? (
        <select aria-label={`Link an asset for ${rowLabel(row)}`} className="h-7 w-full rounded border text-xs" value="" onChange={(e) => { const a = choices?.find((c) => c.clickup_task_id === e.target.value); if (a) onLink(a); setPicking(false); }}>
          <option value="">{choices ? (choices.length ? "Pick the asset" : "No ClickUp assets") : "Loading..."}</option>
          {(choices ?? []).map((c) => <option key={c.clickup_task_id} value={c.clickup_task_id}>{c.task_name || c.clickup_task_id}</option>)}
        </select>
      ) : (
        <span className="text-muted-foreground">No asset linked · <button type="button" className="underline" onClick={() => { setPicking(true); loadClientAssets(row.client_slug).then(setChoices, () => setChoices([])); }}>link</button></span>
      )}
    </div>
  );
}

type TrackingView = "production" | "whitelisting";

function ViewTabs({ view, onChange }: { view: TrackingView; onChange: (v: TrackingView) => void }) {
  const tab = (v: TrackingView, label: string) => (
    <button type="button" role="tab" aria-selected={view === v} onClick={() => onChange(v)}
      className={`rounded-full border px-3 py-1 text-xs ${view === v ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted"}`}>{label}</button>
  );
  return <div role="tablist" aria-label="Tracking view" className="flex gap-2">{tab("production", "Production")}{tab("whitelisting", "Whitelisting")}</div>;
}

function useClientNames() {
  const [brands, setBrands] = useState<BrandOption[]>([]);
  useEffect(() => { loadBrandsAndTeam().then((b) => setBrands(b.brands), () => setBrands([])); }, []);
  const names = useMemo(() => new Map(brands.map((b) => [b.slug, b.name])), [brands]);
  return useCallback((slug: string) => names.get(slug) ?? slug, [names]);
}

export default function CreatorTrackingPage() {
  const [params, setParams] = useSearchParams();
  const clientSlug = useSelectedClientSlug();
  const month = parseMonth(params.get("month"), new Date());
  const clientName = useClientNames();
  const view: TrackingView = params.get("view") === "whitelisting" ? "whitelisting" : "production";
  const setView = (v: TrackingView) => {
    const next = new URLSearchParams(params);
    if (v === "whitelisting") next.set("view", v); else next.delete("view");
    setParams(next, { replace: true });
  };
  const tabs = <ViewTabs view={view} onChange={setView} />;
  // A late load or save from the previous selection must never replace the current table.
  if (view === "production") {
    return <ProductionView key={`${clientSlug}:${month}`} tabs={tabs} clientSlug={clientSlug} month={month} clientName={clientName} />;
  }
  return (
    <PageShell wide data-testid="creator-whitelisting-page">
      <PageHeader title="Creator tracking" description="Whitelisted creators, like Ellie's Whitelisted Creators tab: contract, content, ad code, dates and payment terms. Edit any cell in place." />
      {tabs}
      <CreatorWhitelistingView key={clientSlug} clientSlug={clientSlug} clientName={clientName} />
    </PageShell>
  );
}

function ProductLookup({ clientSlug, products, onOpen }: { clientSlug: string; products: ClientProduct[] | null; onOpen: (row: ProductHistoryRow) => void }) {
  const [term, setTerm] = useState("");
  const [rows, setRows] = useState<ProductHistoryRow[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState("");
  const query = term.trim().toLowerCase();
  const choices = productsForClient(products ?? [], clientSlug);
  const names = new Set(productsForClient(products ?? [], clientSlug, true).map((item) => item.name.toLowerCase()));
  const matches = (rows ?? []).filter((row) => picked ? row.product?.trim().toLowerCase() === picked.toLowerCase()
    : query ? row.product?.toLowerCase().includes(query)
    : row.product?.trim() && !names.has(row.product.trim().toLowerCase()));
  const fetchRows = async () => {
    setLoading(true);
    setError(false);
    try {
      setRows(await loadProductHistory(clientSlug));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="space-y-2">
      <form className="flex flex-wrap gap-2" onSubmit={async (event) => {
        event.preventDefault();
        if (loading || (!query && !products)) return;
        setPicked("");
        await fetchRows();
      }}>
        <select aria-label="Product filter" className="h-8 rounded border px-2 text-sm" disabled={!products || loading} value={picked}
          onChange={async (event) => {
            setPicked(event.target.value);
            setTerm("");
            if (event.target.value && !rows) await fetchRows();
          }}>
          <option value="">Filter by product</option>
          {choices.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
        </select>
        <input type="search" aria-label="Product across all months" placeholder="Product across all months"
          className="h-8 rounded border px-2 text-sm" value={term} onChange={(event) => { setTerm(event.target.value); setPicked(""); }} />
        <Button type="submit" size="sm" variant="outline" disabled={loading || (!query && !products)}>
          {loading ? "Searching…" : query ? "Search products" : "Review unmatched products"}
        </Button>
      </form>
      {error && <p role="alert">Could not load product history. Try again.</p>}
      {!loading && !error && rows && (
        <div className="max-h-52 overflow-auto text-sm">
          <p>{matches.length} {picked || query ? "matching" : "unmatched"} {matches.length === 1 ? "row" : "rows"} across all months <button type="button" className="underline" onClick={() => { setRows(null); setPicked(""); }}>Close</button></p>
          {matches.map((row) => (
            <button key={row.id} type="button" className="block w-full border-b py-2 text-left underline"
              onClick={() => { setTerm(""); setPicked(""); setRows(null); onOpen(row); }}>
              {[monthLabel(row.month), row.creator_name, row.asset_name, row.product, row.product_stage || "Shipping status unknown"].filter(Boolean).join(" · ")}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ProductionView({ tabs, clientSlug, month, clientName }: {
  tabs: ReactNode;
  clientSlug: string;
  month: string;
  clientName: (slug: string) => string;
}) {
  const [params, setParams] = useSearchParams();
  const catalog = useTrackingProducts(clientSlug);
  const statusFilter = params.get("status") ?? "";
  const notGreen = params.get("notgreen") === "1";
  const focusRow = params.get("row");
  // One creator's rows, from the pipeline's "See tracking" link (US-018).
  const creatorFilter = params.get("creator") ?? "";
  const today = isoDay(new Date());
  const [rows, setRows] = useState<TrackingRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useTrackingError(`${clientSlug ? clientName(clientSlug) : "all clients"}, ${monthLabel(month)}`);
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const closeAsset = useCallback(() => setOpenAsset(null), []);
  const { confirm, dialog } = useConfirm();

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    try {
      setRows(await loadTracking(month, clientSlug));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load the tracking table.");
    }
  }, [month, clientSlug]);
  useEffect(() => { void load(); }, [load]);
  const shown = useMemo(() => sortRows(filterRows(rows ?? [], { status: statusFilter, notGreen, creator: creatorFilter }, today), clientName), [rows, statusFilter, notGreen, creatorFilter, today, clientName]);
  const creatorFilterName = creatorFilter ? rows?.find((r) => r.creator_id === creatorFilter)?.creator_name?.trim() || "one creator" : "";
  // US-023: a linked asset shows its current ClickUp status, re-read every minute.
  const assetStatuses = useAssetStatuses(useMemo(() => shown.map((r) => r.clickup_task_id ?? "").filter(Boolean), [shown])).data;
  const focusShown = !!focusRow && shown.some((r) => r.id === focusRow);
  useEffect(() => {
    if (focusShown) document.querySelector(`[data-testid="tracking-row-${focusRow}"]`)?.scrollIntoView?.({ block: "center" });
  }, [focusShown, focusRow]);

  const save = async (row: TrackingRow, field: Field | "clickup_task_id", raw: string | boolean | null, kind: ColumnDef["kind"] = "text", extra: Partial<TrackingRow> = {}) => {
    let value: string | boolean | null;
    try {
      value = field === "clickup_task_id" ? raw : cellValue(kind, raw);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the value.");
      return;
    }
    setError(null);
    setRows((rs) => (rs ?? []).map((r) => (r.id === row.id ? { ...r, [field]: value, ...extra } : r)));
    try {
      await saveCell(row.id, field, value, extra);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The change could not be saved.");
      void load();
    }
  };

  const add = async () => {
    if (!clientSlug) return;
    setError(null);
    try {
      await addRow(month, clientSlug);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The row could not be added.");
    }
  };

  const remove = async (row: TrackingRow) => {
    if (!(await confirm({ title: `Delete the row for ${rowLabel(row)}?`, description: "This removes the row from the tracking table. It cannot be undone.", actionLabel: "Delete" }))) return;
    try {
      await deleteRow(row.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The row could not be deleted.");
    }
    void load();
  };

  const renderCell = (row: TrackingRow, col: ColumnDef) => {
    if (col.field === "product") {
      return <ProductCell label={`Product for ${rowLabel(row)}`} value={row.product} clientSlug={row.client_slug}
        products={catalog.products} onSave={(name) => void save(row, "product", name)} />;
    }
    if (shipmentField(row, col.field)) {
      const v = (row[col.field] as string | null) ?? "";
      return <span className="block truncate px-1 text-xs" data-testid={`from-shipment-${row.id}-${col.field}`} title="From the linked shipment; change it on Shipments">{v || "-"} <span className="text-muted-foreground">(shipment)</span>{TRACKING_FIELDS.has(col.field) ? <> <TrackingLinks text={v} rowId={row.id} field={col.field} /></> : null}</span>;
    }
    switch (col.kind) {
      case "readonly":
        return <span className="block truncate px-1 text-xs" data-testid={`payee-${row.id}`} title="Set the legal name and LLC on the creator page">{(row[col.field] as string | null) || "-"}</span>;
      case "client":
        return <span className="text-xs font-medium">{clientName(row.client_slug)}</span>;
      case "asset":
        return <AssetCell row={row} status={row.clickup_task_id ? assetStatuses?.get(row.clickup_task_id) : undefined} onOpen={setOpenAsset} onLink={(a) => void save(row, "clickup_task_id", a.clickup_task_id, "text", { asset_name: row.asset_name?.trim() ? row.asset_name : a.task_name })}
          onCopied={(r) => { if (r.upload_link) setRows((rs) => (rs ?? []).map((x) => (x.id === row.id ? { ...x, upload_link_sent: true, upload_link_sent_at: r.upload_link_sent_at } : x))); }} />;
      case "text":
      case "link":
        return <TextCell row={row} col={col} onSave={(v) => void save(row, col.field, v, col.kind)} />;
      case "date":
        return <input type="date" aria-label={`${col.label} for ${rowLabel(row)}`} className={INPUT} value={(row[col.field] as string | null) ?? ""} onChange={(e) => void save(row, col.field, e.target.value, "date")} />;
      case "select":
        return (
          <select aria-label={`${col.label} for ${rowLabel(row)}`} className={`${INPUT} cursor-pointer`} value={(row[col.field] as string | null) ?? ""} onChange={(e) => void save(row, col.field, e.target.value, "select")}>
            <option value="">{col.label}</option>
            {col.options!.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        );
      case "check":
        if (col.field === "upload_link_sent") {
          // Ticked by itself when a brief link with an upload link is copied; a hand tick dates today, an untick clears the date.
          return (
            <span className="inline-flex items-center gap-1">
              <input type="checkbox" aria-label={`${col.label} for ${rowLabel(row)}`} checked={row.upload_link_sent}
                onChange={(e) => void save(row, "upload_link_sent", e.target.checked, "check", { upload_link_sent_at: e.target.checked ? new Date().toISOString() : null })} />
              {row.upload_link_sent && row.upload_link_sent_at && <span className="text-[11px]" data-testid={`upload-sent-${row.id}`} title={new Date(row.upload_link_sent_at).toLocaleString()}>{shortDay(row.upload_link_sent_at)}</span>}
            </span>
          );
        }
        return <input type="checkbox" aria-label={`${col.label} for ${rowLabel(row)}`} checked={!!row[col.field]} onChange={(e) => void save(row, col.field, e.target.checked, "check")} />;
      case "reminder": {
        const field = col.field as "reminder_3d" | "reminder_1d" | "reminder_today";
        const checked = reminderChecked(row, field, col.days ?? 0, today);
        const auto = row[field] === null;
        return <input type="checkbox" aria-label={`${col.label} reminder for ${rowLabel(row)}`} title={auto ? "Follows the footage due date; tick or untick to set it by hand" : "Set by hand"} checked={checked} onChange={() => void save(row, field, !checked, "reminder")} />;
      }
    }
  };

  return (
    <PageShell wide data-testid="creator-tracking-page">
      <PageHeader title="Creator tracking" description="Every creator's progress after client approval, one row per creator per asset, like Ellie's sheet. Edit any cell in place." />
      {tabs}
      <CreatorDraftsPanel />
      <TrackingNudges clientSlug={clientSlug} clientName={clientName} />
      <ProductManager clientSlug={clientSlug} catalog={catalog} />
      {clientSlug && <ProductLookup clientSlug={clientSlug} products={catalog.products} onOpen={(row) =>
        setParam({ month: row.month, row: row.id, status: null, notgreen: null, creator: null })} />}
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col text-xs">Month
          <input type="month" aria-label="Month" className="h-8 rounded border px-2 text-sm" value={month} onChange={(e) => e.target.value && setParam({ month: e.target.value })} />
        </label>
        <span className="pb-1 font-semibold" data-testid="tracking-month">{monthLabel(month)}</span>
        <label className="flex flex-col text-xs">Status
          <select aria-label="Status filter" className="h-8 rounded border px-2 text-sm" value={statusFilter} onChange={(e) => setParam({ status: e.target.value || null })}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            <option value="__none">No status yet</option>
          </select>
        </label>
        <label className="flex items-center gap-1 pb-1 text-xs">
          <input type="checkbox" checked={notGreen} onChange={(e) => setParam({ notgreen: e.target.checked ? "1" : null })} /> Not green only
        </label>
        {creatorFilter && (
          <span className="flex items-center gap-2 pb-1 text-xs" data-testid="tracking-creator-filter">
            Showing {creatorFilterName}
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setParam({ creator: null })}>Show every creator</Button>
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {!clientSlug && <span className="text-xs text-muted-foreground">Pick a client at the top to add a row.</span>}
          <Button type="button" size="sm" variant="outline" disabled={!clientSlug} onClick={() => void add()}>Add row</Button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !rows ? (
        <LoadingState label="Loading the tracking table" />
      ) : shown.length === 0 ? (
        <EmptyState title={rows.length ? "No rows match these filters." : `No creator rows in ${monthLabel(month)}${clientSlug ? ` for ${clientName(clientSlug)}` : ""}.`} description={rows.length ? undefined : "A row starts by itself when a creator is client approved, or add one by hand."} />
      ) : (
        <div className="max-h-[75vh] overflow-auto rounded-lg border" data-testid="tracking-table">
          <table className="border-separate border-spacing-0 text-left text-xs" style={{ minWidth: COLUMNS.reduce((n, c) => n + c.width, 60) }}>
            <thead className="sticky top-0 z-20">
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c.field} scope="col" style={{ width: c.width, minWidth: c.width, left: c.frozen ? FROZEN_LEFT.get(c.field) : undefined }} className={`border-b bg-muted px-1 py-2 font-semibold ${c.frozen ? "sticky z-30" : ""}`}>{c.label}</th>
                ))}
                <th scope="col" className="border-b bg-muted px-1"><span className="sr-only">Row actions</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id} data-testid={`tracking-row-${row.id}`} data-focused={row.id === focusRow ? "true" : undefined} className={row.id === focusRow ? "outline outline-2 -outline-offset-2 outline-primary" : undefined}>
                  {COLUMNS.map((c) => {
                    const tone = c.status ? cellTone(row, c.field, today) : null;
                    return (
                      <td key={c.field} data-testid={`cell-${row.id}-${c.field}`} data-tone={tone ?? undefined}
                        style={{ width: c.width, minWidth: c.width, maxWidth: c.width, left: c.frozen ? FROZEN_LEFT.get(c.field) : undefined }}
                        className={`border-b px-1 py-0.5 align-middle ${c.frozen ? "sticky z-10 bg-background" : ""} ${tone ? TONE_CLASS[tone] : ""}`}>
                        {renderCell(row, c)}
                      </td>
                    );
                  })}
                  <td className="border-b px-1"><Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-label={`Delete the row for ${rowLabel(row)}`} onClick={() => void remove(row)}>Delete</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{rows ? `${shown.length} of ${rows.length} ${rows.length === 1 ? "row" : "rows"}.` : ""} Green is done, amber is in progress, red is late. Reminder boxes tick themselves 3 days, 1 day and 0 days before footage is due; tick or untick to set them by hand.</p>
      {dialog}
      <OpenAssetPanel clickupTaskId={openAsset} onClose={closeAsset} />
    </PageShell>
  );
}
