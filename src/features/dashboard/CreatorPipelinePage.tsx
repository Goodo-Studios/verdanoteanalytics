// Creator pipeline: staff page. Creators assigned to a client (creator_assignments) on a board
// by stage, or as a list. The pipeline only covers getting a creator approved (US-018): Applied,
// Shortlisted, Strategist approved, Client approved. After client approval, the creator's progress
// is tracked in Creators > Tracking, the way Ellie runs her sheet; a client-approved card links to
// its tracking rows ("See tracking") and puts the creator on tracking for an asset ("Add to
// tracking"). Creators still stored in an old stage show under Applied or Client approved. Staff
// move a creator's stage, set the owner and the next follow-up date, add creators from the roster
// and take them off a client. Moving the stage lets the database stage rule set the next follow-up.
//
// Not the Content Pipeline: /pipeline shows the ClickUp asset board and is unchanged. Approval
// board links (public links sent to clients) have their staff side on the Approval boards page.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLatestRequest } from "@/hooks/useLatestRequest";
import { Link } from "react-router-dom";
import { useSelectedClientSlug } from "@/contexts/ClientSelectionContext";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { DataTable, ErrorState, FilterBar, LoadingState, PageHeader, PageShell, SelectField, TextField, useConfirm, type DataColumn } from "@/components/page-kit";
import { useRolePrefix } from "@/hooks/useRolePath";
import { fmtDate } from "@/lib/formatters";
import {
  DashboardError,
  addCreatorsToBrand,
  loadAssignments,
  loadBrandsAndTeam,
  loadCreatorOptions,
  removeAssignment,
  updateAssignment,
  type AssignmentPatch,
  type BrandOption,
} from "./api";
import { addAssignmentToTracking, loadClientAssets, loadTrackingLinks, type AssetChoice, type TrackingLink } from "./creatorTrackingApi";
import {
  ALL_BRANDS,
  PIPELINE_LIST_COLUMNS,
  STAGES,
  TERMINAL_STAGES,
  addableCreators,
  boardColumns,
  creatorName,
  errorText,
  groupByStage,
  isClientApproved,
  oldStageLabel,
  ownerName,
  ownerOptions,
  readHiddenColumns,
  searchAssignments,
  stageIndex,
  stageLabel,
  trackingFor,
  trackingHref,
  writeHiddenColumns,
  type AppUser,
  type Assignment,
  type CreatorOption,
} from "./model";

const COMPACT = "h-8 text-xs";

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return ["22023", "23505", "P0002"].includes(e.code ?? "") ? e.message : errorText(e.code, e.message || fallback);
  return e instanceof Error ? e.message : fallback;
}

/** "See tracking" and "Add to tracking" on a client-approved card. */
function TrackingControls({ a, rows, prefix, onAdd }: {
  a: Assignment;
  rows: TrackingLink[];
  prefix: string;
  onAdd: (a: Assignment, asset: AssetChoice) => void;
}) {
  const [choices, setChoices] = useState<AssetChoice[] | null>(null);
  const [picking, setPicking] = useState(false);
  const name = creatorName(a);
  const assets = rows.map((r) => (r.asset_name ?? "").trim()).filter(Boolean);
  const open = () => {
    setPicking(true);
    if (!choices) loadClientAssets(a.client_slug).then(setChoices, () => setChoices([]));
  };
  return (
    <div className="mt-2 space-y-1 border-t pt-2" data-testid={`tracking-${a.id}`}>
      <div className="flex flex-wrap items-center gap-x-3">
        <Link to={trackingHref(prefix, a, rows)} className="underline">See tracking</Link>
        {!picking && <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={open}>Add to tracking</Button>}
      </div>
      <div className="text-muted-foreground">{rows.length ? `On tracking: ${assets.length ? assets.join(", ") : `${rows.length} ${rows.length === 1 ? "row" : "rows"}, no asset yet`}` : "Not on tracking yet"}</div>
      {picking && (
        <select aria-label={`Asset to track for ${name}`} className="h-8 w-full rounded border text-xs" value=""
          onChange={(e) => { const asset = choices?.find((c) => c.clickup_task_id === e.target.value); if (asset) { onAdd(a, asset); setPicking(false); } }}>
          <option value="">{choices ? (choices.length ? "Pick the asset" : "No ClickUp assets for this client") : "Loading assets..."}</option>
          {(choices ?? []).map((c) => <option key={c.clickup_task_id} value={c.clickup_task_id}>{c.task_name || c.clickup_task_id}</option>)}
        </select>
      )}
    </div>
  );
}

