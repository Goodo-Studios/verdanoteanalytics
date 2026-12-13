// Creators > Calendar (US-030): the creator calendar the old dashboard had for Ellie. A month grid
// of every dated item in the tracking table (contract start, product ETA, footage due), plus what
// the old calendar showed from recorded deliveries (delivered, and footage due 5 days after).
// Each kind has its own color and its own word. The top client picker narrows it to one client.
// Clicking a day lists that day's items; each opens its tracking row (or the creator, for a
// delivery). Read only: changes are made on Creators > Tracking.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLatestRequest } from "@/hooks/useLatestRequest";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState, LoadingState, PageHeader, PageShell } from "@/components/page-kit";
import { useSelectedClientSlug } from "@/contexts/ClientSelectionContext";
import { useRolePrefix } from "@/hooks/useRolePath";
import { loadBrandsAndTeam, type BrandOption } from "./api";
import { loadCreatorCalendar, type CreatorCalendarData } from "./creatorCalendarApi";
import {
  CALENDAR_KINDS,
  KIND_HINTS,
  KIND_LABELS,
  KIND_TONES,
  calendarEntries,
  describeEntry,
  entriesByDay,
  entryLabel,
  entryPath,
  entryTone,
  gridRange,
  monthCounts,
  type CalendarEntry,
} from "./creatorCalendarModel";
import { isoDay, parseMonth } from "./creatorTrackingModel";
import { formatDay } from "./model";
import { monthGrid, monthLabel, shiftMonth } from "./productionModel";

/** Chips shown in a day cell before "+N more"; the day dialog lists every one. */
const MAX_CHIPS = 3;

function Chip({ entry, to, clientName }: { entry: CalendarEntry; to: string; clientName: (slug: string) => string }) {
  const text = describeEntry(entry, clientName);
  return (
    <Link to={to} title={text} aria-label={text} data-testid={`cal-entry-${entry.id}`} className={`mt-1 block rounded px-1 py-0.5 hover:opacity-80 ${entryTone(entry)}`}>
      <span className="block truncate font-medium">{entryLabel(entry)}: {entry.creatorName}</span>
      <span className="block truncate opacity-80">{clientName(entry.clientSlug)}{entry.assetName ? ` · ${entry.assetName}` : ""}</span>
    </Link>
  );
}

