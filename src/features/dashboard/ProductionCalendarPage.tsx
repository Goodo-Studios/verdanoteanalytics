// Production calendar: staff page (consolidation step 5c, port of the old
// dashboard's /production/calendar). Shoots for one month, grouped by day.
// Each shoot shows its client, location (a linked location or typed text),
// notes, the talent confirmed onto it and its schedule blocks with the talent
// and crew called for each block, and whether a call sheet exists. Staff
// schedule, edit and delete shoots, confirm and remove talent, and add, edit
// and delete blocks, all through the checked functions. Casting itself is on
// the Casting page and call sheets on the Call sheets page.
// US-008: a shoot links to the ClickUp assets being shot (shoot_assets), several per shoot and
// from more than one client on a shared day. The shoot dialogs have an Assets picker that searches
// a client's ClickUp assets by name; each linked asset on the entry opens the asset's task panel.
// The month view places shoots on their days; a day or the New shoot button opens
// the shoot form. The list view is kept as a toggle. The day view (US-035) puts
// one day's shoots on a time grid with their blocks placed by time. The shoot
// form warns about actors already booked on its date with another client, and
// any roster actor can be cast straight onto a shoot in one step (US-031,
// cast_actor_onto_shoot). Not ported: the Google Calendar sync.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLatestRequest } from "@/hooks/useLatestRequest";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState, PageHeader, PageShell, SelectField, TextField, useConfirm } from "@/components/page-kit";
import { useRolePrefix } from "@/hooks/useRolePath";
import { DashboardError, loadBrandsAndTeam, type BrandOption } from "./api";
import { CalendarSyncNotes } from "./CalendarSyncNotes";
import { castActorOntoShoot, confirmTalent, createBlock, createShoot, deleteBlock, deleteShoot, loadBookingsOn, loadCalendar, markFootageUploaded, searchActors, searchClientAssets, setShootAssets, unconfirmTalent, updateBlock, updateShoot, type ActorOption, type CalendarData } from "./productionApi";
import { shootInvolvesClient } from "./productionOverviewModel";
import { PropReturnsDue } from "./PropReturnsDue";
import { OpenAssetPanel } from "@/features/home/OpenAssetPanel";
import { AssetStatusChip } from "@/features/home/AssetStatusChip";
import { useAssetStatuses } from "@/hooks/useTaskStatuses";
import { footageSyncText, useShootFootageLogs } from "@/hooks/useShootFootageLog";
import {
  addPicked,
  assetLabel,
  sortAssets,
  type AssetOption,
  type PickedAsset,
  EMPTY_BLOCK_FORM,
  activeClientOptions,
  bookingWarning,
  bookingsFromCalendar,
  busyOnDate,
  dayHours,
  minutesOf,
  parseDay,
  shiftDay,
  type Booking,
  monthGrid,
  shootsByDay,
  EMPTY_SHOOT_FORM,
  blockToForm,
  callSheetState,
  formToBlockArgs,
  formToShootArgs,
  formatTime,
  groupByDate,
  monthLabel,
  monthRange,
  parseMonth,
  shiftMonth,
  shootToForm,
  sortBlocks,
  type BlockForm,
  type Casting,
  type Option,
  type Shoot,
  type ShootBlock,
  type ShootForm,
} from "./productionModel";
import { errorText, formatDay, todayValue } from "./model";

const LINK_BTN = "h-auto p-0 text-xs";

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return e.code === "42501" ? errorText(e.code, fallback) : e.message || fallback;
  return e instanceof Error ? e.message : fallback;
}