function AssignmentCard({ a, users, brandName, canRemove, tracking, prefix, onPatch, onRemove, onAddTracking }: {
  a: Assignment;
  users: AppUser[];
  brandName: string | null;
  canRemove: boolean;
  tracking: TrackingLink[];
  prefix: string;
  onPatch: (a: Assignment, patch: AssignmentPatch) => void;
  onRemove: (a: Assignment) => void;
  onAddTracking: (a: Assignment, asset: AssetChoice) => void;
}) {
  const name = creatorName(a);
  const old = oldStageLabel(a.stage);
  // A creator stored in an old stage keeps it until someone picks one of the current stages.
  const stageOptions = [...(old ? [{ value: a.stage, label: `${stageLabel(a.stage)} (old stage: ${old})` }] : []), ...STAGES.map((s) => ({ value: s.value as string, label: s.label }))];
  return (
    <li className="rounded-md border bg-card p-2 text-xs" data-testid={`assignment-${a.id}`}>
      <div className="font-medium">{name}</div>
      {brandName && <div className="text-muted-foreground">{brandName}</div>}
      {a.brief_name && <div className="text-muted-foreground">Brief: {a.brief_name}</div>}
      {old && <div className="text-muted-foreground">Old stage: {old}</div>}
      <div className="mt-2 space-y-1">
        <SelectField label={`Stage for ${name}`} hideLabel inputClassName={COMPACT} value={a.stage} onChange={(e) => onPatch(a, { stage: e.target.value })} options={stageOptions} />
        <SelectField label={`Owner for ${name}`} hideLabel inputClassName={COMPACT} value={a.owner_id ?? ""} onChange={(e) => onPatch(a, { owner_id: e.target.value || null })} placeholder="No owner" options={ownerOptions(users, a.owner_id).map((u) => ({ value: u.id, label: `${u.name}${u.active ? "" : " (inactive)"}` }))} />
        <TextField label={`Follow-up for ${name}`} hideLabel type="date" inputClassName={COMPACT} value={a.next_follow_up_at ?? ""} onChange={(e) => onPatch(a, { next_follow_up_at: e.target.value || null })} />
      </div>
      {isClientApproved(a.stage) && <TrackingControls a={a} rows={tracking} prefix={prefix} onAdd={onAddTracking} />}
      {canRemove && (
        <Button type="button" variant="link" size="sm" className="mt-2 h-auto p-0 text-xs text-destructive" onClick={() => onRemove(a)}>Remove from client</Button>
      )}
    </li>
  );
}

/** "Columns": show or hide list columns. Creator always shows; the choice is kept per user in this browser. */
function ColumnPicker({ offered, hidden, onToggle, onShowAll }: {
  offered: readonly { key: string; label: string }[];
  hidden: Set<string>;
  onToggle: (key: string) => void;
  onShowAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const count = offered.filter((c) => hidden.has(c.key)).length;
  return (
    <div className="relative">
      <Button type="button" variant="outline" className="h-10" aria-expanded={open} aria-controls="pipeline-columns" onClick={() => setOpen(!open)}>
        Columns{count ? ` (${count} hidden)` : ""}
      </Button>
      {open && (
        <fieldset id="pipeline-columns" className="absolute right-0 z-20 mt-1 w-52 space-y-1 rounded-md border bg-popover p-2 text-sm shadow">
          <legend className="sr-only">Columns shown</legend>
          {offered.map((c) => (
            <label key={c.key} className="flex items-center gap-2">
              <input type="checkbox" checked={!hidden.has(c.key)} onChange={() => onToggle(c.key)} /> {c.label}
            </label>
          ))}
          {count > 0 && <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onShowAll}>Show all columns</Button>}
        </fieldset>
      )}
    </div>
  );
}