export default function CreatorCalendarPage() {
  const clientSlug = useSelectedClientSlug();
  const prefix = useRolePrefix();
  const [params, setParams] = useSearchParams();
  const [today] = useState(() => isoDay(new Date()));
  const month = parseMonth(params.get("month"), new Date());
  const [data, setData] = useState<CreatorCalendarData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [openDay, setOpenDay] = useState<string | null>(null);

  const setMonth = (m: string) => {
    const next = new URLSearchParams(params);
    next.set("month", m);
    setParams(next, { replace: true });
  };

  // Only the newest load may set the calendar: a slow answer for the month or client left behind
  // must not replace the one now shown.
  const latest = useLatestRequest();
  const load = useCallback(async () => {
    const isCurrent = latest.begin();
    const { from, to } = gridRange(month);
    try {
      const next = await loadCreatorCalendar(from, to, clientSlug);
      if (!isCurrent()) return;
      setData(next);
      setLoadError(null);
    } catch (e) {
      if (isCurrent()) setLoadError(e instanceof Error ? e.message : "Could not load the creator calendar.");
    }
  }, [month, clientSlug, latest]);
  useEffect(() => { setData(null); void load(); }, [load]);
  useEffect(() => { loadBrandsAndTeam().then((b) => setBrands(b.brands), () => setBrands([])); }, []);

  const names = useMemo(() => new Map(brands.map((b) => [b.slug, b.name])), [brands]);
  const clientName = useCallback((slug: string) => names.get(slug) ?? slug, [names]);
  const entries = useMemo(() => (data ? calendarEntries(data.tracking, data.assignments, today, data.trackedPairs) : []), [data, today]);
  const byDay = useMemo(() => entriesByDay(entries), [entries]);
  const counts = useMemo(() => monthCounts(entries, month), [entries, month]);
  const grid = useMemo(() => monthGrid(month), [month]);
  const dayEntries = openDay ? byDay.get(openDay) ?? [] : [];
  const inMonth = entries.some((e) => e.date.startsWith(month));

  return (
    <PageShell wide data-testid="creator-calendar-page">
      <PageHeader title="Creator calendar" description="Contract starts, product ETAs, deliveries and footage due for every creator, by day. Click a day to see everything on it." />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button type="button" size="sm" variant="outline" onClick={() => setMonth(shiftMonth(month, -1))}>Previous month</Button>
        <span className="font-semibold" data-testid="calendar-month">{monthLabel(month)}</span>
        <Button type="button" size="sm" variant="outline" onClick={() => setMonth(shiftMonth(month, 1))}>Next month</Button>
        {month !== today.slice(0, 7) && <Button type="button" size="sm" variant="ghost" onClick={() => setMonth(today.slice(0, 7))}>This month</Button>}
        <ul className="ml-auto flex flex-wrap items-center gap-2" aria-label="What the colors mean">
          {CALENDAR_KINDS.map((k) => (
            <li key={k} title={KIND_HINTS[k]} data-testid={`legend-${k}`} className={`rounded px-2 py-0.5 text-xs font-medium ${KIND_TONES[k]}`}>
              {KIND_LABELS[k]} <span className="tabular-nums opacity-70">{counts[k]}</span>
            </li>
          ))}
          <li className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-900">Late</li>
        </ul>
      </div>
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState label="Loading the creator calendar" />
      ) : (
        <>
          <div role="grid" aria-label={`Creator calendar for ${monthLabel(month)}`} className="overflow-x-auto">
            <div className="grid min-w-[52rem] grid-cols-7 gap-px rounded-lg border bg-border text-xs">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} role="columnheader" className="bg-muted p-1 text-center font-semibold">{d}</div>)}
              {grid.flat().map((cell) => {
                const items = byDay.get(cell.date) ?? [];
                return (
                  <div key={cell.date} role="gridcell" data-testid={`cal-day-${cell.date}`} className={`min-h-28 bg-background p-1 ${cell.inMonth ? "" : "opacity-50"}`}>
                    <button type="button" className={`rounded px-1 font-medium hover:bg-muted ${cell.date === today ? "bg-primary text-primary-foreground" : ""}`}
                      aria-label={`${formatDay(cell.date)}: ${items.length ? `${items.length} ${items.length === 1 ? "item" : "items"}` : "nothing"}${cell.date === today ? ", today" : ""}`}
                      onClick={() => setOpenDay(cell.date)}>
                      {Number(cell.date.slice(8))}{cell.date === today ? " Today" : ""}
                    </button>
                    {items.slice(0, MAX_CHIPS).map((e) => <Chip key={e.id} entry={e} to={entryPath(e, prefix)} clientName={clientName} />)}
                    {items.length > MAX_CHIPS && (
                      <button type="button" className="mt-1 text-left underline" onClick={() => setOpenDay(cell.date)}>+{items.length - MAX_CHIPS} more</button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {!inMonth && <p className="text-sm text-muted-foreground">{`Nothing dated in ${monthLabel(month)}${clientSlug ? ` for ${clientName(clientSlug)}` : ""}. Dates come from Contract Start, ETA and Footage Due on Creators > Tracking, and from deliveries recorded on Shipments.`}</p>}
        </>
      )}
      <Dialog open={openDay !== null} onOpenChange={(o) => { if (!o) setOpenDay(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{openDay ? formatDay(openDay) : ""}</DialogTitle>
            <DialogDescription>{dayEntries.length ? `${dayEntries.length} ${dayEntries.length === 1 ? "item" : "items"}${clientSlug ? ` for ${clientName(clientSlug)}` : ""}.` : "Nothing on this day."}</DialogDescription>
          </DialogHeader>
          {dayEntries.length > 0 && (
            <ul className="space-y-2 text-sm" data-testid="day-list">
              {dayEntries.map((e) => (
                <li key={e.id} className={`rounded px-2 py-1 ${entryTone(e)}`}>
                  <div className="font-medium">{entryLabel(e)}: {e.creatorName}</div>
                  <div className="text-xs opacity-80">{clientName(e.clientSlug)}{e.assetName ? ` · ${e.assetName}` : ""}</div>
                  <Link to={entryPath(e, prefix)} className="text-xs underline" onClick={() => setOpenDay(null)}>
                    {e.source === "tracking" ? "Open tracking row" : "Open creator"}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
