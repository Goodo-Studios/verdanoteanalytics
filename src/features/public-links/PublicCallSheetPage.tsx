// The page crew and talent open from a call sheet link (no login). The live production document
// (US-009 to US-014, call-features.md CS1 to CS3): one link per shoot that stays current, so late
// details (Wi-Fi, door code, a timing change) show without re-sending anything.
//
// Traditional layout (Chloe, #03-production-planning, 2026-12-09): a header box with the date and
// the day's times, the location at the top, the schedule as a table, then the shot list with a
// "got it" tick per shot, scripts with a font size control, a section per talent person, the
// Director, Production/props and Camera/gear sections, crew and the notes and changes log.
//
// - The page reads the link again every 20 seconds and shows "Updated 10:42" (US-011).
// - Ticking "got it" writes through the public-link function; the last change wins (US-009).
// - The script font size (16 to 40 px) and each section's open state are kept per link in this
//   browser (US-010, US-014).
// - Location boxes are typed on the sheet, never pulled from Locations (policy
//   goodo-studios-call-sheet-location-typed-not-pulled).
// - Talent sections show name, email and phone (decision 1, 2026-12-11). Rate notes and internal
//   notes never reach this page: the database function does not read them.
// - The invoice link comes from one setting, invoiceFormLink() (US-043's Verdanote invoice form),
//   in each talent section and in the Invoices box that ends every sheet.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { PublicLinkFailure } from "./PublicLinkFailure";
import { PublicShell } from "./PublicShell";
import { usePublicLink } from "./usePublicLink";
import { useShotChecks } from "./useShotChecks";
import { ShotCheck } from "./ShotCheck";
import { callPublicLink, publicLinkUrl } from "./publicLinkApi";
import { shotTechnicalSummary, type ShotTechnicalFields } from "@/lib/shotTechnicalFields";
import { invoiceFormLink } from "@/features/dashboard/invoicesModel";
import {
  FONT_MAX,
  FONT_MIN,
  FONT_STEP,
  clock,
  mapsUrl,
  readFontSize,
  readOpenState,
  runningOrder,
  updatedLabel,
  writeFontSize,
  writeOpenState,
  type SheetBlock,
} from "./callSheetLive";

/** How often an open sheet reads the link again (US-011: within 30 seconds). */
export const POLL_MS = 20_000;

interface Talent {
  name: string;
  phone: string | null;
  email: string | null;
  person_number: number | null;
  call_time: string | null;
  wardrobe: string | null;
  talent_notes: string | null;
  asset_ids: string[];
}
interface Asset { id: string; name: string; brief_token: string | null }
interface Shot extends ShotTechnicalFields { id: string; asset_id: string | null; description: string; est_minutes: number | null; got_it: boolean; got_it_at: string | null }
interface Note { id: string; kind: "note" | "change"; body: string; created_at: string | null }
interface PropItem { id: string; item: string; quantity: number; asset_id: string | null; sourcing: "shipped_to_studio" | "buy_in_person" | null; have_it: boolean }

export interface Sheet {
  call_time: string | null;
  wrap_time_estimate: string | null;
  general_notes: string | null;
  shoot_date: string | null;
  shoot_location: string | null;
  client_name: string;
  updated_at?: string | null;
  talent: Talent[];
  location: { name: string | null; address: string | null; entry_instructions: string | null; parking_instructions: string | null; wifi: string | null; contact: string | null; nearest_hospital: string | null } | null;
  schedule: SheetBlock[];
  crew: { id: string; name: string; role: string | null; phone: string | null; email: string | null }[];
  assets?: Asset[];
  shots?: Shot[];
  scripts?: { asset_id: string; body: string }[];
  notes?: Note[];
  roles?: { director: string | null; production: string | null; camera: string | null };
  /** US-015: the prop checklist, read only here. */
  props?: { generated: boolean; items: PropItem[] };
  /** US-059: the run of show, shown only once a person publishes it. */
  run_of_show?: { published: boolean; items: { block: "talent" | "optional"; text: string; minutes: number | null; location: string | null; kind: "talking" | "broll" }[] };
  /** US-016: Ricky's gear checklist, read only here. */
  gear?: { generated: boolean; reviewed: boolean; reviewed_by: string | null; items: GearItem[] };
}

interface GearItem { id: string; item: string; quantity: number; category: string | null; packed: boolean }