function AddCreators({ creators, onBrand, onAdd }: { creators: CreatorOption[] | null; onBrand: Assignment[]; onAdd: (ids: string[]) => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const options = useMemo(() => addableCreators(creators ?? [], onBrand, query).slice(0, 50), [creators, onBrand, query]);
  if (!creators) return <LoadingState label="Loading the roster" count={3} />;
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  return (
    <div className="rounded-lg border p-3 space-y-2" role="group" aria-label="Add creators">
      <TextField label="Search the roster" hideLabel placeholder="Search creators" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="max-h-64 overflow-y-auto text-sm">
        {options.map((c) => (
          <li key={c.id}>
            <label className="flex items-center gap-2 py-0.5">
              <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              {c.name}{c.scale ? ` (scale ${c.scale})` : ""}
            </label>
          </li>
        ))}
        {options.length === 0 && <li className="text-muted-foreground">No creators match.</li>}
      </ul>
      <Button type="button" size="sm" disabled={picked.size === 0}
        onClick={() => { onAdd([...picked]); setPicked(new Set()); }}>
        Add {picked.size} {picked.size === 1 ? "creator" : "creators"}
      </Button>
    </div>
  );
}

export default function CreatorPipelinePage() {
  const prefix = useRolePrefix();
  const { confirm, dialog } = useConfirm();
  // The client comes from the one switcher at the top of the app. "All clients" shows every client's creators.
  const selected = useSelectedClientSlug();
  const brand = selected || ALL_BRANDS;
  const [view, setView] = useState<"board" | "list">("board");
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const storage = typeof window === "undefined" ? null : window.localStorage;
  const [hidden, setHidden] = useState<Set<string>>(() => readHiddenColumns(storage, userId));
  useEffect(() => setHidden(readHiddenColumns(storage, userId)), [storage, userId]);
  const saveHidden = (next: Set<string>) => {
    setHidden(next);
    writeHiddenColumns(storage, userId, next);
  };
  const toggleColumn = (key: string) => {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    saveHidden(next);
  };
  const [query, setQuery] = useState("");
  const [base, setBase] = useState<{ brands: BrandOption[]; users: AppUser[] } | null>(null);
  const [rows, setRows] = useState<Assignment[] | null>(null);
  const [tracking, setTracking] = useState<TrackingLink[]>([]);
  const [creators, setCreators] = useState<CreatorOption[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    loadBrandsAndTeam().then(setBase, (e) => setError(messageOf(e, "Could not load clients.")));
  }, []);
  // Only the newest load may set rows: a slow answer for the client picked before must not
  // replace the rows of the client picked after it.
  const latest = useLatestRequest();
  const loadRows = useCallback(async () => {
    const isCurrent = latest.begin();
    if (!brand) return setRows(null);
    try {
      const [assignments, links] = await Promise.all([loadAssignments(brand), loadTrackingLinks(brand).catch(() => [] as TrackingLink[])]);
      if (!isCurrent()) return;
      setRows(assignments);
      setTracking(links);
    } catch (e) {
      if (isCurrent()) setError(messageOf(e, "Could not load the pipeline."));
    }
  }, [brand, latest]);
  // A change that finishes after the client was switched reloads the client shown now, not the
  // one it was started on.
  const loadRowsRef = useRef(loadRows);
  useEffect(() => {
    loadRowsRef.current = loadRows;
  }, [loadRows]);
  useEffect(() => {
    setRows(null);
    void loadRows();
  }, [loadRows]);
  useEffect(() => {
    if (adding && !creators) loadCreatorOptions().then(setCreators, (e) => setError(messageOf(e, "Could not load the roster.")));
  }, [adding, creators]);

  const brandNames = useMemo(() => new Map((base?.brands ?? []).map((b) => [b.slug, b.name])), [base]);
  const users = base?.users ?? [];
  const isAll = brand === ALL_BRANDS;
  const columns = boardColumns();
  const visible = useMemo(() => searchAssignments(rows ?? [], query, brandNames), [rows, query, brandNames]);
  const grouped = useMemo(() => groupByStage(visible, columns), [visible, columns]);
  const closed = visible.filter((r) => TERMINAL_STAGES.includes(r.stage)).length;

  // Switching client closes the add-creators panel.
  useEffect(() => setAdding(false), [brand]);
  const run = async (fn: () => Promise<string | void>, ok: string, fallback: string) => {
    setError(null);
    setNotice(null);
    try {
      setNotice((await fn()) || ok);
    } catch (e) {
      setError(messageOf(e, fallback));
    }
    await loadRowsRef.current();
  };
  const patch = (a: Assignment, p: AssignmentPatch) =>
    void run(
      () => updateAssignment(a.id, p),
      p.stage === "client_approved" ? `${creatorName(a)} moved to Client approved. Progress from here is on Tracking: use Add to tracking to pick the asset.` : `${creatorName(a)} updated.`,
      "The change could not be saved.",
    );
  const addTracking = (a: Assignment, asset: AssetChoice) =>
    void run(async () => {
      const row = await addAssignmentToTracking(a.id, asset);
      return `${creatorName(a)} added to tracking for ${asset.task_name || "the asset"} (${row.month}).`;
    }, "", "The creator could not be added to tracking.");
  const remove = async (a: Assignment) => {
    const ok = await confirm({
      title: `Take ${creatorName(a)} off ${brandNames.get(a.client_slug) ?? a.client_slug}?`,
      description: "Their stage, owner and dates for this client are deleted.",
      actionLabel: "Remove",
    });
    if (!ok) return;
    void run(() => removeAssignment(a.id), `${creatorName(a)} removed.`, "The creator could not be removed.");
  };
  const add = (ids: string[]) => void run(() => addCreatorsToBrand(brand, ids), `${ids.length} added as Applied.`, "The creators could not be added.");
  // Client is only a column on All clients; on one client it would repeat the same name on every row.
  const offeredColumns = PIPELINE_LIST_COLUMNS.filter((c) => isAll || c.key !== "client");
  const allColumns: DataColumn<Assignment>[] = [
    { key: "creator", header: "Creator", cell: (a) => creatorName(a) },
    { key: "client", header: "Client", cell: (a: Assignment) => brandNames.get(a.client_slug) ?? a.client_slug },
    { key: "stage", header: "Stage", cell: (a) => stageLabel(a.stage) },
    { key: "owner", header: "Owner", cell: (a) => ownerName(users, a.owner_id) },
    { key: "followup", header: "Follow-up", cell: (a) => (a.next_follow_up_at ? fmtDate(a.next_follow_up_at) : "") },
    { key: "brief", header: "Brief", cell: (a) => a.brief_name ?? "" },
    { key: "tracking", header: "Tracking", cell: (a) => (isClientApproved(a.stage) ? <Link to={trackingHref(prefix, a, trackingFor(tracking, a))} className="underline">See tracking</Link> : "") },
  ];
  const listColumns = allColumns.filter((c) => c.key === "creator" || (offeredColumns.some((o) => o.key === c.key) && !hidden.has(c.key)));
  const card = (a: Assignment) => (
    <AssignmentCard key={a.id} a={a} users={users} brandName={isAll ? brandNames.get(a.client_slug) ?? a.client_slug : null} canRemove={!isAll}
      tracking={trackingFor(tracking, a)} prefix={prefix} onPatch={patch} onRemove={(x) => void remove(x)} onAddTracking={addTracking} />
  );

  return (
    <PageShell wide data-testid="creator-pipeline-page">
      <PageHeader title="Creator pipeline" description="Getting a creator approved: Applied, Shortlisted, Strategist approved, Client approved. After client approval, their progress is on Tracking." />
      {brand && (
        <FilterBar search={{ value: query, onChange: setQuery, label: "Search the pipeline", placeholder: "Search" }}>
          <div role="group" aria-label="View" className="flex h-10 gap-1">
            {(["board", "list"] as const).map((v) => (
              <Button key={v} type="button" size="sm" variant={view === v ? "secondary" : "outline"} className="h-10" aria-pressed={view === v} onClick={() => setView(v)}>
                {v === "board" ? "Board" : "List"}
              </Button>
            ))}
          </div>
          {view === "list" && <ColumnPicker offered={offeredColumns} hidden={hidden} onToggle={toggleColumn} onShowAll={() => saveHidden(new Set())} />}
          {!isAll && <Button type="button" variant="outline" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add creators"}</Button>}
          {!isAll && <Link to={`${prefix}/clients/${encodeURIComponent(brand)}`} className="flex h-10 items-center text-sm underline">Client page</Link>}
        </FilterBar>
      )}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && (!rows && brand ? <ErrorState message={error} onRetry={() => { setError(null); void loadRows(); }} /> : <p role="alert" className="text-sm text-destructive">{error}</p>)}
      {adding && !isAll && <AddCreators creators={creators} onBrand={rows ?? []} onAdd={add} />}

      {!rows ? (
        error ? null : <LoadingState label="Loading creators" />
      ) : view === "board" ? (
        <>
          <div className="flex gap-3 overflow-x-auto pb-2" aria-label="Board">
            {columns.map((stage) => (
              <section key={stage} aria-label={stageLabel(stage)} className="w-60 shrink-0 rounded-lg bg-muted p-2">
                <h2 className="mb-2 text-xs font-semibold">{stageLabel(stage)} ({grouped.get(stage)?.length ?? 0})</h2>
                <ul className="space-y-2">{(grouped.get(stage) ?? []).map(card)}</ul>
              </section>
            ))}
          </div>
          {closed > 0 && <p className="text-xs text-muted-foreground">{closed} declined or passed {closed === 1 ? "creator is" : "creators are"} in the List view.</p>}
        </>
      ) : (
        <DataTable
          label="Creator list"
          columns={listColumns}
          rows={[...visible].sort((a, b) => stageIndex(a.stage) - stageIndex(b.stage) || creatorName(a).localeCompare(creatorName(b)))}
          rowKey={(a) => a.id}
          empty="No creators on this client yet."
        />
      )}
      <p className="text-xs text-muted-foreground">
        Client approval links and the client&apos;s votes are on{" "}
        <Link to={brand && !isAll ? `${prefix}/approval-boards?brand=${encodeURIComponent(brand)}` : `${prefix}/approval-boards`} className="underline">Approval boards</Link>.
      </p>
      {dialog}
    </PageShell>
  );
}