function AssetPicker({ picked, brands, defaultClient, onChange }: {
  picked: PickedAsset[]; brands: BrandOption[]; defaultClient: string; onChange: (next: PickedAsset[]) => void;
}) {
  const [client, setClient] = useState(defaultClient);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<AssetOption[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const names = useMemo(() => new Map(brands.map((b) => [b.slug, b.name])), [brands]);
  useEffect(() => { if (!client && defaultClient) setClient(defaultClient); }, [client, defaultClient]);
  useEffect(() => {
    if (!client) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => {
      searchClientAssets(client, query).then(
        (rows) => { if (live) { setHits(rows); setSearchError(null); } },
        () => { if (live) { setHits([]); setSearchError("Could not search this client's assets."); } },
      );
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [client, query]);
  const pickedIds = new Set(picked.map((p) => p.clickup_task_id));
  const open = (hits ?? []).filter((h) => !pickedIds.has(h.clickup_task_id));
  return (
    <fieldset className="space-y-2 rounded border p-2 sm:col-span-3" data-testid="asset-picker">
      <legend className="px-1 text-xs font-semibold">Assets</legend>
      {picked.length === 0 ? <p className="text-xs text-muted-foreground">No assets linked yet.</p> : (
        <ul className="space-y-1 text-xs" aria-label="Linked assets">
          {picked.map((p) => (
            <li key={p.clickup_task_id} className="flex items-center gap-2" data-testid={`picked-${p.clickup_task_id}`}>
              <span className="font-medium">{p.asset_name}</span>
              <span className="text-muted-foreground">{names.get(p.client_slug) ?? p.client_slug}</span>
              <Button type="button" variant="link" size="sm" className={LINK_BTN} aria-label={`Remove ${p.asset_name} from the shoot`} onClick={() => onChange(picked.filter((x) => x.clickup_task_id !== p.clickup_task_id))}>remove</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <SelectField label="Asset client" value={client} onChange={(e) => setClient(e.target.value)} placeholder="Pick a client" options={activeClientOptions(brands, client).map((b) => ({ value: b.slug, label: b.name }))} />
        <TextField label="Search assets" placeholder="Asset name" value={query} disabled={!client} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {searchError && <p className="text-xs text-destructive">{searchError}</p>}
      {client && hits && (open.length === 0 ? <p className="text-xs text-muted-foreground">{hits.length === 0 ? "No ClickUp assets match." : "Every match is already linked."}</p> : (
        <ul className="max-h-40 space-y-1 overflow-y-auto text-xs" aria-label="Matching assets">
          {open.map((h) => (
            <li key={h.clickup_task_id}>
              <Button type="button" variant="outline" size="sm" className="h-auto px-2 py-0.5 text-xs" aria-label={`Add ${assetLabel(h)}`} onClick={() => onChange(addPicked(picked, h))}>
                + {assetLabel(h)}{h.stage ? <span className="ml-1 text-muted-foreground">({h.stage})</span> : null}
              </Button>
            </li>
          ))}
        </ul>
      ))}
    </fieldset>
  );
}

function ShootEditor({ initial, title, busy, brands, linkedLocation, fixedClient, shootId = null, confirmed = [], clientName, onSave, onCancel }: {
  initial: ShootForm; title: string; busy: boolean; brands: BrandOption[]; linkedLocation?: string; fixedClient: boolean; shootId?: string | null; confirmed?: Casting[]; clientName: (slug: string) => string; onSave: (f: ShootForm) => void; onCancel: () => void;
}) {
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<ShootForm>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <form aria-label={title} className="space-y-2 rounded-lg border p-3" onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="grid gap-2 sm:grid-cols-3">
        <SelectField label="Shoot client" disabled={fixedClient} value={form.client_slug} onChange={(e) => set({ client_slug: e.target.value })} placeholder="Pick a client" options={activeClientOptions(brands, form.client_slug).map((b) => ({ value: b.slug, label: b.name }))} />
        <TextField label="Shoot date" type="date" value={form.shoot_date} onChange={(e) => set({ shoot_date: e.target.value })} />
        {form.location_id ? (
          <div className="text-sm">
            <p>Linked location: {linkedLocation ?? "Location reference"}</p>
            <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => set({ location_id: "", location: linkedLocation ?? "" })}>Use a typed location</Button>
          </div>
        ) : <TextField label="Typed location" value={form.location} onChange={(e) => set({ location: e.target.value })} />}
        <TextField label="Shoot notes" className="sm:col-span-2" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
        <AssetPicker picked={form.assets} brands={brands} defaultClient={form.client_slug} onChange={(assets) => set({ assets })} />
      </div>
      <BookedThatDay date={form.shoot_date} shootId={shootId} confirmed={confirmed} clientName={clientName} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving..." : "Save shoot"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** Who is already booked on the form's date, across every client (US-031). Advisory: saving is never blocked. */
function BookedThatDay({ date, shootId, confirmed, clientName }: { date: string; shootId: string | null; confirmed: Casting[]; clientName: (slug: string) => string }) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  useEffect(() => {
    let live = true;
    if (!parseDay(date)) {
      setBookings([]);
      return;
    }
    loadBookingsOn(date).then((b) => { if (live) setBookings(b); }, () => { if (live) setBookings([]); });
    return () => { live = false; };
  }, [date]);
  const booked = busyOnDate(bookings, date, shootId);
  if (booked.size === 0) return null;
  const clashes = confirmed.flatMap((c) => { const other = booked.get(c.actor_id); return other ? [bookingWarning(c.actors?.name ?? "Actor", other, clientName)] : []; });
  return (
    <div role="note" aria-label="Already booked that day" data-testid="booked-that-day" className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
      {clashes.map((w) => <p key={w} className="font-semibold">Double-booking: {w}</p>)}
      <p><span className="font-semibold">Already booked that day:</span> {[...booked.values()].map((b) => `${b.actor_name} (${clientName(b.client_slug)})`).join(", ")}</p>
    </div>
  );
}

/** Find any roster actor and cast them onto this shoot in one step (cast_actor_onto_shoot). */
function CastFromRoster({ shoot, booked, confirmedActorIds, disabled, clientName, onCast }: {
  shoot: Shoot; booked: Map<string, Booking>; confirmedActorIds: Set<string>; disabled: boolean; clientName: (slug: string) => string; onCast: (a: ActorOption) => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ActorOption[]>([]);
  useEffect(() => {
    let live = true;
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      searchActors(q).then((r) => { if (live) setResults(r); }, () => { if (live) setResults([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const shown = results.filter((a) => !confirmedActorIds.has(a.id));
  return (
    <div className="mt-1">
      <TextField label={`Cast onto shoot ${shoot.id}`} hideLabel placeholder="Cast onto shoot: type an actor's name" className="w-64" value={q} onChange={(e) => setQ(e.target.value)} />
      {shown.length > 0 && (
        <ul aria-label={`Actors to cast onto shoot ${shoot.id}`} className="mt-1 space-y-0.5">
          {shown.map((a) => {
            const other = booked.get(a.id);
            return (
              <li key={a.id} className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={disabled} onClick={() => { onCast(a); setQ(""); }}>Cast {a.name}</Button>
                {other && <span className="text-amber-800">{bookingWarning(a.name, other, clientName)}</span>}
                {a.do_not_use_again && <span className="text-destructive">Marked do not use again</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** One day on a time grid: a column per shoot, its schedule blocks placed by time (US-035). */
function DayGrid({ day, shoots, clientName }: { day: string; shoots: Shoot[]; clientName: (slug: string) => string }) {
  if (shoots.length === 0) return <p className="text-sm text-muted-foreground">{`No shoots on ${formatDay(day)}.`}</p>;
  const { startHour, endHour } = dayHours(shoots);
  const HEAD = 24;
  const height = (endHour - startHour) * 60 + HEAD;
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  return (
    <div role="region" aria-label={`Schedule for ${formatDay(day)}`} data-testid="day-grid" className="overflow-x-auto rounded-lg border">
      <div className="flex min-w-[36rem] text-xs">
        <div className="relative w-16 shrink-0 border-r" style={{ height }}>
          {hours.map((h) => (
            <div key={h} className="absolute right-1 text-muted-foreground" style={{ top: HEAD + (h - startHour) * 60 - 6 }}>{formatTime(`${String(h).padStart(2, "0")}:00`)}</div>
          ))}
        </div>
        {shoots.map((s) => (
          <div key={s.id} className="relative min-w-40 flex-1 border-r last:border-r-0" style={{ height }} data-testid={`day-column-${s.id}`}>
            <div className="h-6 truncate border-b bg-muted px-1 font-semibold leading-6">{clientName(s.client_slug)}</div>
            {hours.map((h) => <div key={h} aria-hidden className="absolute inset-x-0 border-t border-dashed" style={{ top: HEAD + (h - startHour) * 60 }} />)}
            {s.shoot_schedule_blocks.length === 0 && <p className="p-1 text-muted-foreground">No blocks yet.</p>}
            {sortBlocks(s.shoot_schedule_blocks).map((b) => {
              const top = minutesOf(b.start_time) - startHour * 60;
              const len = Math.max(minutesOf(b.end_time) - minutesOf(b.start_time), 20);
              return (
                <div key={b.id} data-testid={`day-block-${b.id}`} className="absolute inset-x-1 overflow-hidden rounded border bg-secondary p-1" style={{ top: HEAD + top, height: len }}>
                  <div className="font-medium">{b.label}</div>
                  <div>{formatTime(b.start_time)} to {formatTime(b.end_time)}{b.location ? ` · ${b.location}` : ""}</div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function BlockEditor({ initial, busy, talent, crew, onSave, onCancel }: {
  initial: BlockForm; busy: boolean; talent: Casting[]; crew: Option[]; onSave: (f: BlockForm) => void; onCancel: () => void;
}) {
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<BlockForm>) => setForm((f) => ({ ...f, ...patch }));
  const toggle = (key: "talent" | "crew", id: string) => set({ [key]: form[key].includes(id) ? form[key].filter((x) => x !== id) : [...form[key], id] } as Partial<BlockForm>);
  return (
    <form aria-label="Schedule block" className="mt-2 space-y-2 rounded border p-2" onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
      <div className="flex flex-wrap gap-2">
        <TextField label="Block label" hideLabel placeholder="Label, for example Kitchen scenes" value={form.label} onChange={(e) => set({ label: e.target.value })} />
        <TextField label="Block start" hideLabel type="time" value={form.start_time} onChange={(e) => set({ start_time: e.target.value })} />
        <TextField label="Block end" hideLabel type="time" value={form.end_time} onChange={(e) => set({ end_time: e.target.value })} />
        <TextField label="Block location" hideLabel placeholder="Room or spot" value={form.location} onChange={(e) => set({ location: e.target.value })} />
        <TextField label="Block notes" hideLabel placeholder="Notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
      </div>
      <div className="text-xs">Talent called: {talent.length === 0 ? <span className="text-muted-foreground">confirm talent onto the shoot first</span> : talent.map((t) => (
        <label key={t.id} className="mr-3"><input type="checkbox" checked={form.talent.includes(t.id)} onChange={() => toggle("talent", t.id)} /> {t.actors?.name ?? "Actor"}</label>
      ))}</div>
      <div className="text-xs">Crew called: {crew.map((c) => (
        <label key={c.id} className="mr-3"><input type="checkbox" checked={form.crew.includes(c.id)} onChange={() => toggle("crew", c.id)} /> {c.name}</label>
      ))}</div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>Save block</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export default function ProductionCalendarPage() {
  const prefix = useRolePrefix();
  const [params, setParams] = useSearchParams();
  const rawView = params.get("view");
  // ?only=<client> (from Production > Overview, US-039): that client's shoots and shoots carrying its assets.
  const only = params.get("only") ?? "";
  const withOnly = (p: Record<string, string>): Record<string, string> => (only ? { ...p, only } : p);
  const showAllClients = () => { const next = new URLSearchParams(params); next.delete("only"); setParams(next, { replace: true }); };
  const view = rawView === "list" ? "list" : rawView === "day" ? "day" : "month";
  const dayParam = view === "day" ? parseDay(params.get("day")) : null;
  const month = dayParam ? dayParam.slice(0, 7) : parseMonth(params.get("month"), new Date());
  const day = view === "day" ? dayParam ?? `${month}-01` : null;
  const [data, setData] = useState<CalendarData | null>(null);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [adding, setAdding] = useState(false);
  const [addDate, setAddDate] = useState("");
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [editingShoot, setEditingShoot] = useState<string | null>(null);
  const [editingBlock, setEditingBlock] = useState<{ shootId: string; block: ShootBlock | null } | null>(null);
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const closeAsset = useCallback(() => setOpenAsset(null), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  // Only the newest load may set the shoots: a slow answer for the month left behind must not
  // replace the month now shown.
  const latest = useLatestRequest();
  const load = useCallback(async () => {
    const isCurrent = latest.begin();
    const { from, to } = monthRange(month);
    try {
      const next = await loadCalendar(from, to);
      if (!isCurrent()) return;
      setData(next);
      setLoadError(null);
    } catch (e) {
      if (isCurrent()) setLoadError(messageOf(e, "Could not load shoots."));
    }
  }, [month, latest]);
  // A change that finishes after the month was switched reloads the month shown now.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  useEffect(() => {
    loadBrandsAndTeam().then((b) => setBrands(b.brands), () => setBrands([]));
  }, []);

  const names = useMemo(() => new Map(brands.map((b) => [b.slug, b.name])), [brands]);
  const crewName = useMemo(() => new Map((data?.crew ?? []).map((c) => [c.id, c.name])), [data]);
  const shownShoots = useMemo(() => (data?.shoots ?? []).filter((s) => !only || shootInvolvesClient(s, only)), [data, only]);
  const days = useMemo(() => groupByDate(shownShoots), [shownShoots]);
  const castingsOf = (s: Shoot) => (data?.castings ?? []).filter((c) => c.client_slug === s.client_slug);
  const goMonth = (m: string) => { setPickedDay(null); setParams(withOnly({ month: m, ...(view === "list" ? { view } : {}) }), { replace: true }); };
  const goDay = (d: string) => setParams(withOnly({ month: d.slice(0, 7), view: "day", day: d }), { replace: true });
  const goView = (v: "month" | "list" | "day") => {
    if (v === "day") {
      const today = todayValue(new Date());
      goDay(pickedDay ?? (today.startsWith(month) ? today : `${month}-01`));
      return;
    }
    setParams(withOnly({ month, ...(v === "list" ? { view: v } : {}) }), { replace: true });
  };
  const clientName = (slug: string) => names.get(slug) ?? slug;
  const locationNames = useMemo(() => new Map((data?.locations ?? []).map((location) => [location.id, location.name])), [data]);
  const monthBookings = useMemo(() => bookingsFromCalendar(data?.shoots ?? [], data?.castings ?? []), [data]);
  const grid = useMemo(() => monthGrid(month), [month]);
  const byDay = useMemo(() => shootsByDay(shownShoots), [shownShoots]);
  // US-023: each linked asset shows its current ClickUp status, re-read every minute.
  const assetIds = useMemo(() => (data?.shoots ?? []).flatMap((s) => (s.shoot_assets ?? []).map((a) => a.clickup_task_id)), [data]);
  const { data: assetStatuses, refetch: refetchAssetStatuses } = useAssetStatuses(assetIds);
  // US-024: what the Footage uploaded button did on each shoot, and where its ClickUp write stands.
  const footageShootIds = useMemo(() => (data?.shoots ?? []).filter((s) => (s.shoot_assets ?? []).length > 0).map((s) => s.id), [data]);
  const { data: footageLogs, refetch: refetchFootageLogs } = useShootFootageLogs(footageShootIds);
  const shownDays = view === "list" ? days : days.filter(([d]) => d === (view === "day" ? day : pickedDay));
  const startAdd = (date: string) => { setAddDate(date); setAdding(true); setError(null); setNotice(null); };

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
    setBusy(false);
    await loadRef.current();
    return ok;
  };

  const recordFootage = (shoot: Shoot) => {
    void run(async () => {
      const result = await markFootageUploaded(shoot);
      if (result.advanced) void refetchAssetStatuses();
      void refetchFootageLogs();
      return [
        result.advanced
          ? `Moved ${result.advanced} ${result.advanced === 1 ? "asset" : "assets"} to ready for editing queue. ClickUp sync is queued.`
          : "No assets moved.",
        result.already_recorded ? `Already recorded: ${result.already_recorded}.` : "",
        result.unchanged ? `Not in Production, left as they are: ${result.unchanged}.` : "",
        result.unavailable ? `Check client, asset access or ClickUp status setup for ${result.unavailable} linked ${result.unavailable === 1 ? "asset" : "assets"}.` : "",
      ].filter(Boolean).join(" ");
    });
  };

  const saveShoot = (form: ShootForm, id: string | null) => {
    let args;
    try {
      args = formToShootArgs(form);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the form.");
      return;
    }
    const before = id ? data?.shoots.find((s) => s.id === id) : undefined;
    const assetsChanged = JSON.stringify(sortAssets(before?.shoot_assets).map((a) => a.clickup_task_id)) !== JSON.stringify(form.assets.map((a) => a.clickup_task_id));
    void run(async () => {
      let shootId = id;
      if (id) await updateShoot(id, args);
      else shootId = await createShoot(args);
      if (shootId && assetsChanged) await setShootAssets(shootId, form.assets);
      const n = form.assets.length;
      return `Shoot saved for ${names.get(args.p_client_slug) ?? args.p_client_slug} on ${formatDay(args.p_shoot_date)}${n ? ` with ${n} ${n === 1 ? "asset" : "assets"}` : ""}.`;
    }).then((ok) => {
      if (!ok) return;
      setAdding(false);
      setEditingShoot(null);
      if (args.p_shoot_date.slice(0, 7) !== month) goMonth(args.p_shoot_date.slice(0, 7));
    });
  };

  const saveBlock = (form: BlockForm) => {
    if (!editingBlock) return;
    let args;
    try {
      args = formToBlockArgs(form);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the block.");
      return;
    }
    const target = editingBlock;
    void run(async () => {
      if (target.block) await updateBlock(target.block.id, args, target.shootId);
      else await createBlock(target.shootId, args);
      return `Block "${args.p_label}" saved.`;
    }).then((ok) => { if (ok) setEditingBlock(null); });
  };

  const removeShoot = async (s: Shoot) => {
    const who = names.get(s.client_slug) ?? s.client_slug;
    if (!(await confirm({ title: `Delete the ${who} shoot on ${formatDay(s.shoot_date)}?`, description: "Its schedule blocks and call sheet go with it.", actionLabel: "Delete" }))) return;
    void run(async () => { await deleteShoot(s.id); return "Shoot deleted."; });
  };
  const removeBlock = async (b: ShootBlock, shootId: string) => {
    if (!(await confirm({ title: `Delete the block "${b.label}"?`, description: "This cannot be undone.", actionLabel: "Delete" }))) return;
    void run(async () => { await deleteBlock(b.id, shootId); return "Block deleted."; });
  };

  return (
    <PageShell data-testid="production-calendar-page">
      <PageHeader title="Production calendar" description="Booked shoots by day: location, confirmed talent, schedule blocks and call sheets." />
      {only && (
        <p className="flex flex-wrap items-center gap-2 rounded border bg-muted/40 px-2 py-1 text-sm" data-testid="only-client">
          Showing {clientName(only)} only.
          <Button type="button" size="sm" variant="link" className="h-auto p-0" onClick={showAllClients}>Show all clients</Button>
        </p>
      )}
      <PropReturnsDue from={monthRange(month).from} to={monthRange(month).to} today={todayValue(new Date())} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {view === "day" && day ? (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => goDay(shiftDay(day, -1))}>Previous day</Button>
            <span className="font-semibold" data-testid="calendar-day">{formatDay(day)}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => goDay(shiftDay(day, 1))}>Next day</Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => goMonth(shiftMonth(month, -1))}>Previous month</Button>
            <span className="font-semibold" data-testid="calendar-month">{monthLabel(month)}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => goMonth(shiftMonth(month, 1))}>Next month</Button>
          </>
        )}
        <div role="group" aria-label="Calendar view" className="ml-auto flex gap-1">
          {(["month", "list", "day"] as const).map((v) => (
            <Button key={v} type="button" size="sm" variant={view === v ? "secondary" : "outline"} aria-pressed={view === v} onClick={() => goView(v)}>{v === "month" ? "Month" : v === "list" ? "List" : "Day"}</Button>
          ))}
        </div>
      </div>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {adding ? (
        <ShootEditor key={addDate} initial={{ ...EMPTY_SHOOT_FORM, shoot_date: addDate }} title="Schedule a shoot" busy={busy} brands={brands} fixedClient={false} clientName={clientName} onSave={(f) => saveShoot(f, null)} onCancel={() => setAdding(false)} />
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => startAdd((view === "day" ? day : pickedDay) ?? "")}>New shoot</Button>
      )}

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState label="Loading shoots" />
      ) : view === "list" && days.length === 0 ? <EmptyState title={`No shoots in ${monthLabel(month)}.`} /> : (
        <>
        {view === "month" && (
          <div role="grid" aria-label={`Shoots in ${monthLabel(month)}`} className="overflow-x-auto" data-testid="month-grid">
            <div className="grid min-w-[44rem] grid-cols-7 gap-px rounded-lg border bg-border text-xs">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} role="columnheader" className="bg-muted p-1 text-center font-semibold">{d}</div>)}
              {grid.flat().map((cell) => {
                const list = byDay.get(cell.date) ?? [];
                return (
                  <div key={cell.date} role="gridcell" data-testid={`day-${cell.date}`} className={`min-h-24 bg-background p-1 ${cell.inMonth ? "" : "opacity-40"} ${pickedDay === cell.date ? "ring-2 ring-ring" : ""}`}>
                    <div className="flex items-center justify-between">
                      <button type="button" aria-label={`Open ${formatDay(cell.date)}`} className="font-medium underline-offset-2 hover:underline" onClick={() => setPickedDay(cell.date)}>{Number(cell.date.slice(8))}</button>
                      {list.length > 0 && <button type="button" aria-label={`Day view of ${formatDay(cell.date)}`} className="rounded px-1 text-muted-foreground hover:bg-muted" onClick={() => goDay(cell.date)}>Day</button>}
                      {cell.inMonth && <button type="button" aria-label={`New shoot on ${formatDay(cell.date)}`} className="rounded px-1 text-muted-foreground hover:bg-muted" onClick={() => { setPickedDay(cell.date); startAdd(cell.date); }}>+</button>}
                    </div>
                    {list.map((s) => (
                      <button key={s.id} type="button" data-testid={`chip-${s.id}`} className="mt-1 block w-full truncate rounded bg-secondary px-1 py-0.5 text-left" onClick={() => setPickedDay(cell.date)}>{names.get(s.client_slug) ?? s.client_slug}</button>
                    ))}
                  </div>
                );
              })}
            </div>
            {days.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{`No shoots in ${monthLabel(month)}.`}</p>}
          </div>
        )}
        {view === "day" && day && <DayGrid day={day} shoots={byDay.get(day) ?? []} clientName={clientName} />}
        {shownDays.map(([date, shoots]) => (
          <section key={date} aria-label={formatDay(date)} className="space-y-2">
            <h2 className="text-sm font-semibold">{formatDay(date)}</h2>
            {shoots.map((s) => {
              const castings = castingsOf(s);
              const confirmed = castings.filter((c) => c.shoot_id === s.id);
              const available = castings.filter((c) => c.shoot_id !== s.id && !["declined", "passed"].includes(c.stage));
              const talentName = new Map(confirmed.map((c) => [c.id, c.actors?.name ?? "Actor"]));
              const bookedElsewhere = busyOnDate(monthBookings, s.shoot_date, s.id);
              const sheet = callSheetState(s);
              const location = s.location ?? (s.location_id ? locationNames.get(s.location_id) : undefined);
              return (
                <article key={s.id} className="rounded-lg border p-3 text-sm" data-testid={`shoot-${s.id}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`${prefix}/clients/${encodeURIComponent(s.client_slug)}`} className="font-semibold underline">{names.get(s.client_slug) ?? s.client_slug}</Link>
                    <span className="text-muted-foreground">{location ?? "No location yet"}</span>
                    <span className="text-xs">{sheet === "live" ? "Call sheet made" : sheet === "revoked" ? "Call sheet revoked" : "No call sheet"}</span>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => setEditingShoot(s.id)}>Edit shoot</Button>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void removeShoot(s)}>Delete shoot</Button>
                  </div>
                  {s.notes && <p className="text-xs text-muted-foreground">{s.notes}</p>}
                  <CalendarSyncNotes shoot={s} />
                  <div className="mt-1 text-xs" data-testid={`shoot-assets-${s.id}`}>
                    <span className="font-semibold">Assets: </span>
                    {sortAssets(s.shoot_assets).length === 0 ? <span className="text-muted-foreground">none linked.</span> : sortAssets(s.shoot_assets).map((a) => (
                      <span key={a.clickup_task_id} className="mr-3" data-testid={`shoot-asset-${a.clickup_task_id}`}>
                        <button type="button" className="underline" onClick={() => setOpenAsset(a.clickup_task_id)}>{assetLabel(a)}</button>
                        <AssetStatusChip status={assetStatuses?.get(a.clickup_task_id)} clickupTaskId={a.clickup_task_id} />
                        <span className="ml-1 text-muted-foreground">({names.get(a.client_slug) ?? a.client_slug})</span>
                      </span>
                    ))}
                  </div>
                  {(s.shoot_assets ?? []).some((asset) => asset.client_slug === s.client_slug) && (
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => recordFootage(s)}>Footage uploaded</Button>
                  )}
                  {(footageLogs?.get(s.id) ?? []).length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-xs" data-testid={`footage-log-${s.id}`} aria-label="Footage uploaded log">
                      {(footageLogs?.get(s.id) ?? []).map((row) => {
                        const sync = footageSyncText(row);
                        return (
                          <li key={row.clickupTaskId}>
                            <span className="font-medium">{row.assetName ?? row.clickupTaskId}</span>
                            {`: ${row.fromStatus} to ${row.toStatus}, ${new Date(row.recordedAt).toLocaleString()}, from the Footage uploaded button. `}
                            <span className={sync.failed ? "font-semibold text-destructive" : "text-muted-foreground"}>{sync.text}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {editingShoot === s.id && (
                    <ShootEditor initial={shootToForm(s)} title="Edit shoot" busy={busy} brands={brands} linkedLocation={location} fixedClient shootId={s.id} confirmed={confirmed} clientName={clientName} onSave={(f) => saveShoot(f, s.id)} onCancel={() => setEditingShoot(null)} />
                  )}

                  <div className="mt-2 text-xs">
                    <span className="font-semibold">Talent: </span>
                    {confirmed.length === 0 ? <span className="text-muted-foreground">none confirmed. </span> : confirmed.map((c) => (
                      <span key={c.id} className="mr-3">
                        <Link to={`${prefix}/actors/${c.actor_id}`} className="underline">{c.actors?.name ?? "Actor"}</Link>
                        <Button type="button" variant="link" size="sm" aria-label={`Remove ${c.actors?.name ?? "actor"} from the shoot`} className="ml-1 h-auto p-0 text-xs" disabled={busy} onClick={() => void run(async () => { await unconfirmTalent(c.id); return `${c.actors?.name ?? "Actor"} removed from the shoot.`; })}>remove</Button>
                      </span>
                    ))}
                    {confirmed.flatMap((c) => { const other = bookedElsewhere.get(c.actor_id); return other ? [<p key={`dbl-${c.id}`} role="note" className="text-amber-800">Double-booking: {bookingWarning(c.actors?.name ?? "Actor", other, clientName)}</p>] : []; })}
                    {available.length > 0 && (
                      <SelectField label={`Confirm talent for ${s.id}`} hideLabel className="inline-block w-56 align-middle" value="" disabled={busy} onChange={(e) => { const id = e.target.value; const c = available.find((x) => x.id === id); if (c) void run(async () => { await confirmTalent(c.id, s.id); return `${c.actors?.name ?? "Actor"} confirmed for the shoot.`; }); }} placeholder="Confirm a cast actor..." options={available.map((c) => { const other = bookedElsewhere.get(c.actor_id); return { value: c.id, label: `${c.actors?.name ?? "Actor"} (${c.stage.replace(/_/g, " ")})${other ? `, booked with ${clientName(other.client_slug)} that day` : ""}` }; })} />
                    )}
                    <CastFromRoster shoot={s} booked={bookedElsewhere} confirmedActorIds={new Set(confirmed.map((c) => c.actor_id))} disabled={busy} clientName={clientName} onCast={(a) => void run(async () => { await castActorOntoShoot(a.id, s.id); return `${a.name} cast onto the ${clientName(s.client_slug)} shoot on ${formatDay(s.shoot_date)}.`; })} />
                  </div>

                  <div className="mt-2">
                    <div className="text-xs font-semibold">Schedule</div>
                    {s.shoot_schedule_blocks.length === 0 ? <p className="text-xs text-muted-foreground">No blocks yet.</p> : (
                      <ul className="text-xs">
                        {sortBlocks(s.shoot_schedule_blocks).map((b) => (
                          <li key={b.id} className="border-t py-1" data-testid={`block-${b.id}`}>
                            <span className="font-medium">{formatTime(b.start_time)} to {formatTime(b.end_time)} · {b.label}</span>
                            {b.location && <span> · {b.location}</span>}
                            {b.shoot_schedule_block_talent.length > 0 && <span> · Talent: {b.shoot_schedule_block_talent.map((t) => talentName.get(t.actor_assignment_id) ?? "removed actor").join(", ")}</span>}
                            {b.shoot_schedule_block_crew.length > 0 && <span> · Crew: {b.shoot_schedule_block_crew.map((c) => crewName.get(c.crew_member_id) ?? "archived crew").join(", ")}</span>}
                            {b.notes && <div className="text-muted-foreground">{b.notes}</div>}
                            <Button type="button" variant="link" size="sm" className="mr-2 h-auto p-0 text-xs" onClick={() => setEditingBlock({ shootId: s.id, block: b })}>Edit</Button>
                            <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void removeBlock(b, s.id)}>Delete</Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {editingBlock?.shootId === s.id ? (
                      <BlockEditor key={editingBlock.block?.id ?? "new"} initial={editingBlock.block ? blockToForm(editingBlock.block) : EMPTY_BLOCK_FORM} busy={busy} talent={confirmed} crew={data.crew} onSave={saveBlock} onCancel={() => setEditingBlock(null)} />
                    ) : (
                      <Button type="button" variant="link" size="sm" className="mt-1 h-auto p-0 text-xs" onClick={() => setEditingBlock({ shootId: s.id, block: null })}>Add block</Button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        ))}
        </>
      )}
      {dialog}
      <OpenAssetPanel clickupTaskId={openAsset} onClose={closeAsset} />
    </PageShell>
  );
}