function GearChecklist({ gear }: { gear: Sheet["gear"] }) {
  if (!gear?.generated) return <p className="mt-2 text-sm"><span className="font-medium">Gear checklist:</span> <span className="text-muted-foreground">Not generated yet</span></p>;
  const packed = gear.items.filter((g) => g.packed).length;
  return (
    <div className="mt-3" data-testid="gear-checklist">
      <p className="text-sm font-medium">Gear checklist</p>
      <p className="my-1 text-xs text-muted-foreground" data-testid="gear-status">
        {packed} of {gear.items.length} packed{gear.reviewed ? ` · Reviewed by ${gear.reviewed_by || "the camera team"}` : " · Not reviewed yet"}
      </p>
      <ul className="divide-y text-sm">
        {gear.items.map((g) => (
          <li key={g.id} className="flex flex-wrap items-baseline gap-2 py-1">
            <span aria-label={g.packed ? "Packed" : "Not packed"}>{g.packed ? "☑" : "☐"}</span>
            <span className="font-medium">{g.quantity > 1 ? `${g.quantity} x ` : ""}{g.item}</span>
            {g.category && <span className="text-xs text-muted-foreground">{g.category}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

const SOURCING_LABEL = { shipped_to_studio: "Shipped to studio", buy_in_person: "Buy in person" } as const;

function PropChecklist({ props, assetName }: { props: Sheet["props"]; assetName: (id: string | null) => string }) {
  if (!props?.generated) return <p className="mt-2 text-sm"><span className="font-medium">Prop checklist:</span> <span className="text-muted-foreground">Not generated yet</span></p>;
  const missing = props.items.filter((p) => !p.have_it);
  return (
    <div className="mt-3" data-testid="prop-checklist">
      <p className="text-sm font-medium">Prop checklist</p>
      <p data-testid="props-status" className={`my-2 rounded px-2 py-1 text-sm ${missing.length ? "bg-amber-100 text-amber-900" : "bg-green-100 text-green-900"}`}>
        {missing.length ? `Do we have everything? Not yet. Missing: ${missing.map((p) => p.item).join(", ")}` : "Do we have everything? Yes, every prop is checked."}
      </p>
      <ul className="divide-y text-sm">
        {props.items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-baseline gap-2 py-1">
            <span aria-label={p.have_it ? "Have it" : "Not yet"}>{p.have_it ? "☑" : "☐"}</span>
            <span className="font-medium">{p.quantity > 1 ? `${p.quantity} x ` : ""}{p.item}</span>
            <span className="text-xs text-muted-foreground">{assetName(p.asset_id)}{p.sourcing ? ` · ${SOURCING_LABEL[p.sourcing]}` : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The location rows in the order the sheet prints them. The staff form uses the same labels. */
const LOCATION_ROWS = [
  ["name", "Location"],
  ["address", "Address"],
  ["entry_instructions", "Entry / access"],
  ["parking_instructions", "Parking"],
  ["wifi", "Wi-Fi"],
  ["contact", "On-site contact"],
  ["nearest_hospital", "Nearest hospital"],
] as const;

/** A person's call: their own call time, else the start of the earliest block that names them, else the day's call. */
function personCall(blocks: SheetBlock[], inBlock: (b: SheetBlock) => boolean, dayCall: string | null): string | null {
  const starts = blocks.filter(inBlock).map((b) => b.start_time).sort();
  return starts[0] ?? dayCall;
}

const day = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "");

const Coming = ({ what = "Details coming" }: { what?: string }) => <p className="text-sm text-muted-foreground">{what}</p>;

/** A collapsible section. Its open state is kept per link (US-014); the jump menu opens it. */
function Section({ id, label, open, onToggle, children }: { id: string; label: string; open: boolean; onToggle: (id: string, open: boolean) => void; children: ReactNode }) {
  return (
    <section id={id} className="mt-4 scroll-mt-4 rounded-xl border bg-card" aria-label={label}>
      <details open={open}>
        <summary className="cursor-pointer list-none p-4 pb-2" onClick={(e) => { e.preventDefault(); onToggle(id, !open); }}>
          <h2 className="border-b-2 border-foreground/70 pb-1 text-sm font-semibold uppercase tracking-wide">{label}</h2>
        </summary>
        <div className="px-4 pb-4">{children}</div>
      </details>
    </section>
  );
}

function Contact({ phone, email }: { phone: string | null; email: string | null }) {
  return (
    <>
      <td className="py-2 pr-3 align-top">{phone ? <a className="whitespace-nowrap underline" href={`tel:${phone}`}>{phone}</a> : "-"}</td>
      <td className="py-2 align-top">{email ? <a className="break-all underline" href={`mailto:${email}`}>{email}</a> : "-"}</td>
    </>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[540px] text-left text-sm">
        <thead>
          <tr className="border-b text-xs uppercase tracking-wide text-muted-foreground">
            {head.map((h) => <th key={h} scope="col" className="pb-2 pr-3 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  );
}

function ScriptView({ token, scripts, assetName }: { token: string; scripts: { asset_id: string; body: string }[]; assetName: (id: string) => string }) {
  const [size, setSize] = useState(() => readFontSize(token));
  const [pick, setPick] = useState(scripts[0]?.asset_id ?? "");
  useEffect(() => writeFontSize(token, size), [token, size]);
  const current = scripts.find((s) => s.asset_id === pick) ?? scripts[0];
  if (!current) return <Coming />;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {scripts.length > 1 && scripts.map((s) => (
          <button key={s.asset_id} type="button" aria-pressed={s.asset_id === current.asset_id} className={`rounded border px-2 py-1 text-sm ${s.asset_id === current.asset_id ? "bg-foreground text-background" : ""}`} onClick={() => setPick(s.asset_id)}>
            {assetName(s.asset_id)}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1">
          <button type="button" className="rounded border px-3 py-1 text-sm font-semibold" aria-label="Smaller script text" disabled={size <= FONT_MIN} onClick={() => setSize((v) => Math.max(FONT_MIN, v - FONT_STEP))}>A-</button>
          <span className="w-12 text-center text-xs tabular-nums text-muted-foreground" data-testid="script-size">{size}px</span>
          <button type="button" className="rounded border px-3 py-1 text-sm font-semibold" aria-label="Larger script text" disabled={size >= FONT_MAX} onClick={() => setSize((v) => Math.min(FONT_MAX, v + FONT_STEP))}>A+</button>
        </span>
      </div>
      {scripts.length === 1 && <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{assetName(current.asset_id)}</p>}
      <div data-testid="script-text" className="whitespace-pre-wrap break-words leading-snug [overflow-wrap:anywhere]" style={{ fontSize: `${size}px` }}>{current.body}</div>
    </div>
  );
}

export default function PublicCallSheetPage() {
  const { token = "" } = useParams<{ token: string }>();
  const { data, failure, reload, refresh, setData } = usePublicLink<Sheet>("call-sheet", token, { pollMs: POLL_MS });
  const [open, setOpen] = useState<Record<string, boolean>>(() => readOpenState(token));
  const [tickError, setTickError] = useState<string | null>(null);
  const shotChecks = useShotChecks(token);
  const toggle = (id: string, now: boolean) => setOpen((o) => { const next = { ...o, [id]: now }; writeOpenState(token, next); return next; });
  const isOpen = (id: string) => open[id] ?? true;

  const shots = useMemo(() => data?.shots ?? [], [data]);
  const order = useMemo(() => (data ? runningOrder(shots, data.schedule, data.call_time) : []), [data, shots]);

  if (failure && !data) return <PublicLinkFailure failure={failure} onRetry={() => void reload()} />;
  if (!data) return <PublicShell title="Loading"><p role="status" className="text-muted-foreground">Loading your page</p></PublicShell>;

  const cameraShots = order.flatMap(({ shot, index }) => {
    const summary = shotTechnicalSummary(shot);
    return summary ? [{ shot, index, summary }] : [];
  });
  const loc = data.location;
  const rows = LOCATION_ROWS.filter(([key]) => loc?.[key]?.trim());
  const blocks = data.schedule;
  const crewOnBlocks = new Set(blocks.flatMap((b) => b.crew.map((c) => c.id)));
  const generalCrew = blocks.length ? data.crew.filter((c) => !crewOnBlocks.has(c.id)) : [];
  const assets = data.assets ?? [];
  const assetName = (id: string | null) => assets.find((a) => a.id === id)?.name ?? (id ? "Asset" : "General");
  const scripts = data.scripts ?? [];
  const notes = data.notes ?? [];
  const roles = data.roles ?? { director: null, production: null, camera: null };
  const updated = updatedLabel(data.updated_at);
  const talentId = (i: number) => `talent-${i + 1}`;
  const personLabel = (t: Talent, i: number) => (t.person_number ? `Person ${t.person_number}: ${t.name}` : t.name || `Talent ${i + 1}`);

  const jumps: [string, string][] = [
    ["location", "Location"], ["schedule", "Schedule"], ["shots", "Shot list"], ["script", "Script"],
    ...data.talent.map((t, i): [string, string] => [talentId(i), personLabel(t, i)]),
    ["director", "Director"], ["production", "Production/props"], ["camera", "Camera/gear"], ["crew", "Crew"], ["notes", "Notes and changes"],
  ];
  const jump = (id: string) => {
    if (!isOpen(id)) toggle(id, true);
    window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  };

  const tick = async (shot: Shot, gotIt: boolean) => {
    setTickError(null);
    // Show it at once; the next read settles it.
    setData((d) => (d ? { ...d, shots: (d.shots ?? []).map((s) => (s.id === shot.id ? { ...s, got_it: gotIt } : s)) } : d));
    const r = await callPublicLink<{ ok: true }>({ type: "call-sheet", action: "tick", token, shot_id: shot.id, got_it: gotIt });
    if (!r.ok) {
      setData((d) => (d ? { ...d, shots: (d.shots ?? []).map((s) => (s.id === shot.id ? { ...s, got_it: !gotIt } : s)) } : d));
      setTickError(r.reason === "rate_limited" ? "Too many ticks at once. Wait a minute and try again." : "That tick did not save. Try again.");
      return;
    }
    void refresh();
  };

  return (
    <PublicShell title={data.client_name ? `Call sheet for ${data.client_name}` : "Call sheet"}>
      <section className="overflow-hidden rounded-xl border-2 border-foreground/70 bg-card sm:grid sm:grid-cols-[1fr_auto]" aria-label="The day">
        <div className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{data.client_name} · Call sheet · Goodo Studios</p>
          <p className="text-xl font-semibold">{day(data.shoot_date) || "Shoot date TBD"}</p>
          {updated && <p className="mt-1 text-xs text-muted-foreground" data-testid="updated-marker">Updated {updated}</p>}
        </div>
        <dl className="grid grid-cols-2 gap-x-6 border-t-2 border-foreground/70 bg-muted/30 p-4 sm:grid-cols-1 sm:border-l-2 sm:border-t-0">
          <div><dt className="text-xs uppercase tracking-wide text-muted-foreground">General call</dt><dd className="text-lg font-semibold tabular-nums">{clock(data.call_time) || "TBD"}</dd></div>
          <div><dt className="text-xs uppercase tracking-wide text-muted-foreground">Expected wrap</dt><dd className="text-lg font-semibold">{data.wrap_time_estimate || "TBD"}</dd></div>
        </dl>
      </section>

      <nav aria-label="Jump to" className="mt-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="font-medium">Jump to</span>
          <select className="min-w-0 flex-1 rounded border bg-background px-2 py-1" value="" onChange={(e) => { if (e.target.value) jump(e.target.value); }}>
            <option value="">Pick a section</option>
            {jumps.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </nav>

      <Section id="location" label="Location" open={isOpen("location")} onToggle={toggle}>
        {rows.length === 0 ? <Coming what="Location details coming" /> : (
          <dl className="divide-y">
            {rows.map(([key, label]) => (
              <div key={key} className="grid gap-1 py-2 first:pt-0 sm:grid-cols-[10rem_1fr] sm:gap-3">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
                <dd className="whitespace-pre-wrap break-words text-sm">
                  {loc?.[key]}
                  {key === "address" && loc?.address && <> <a className="ml-1 whitespace-nowrap underline" href={mapsUrl(loc.address)} target="_blank" rel="noopener noreferrer">Open in Maps</a></>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Section>

      <Section id="schedule" label="Schedule" open={isOpen("schedule")} onToggle={toggle}>
        {blocks.length === 0 ? <Coming /> : (
          <Table head={["Time", "Block", "Who"]}>
            {blocks.map((b) => (
              <tr key={b.id}>
                <td className="whitespace-nowrap py-2 pr-3 align-top font-medium tabular-nums">{clock(b.start_time)} to {clock(b.end_time)}</td>
                <td className="py-2 pr-3 align-top">
                  <p className="font-medium">{b.label}</p>
                  {b.location && <p className="text-muted-foreground">{b.location}</p>}
                  {b.notes && <p className="whitespace-pre-wrap text-muted-foreground">{b.notes}</p>}
                  {order.filter((o) => o.blockId === b.id).length > 0 && (
                    <p className="text-xs text-muted-foreground">Shots: {order.filter((o) => o.blockId === b.id).map((o) => `${o.index}. ${o.shot.description}`).join(" · ")}</p>
                  )}
                </td>
                <td className="py-2 align-top text-muted-foreground">
                  {b.talent.length > 0 && <p>Talent: {b.talent.map((t) => t.name).join(", ")}</p>}
                  {b.crew.length > 0 && <p>Crew: {b.crew.map((c) => c.name).join(", ")}</p>}
                </td>
              </tr>
            ))}
            {generalCrew.length > 0 && (
              <tr>
                <td className="py-2 pr-3 align-top font-medium tabular-nums">{clock(data.call_time) || "TBD"}</td>
                <td className="py-2 pr-3 align-top font-medium">General call</td>
                <td className="py-2 align-top text-muted-foreground">Crew: {generalCrew.map((c) => c.name).join(", ")}</td>
              </tr>
            )}
          </Table>
        )}
      </Section>

      {data.run_of_show?.published && data.run_of_show.items.length > 0 && (
        <Section id="run-of-show" label="Run of show" open={isOpen("run-of-show")} onToggle={toggle}>
          {(["talent", "optional"] as const).map((b) => {
            const list = data.run_of_show!.items.filter((i) => i.block === b);
            if (list.length === 0) return null;
            return (
              <div key={b} className="mb-3" data-testid={`run-of-show-${b}`}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{b === "talent" ? "With talent" : "No talent (optional, if time allows)"}</h3>
                <ol className="mt-1 list-decimal space-y-1 pl-5">
                  {list.map((i, n) => (
                    <li key={n}>{i.text}{i.minutes ? <span className="text-muted-foreground"> · {i.minutes} min</span> : null}{i.location ? <span className="text-muted-foreground"> · {i.location}</span> : null}</li>
                  ))}
                </ol>
              </div>
            );
          })}
        </Section>
      )}

      <Section id="shots" label="Shot list" open={isOpen("shots")} onToggle={toggle}>
        {tickError && <p role="alert" className="mb-2 text-sm text-destructive">{tickError}</p>}
        {order.length === 0 ? <Coming /> : (
          <>
            <p className="mb-2 text-xs text-muted-foreground">{shots.filter((s) => s.got_it).length} of {shots.length} got. Tick a shot once it is in the can.</p>
            <ol className="divide-y">
              {order.map(({ shot, index, start }) => (
                <li key={shot.id} className="flex items-start gap-3 py-2" data-testid={`shot-${shot.id}`}>
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5 shrink-0"
                    checked={shot.got_it}
                    aria-label={`Got it: ${shot.description}`}
                    onChange={(e) => void tick(shot, e.target.checked)}
                  />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className={shot.got_it ? "text-muted-foreground line-through" : "font-medium"}>{index}. {shot.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {assetName(shot.asset_id)}
                      {start && ` · ${clock(start)}`}
                      {shot.est_minutes != null && ` · about ${shot.est_minutes} min`}
                    </p>
                    <ShotCheck shotId={shot.id} checks={shotChecks.checks} ask={shotChecks.ask} />
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
      </Section>

      <Section id="script" label="Script" open={isOpen("script")} onToggle={toggle}>
        <ScriptView token={token} scripts={scripts} assetName={(id) => assetName(id)} />
      </Section>

      {data.talent.length === 0 ? (
        <Section id="talent" label="Talent" open={isOpen("talent")} onToggle={toggle}><Coming /></Section>
      ) : data.talent.map((t, i) => {
        const id = talentId(i);
        const theirs = assets.filter((a) => t.asset_ids.includes(a.id));
        const call = t.call_time ?? personCall(blocks, (b) => b.talent.some((x) => x.name === t.name), data.call_time);
        return (
          <Section key={id} id={id} label={personLabel(t, i)} open={isOpen(id)} onToggle={toggle}>
            {t.person_number && <p className="mb-2 text-base font-semibold">You're person {t.person_number}</p>}
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Name</dt><dd>{t.name}</dd>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Call time</dt><dd className="tabular-nums">{clock(call) || "TBD"}</dd>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Phone</dt><dd>{t.phone ? <a className="underline" href={`tel:${t.phone}`}>{t.phone}</a> : "-"}</dd>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Email</dt><dd className="break-all">{t.email ? <a className="underline" href={`mailto:${t.email}`}>{t.email}</a> : "-"}</dd>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Wardrobe</dt><dd className="whitespace-pre-wrap">{t.wardrobe || "Details coming"}</dd>
              {t.talent_notes && (<><dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Notes</dt><dd className="whitespace-pre-wrap">{t.talent_notes}</dd></>)}
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Your brief</dt>
              <dd>
                {theirs.length === 0 ? "Details coming" : (
                  <ul>
                    {theirs.map((a) => (
                      <li key={a.id}>{a.brief_token ? <a className="underline" href={publicLinkUrl("brief", a.brief_token)} target="_blank" rel="noopener noreferrer">{a.name}</a> : <>{a.name} (brief link coming)</>}</li>
                    ))}
                  </ul>
                )}
              </dd>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Invoice</dt>
              <dd><a className="underline" href={invoiceFormLink()} target="_blank" rel="noopener noreferrer">Send your invoice</a></dd>
            </dl>
          </Section>
        );
      })}

      <Section id="director" label="Director" open={isOpen("director")} onToggle={toggle}>
        {roles.director ? <p className="whitespace-pre-wrap text-sm">{roles.director}</p> : <Coming />}
      </Section>
      <Section id="production" label="Production/props" open={isOpen("production")} onToggle={toggle}>
        {roles.production ? <p className="whitespace-pre-wrap text-sm">{roles.production}</p> : <Coming />}
        <PropChecklist props={data.props} assetName={assetName} />
      </Section>
      <Section id="camera" label="Camera/gear" open={isOpen("camera")} onToggle={toggle}>
        {roles.camera ? <p className="whitespace-pre-wrap text-sm">{roles.camera}</p> : <Coming />}
        {cameraShots.length > 0 && (
          <ul aria-label="Technical shot details" className="mt-2 space-y-1 text-sm">
            {cameraShots.map(({ shot, index, summary }) => (
              <li key={shot.id}>
                <span className="font-medium">{index}. {shot.description}</span>
                <span className="text-muted-foreground"> · {summary}</span>
              </li>
            ))}
          </ul>
        )}
        <GearChecklist gear={data.gear} />
      </Section>

      <Section id="crew" label="Crew" open={isOpen("crew")} onToggle={toggle}>
        {data.crew.length === 0 ? <Coming /> : (
          <Table head={["Role", "Name", "Call", "Phone", "Email"]}>
            {data.crew.map((c) => (
              <tr key={c.id}>
                <td className="py-2 pr-3 align-top text-muted-foreground">{c.role || "-"}</td>
                <td className="py-2 pr-3 align-top font-medium">{c.name}</td>
                <td className="py-2 pr-3 align-top tabular-nums">{clock(personCall(blocks, (b) => b.crew.some((x) => x.id === c.id), data.call_time)) || "-"}</td>
                <Contact phone={c.phone} email={c.email} />
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section id="notes" label="Notes and changes" open={isOpen("notes")} onToggle={toggle}>
        {data.general_notes && <p className="mb-2 whitespace-pre-wrap text-sm">{data.general_notes}</p>}
        {notes.length === 0 ? (!data.general_notes && <Coming />) : (
          <ul className="divide-y">
            {notes.map((n) => (
              <li key={n.id} className="py-2 text-sm" data-testid={`note-${n.id}`}>
                <p className="text-xs text-muted-foreground">
                  <span className={`mr-2 rounded px-1 font-medium ${n.kind === "change" ? "bg-amber-100 text-amber-900" : "bg-muted"}`}>{n.kind === "change" ? "Change" : "Note"}</span>
                  {updatedLabel(n.created_at)}
                </p>
                <p className="whitespace-pre-wrap">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <section className="mt-4 rounded-xl border bg-card p-4" aria-label="Invoices">
        <h2 className="mb-2 border-b-2 border-foreground/70 pb-1 text-sm font-semibold uppercase tracking-wide">Invoices</h2>
        <p className="text-sm">
          Talent and crew: send your invoice for this shoot on our invoice form.{" "}
          <a className="break-all font-medium underline" href={invoiceFormLink()} target="_blank" rel="noopener noreferrer" data-testid="call-sheet-invoice-link">
            Submit your invoice
          </a>
        </p>
      </section>
    </PublicShell>
  );
}
