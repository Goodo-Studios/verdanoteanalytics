// Call sheets: staff page (consolidation step 5c). One call sheet per shoot,
// merged from the old dashboard's call sheet and Goodo OS's call sheet:
// call time, wrap estimate, general notes and crew from the old dashboard,
// and a line per confirmed talent (call time, wardrobe, notes for the talent,
// and staff-only rate and internal notes) from Goodo OS. Staff make a sheet
// for a shoot, edit it, revoke and restore its link, and keep the talent lines.
// The public call sheet page is served by Verdanote and reads this database; each
// link shows how often it was opened.
// The live call sheet (US-009 to US-014): location boxes saved one at a time, the shot list with
// order, timing and "got it", a script per asset, the notes and changes log, Director,
// Production/props and Camera/gear notes, and per-talent sections (person number and which assets,
// so which brief links, each person covers; policy goodo-studios-shoot-page-ask-cast-per-block).
// Not ported: Goodo OS's immutable published versions and the talent portal.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState, PageHeader, PageShell, TextField, TextareaField, useConfirm } from "@/components/page-kit";
import { useRolePrefix } from "@/hooks/useRolePath";
import { DashboardError, loadBrandsAndTeam } from "./api";
import { describeOpens } from "@/features/public-links/linkStats";
import { createCallSheet, ensureTalentLink, loadCallSheets, removeTalentLine, saveTalentLine, saveTalentSection, setCallSheetLocation, setCallSheetRevoked, updateCallSheet, type CallSheetsData } from "./callSheetsApi";
import { LiveSheetPanels } from "./LiveSheetPanels";
import {
  EMPTY_SHEET_FORM,
  LOCATION_FIELDS,
  assetLabel,
  callSheetUrl,
  currentSheet,
  entryToForm,
  formToLocationArgs,
  formToSheetArgs,
  formToTalentArgs,
  parsePersonNumber,
  sheetToForm,
  splitShoots,
  talentEmail,
  talentLines,
  talentPageUrl,
  type CallSheet,
  type CrewOption,
  type SheetForm,
  type SheetShoot,
  type ShootAsset,
  type TalentForm,
  type TalentLine,
} from "./callSheetsModel";
import { formatTime } from "./productionModel";
import { errorText, formatDay } from "./model";
// The browser's calendar day, like Home. The UTC day (toISOString) is already tomorrow on a US
// evening, which listed today's shoot under Past.
import { isoDay } from "@/lib/homeData";

const LINK_BTN = "h-auto p-0 text-xs";
/** Past shoots shown: the last 60 days. */
const PAST_DAYS = 60;

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return e.code === "42501" ? errorText(e.code, fallback) : e.message || fallback;
  return e instanceof Error ? e.message : fallback;
}

function SheetEditor({ initial, title, busy, crew, showLocation, onSave, onCancel }: {
  initial: SheetForm; title: string; busy: boolean; crew: CrewOption[]; showLocation: boolean; onSave: (f: SheetForm) => void; onCancel: () => void;
}) {
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<SheetForm>) => setForm((f) => ({ ...f, ...patch }));
  const offered = crew.filter((c) => c.active || form.crew.includes(c.id));
  return (
    <form aria-label={title} className="space-y-2 rounded-lg border p-3" onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="grid gap-2 sm:grid-cols-3">
        <TextField label="Call time" type="time" value={form.call_time} onChange={(e) => set({ call_time: e.target.value })} />
        <TextField label="Wrap estimate" placeholder="About 5 PM" value={form.wrap_time_estimate} onChange={(e) => set({ wrap_time_estimate: e.target.value })} />
        <TextareaField label="General notes" className="sm:col-span-3" rows={3} value={form.general_notes} onChange={(e) => set({ general_notes: e.target.value })} />
      </div>
      {/* Typed here, not pulled from Locations (Chloe, 2026-12-09). Empty boxes do not print. On a
          sheet that exists, each box saves on its own below (US-012), so this form leaves them alone. */}
      {showLocation && <fieldset className="space-y-2">
        <legend className="text-xs font-medium">Location (prints on the call sheet; leave a box empty to hide it)</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {LOCATION_FIELDS.map((f) =>
            f.multiline ? (
              <TextareaField key={f.key} label={f.label} rows={2} value={form[f.key]} onChange={(e) => set({ [f.key]: e.target.value })} />
            ) : (
              <TextField key={f.key} label={f.label} value={form[f.key]} onChange={(e) => set({ [f.key]: e.target.value })} />
            ),
          )}
        </div>
      </fieldset>}
      <fieldset className="text-xs">
        <legend className="font-medium">Crew on this call sheet</legend>
        {offered.length === 0 ? <p className="text-muted-foreground">No active crew. Add people on the Crew page.</p> : (
          <div className="flex flex-wrap gap-3">
            {offered.map((c) => (
              <label key={c.id}>
                <input type="checkbox" checked={form.crew.includes(c.id)} onChange={(e) => set({ crew: e.target.checked ? [...form.crew, c.id] : form.crew.filter((x) => x !== c.id) })} /> {c.name} ({c.role}){!c.active && " (archived)"}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving..." : "Save call sheet"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export interface TalentSectionForm {
  person_number: string;
  asset_ids: string[];
}

function TalentEditor({ line, busy, assets, initialSection, onSave, onCancel }: {
  line: TalentLine; busy: boolean; assets: ShootAsset[]; initialSection: TalentSectionForm;
  onSave: (f: TalentForm, section: TalentSectionForm) => void; onCancel: () => void;
}) {
  const [form, setForm] = useState(() => entryToForm(line.entry));
  const [section, setSection] = useState(initialSection);
  const set = (patch: Partial<TalentForm>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <form aria-label={`Talent line for ${line.name}`} className="space-y-2 rounded border p-2" onSubmit={(e) => { e.preventDefault(); onSave(form, section); }}>
      <div className="grid gap-2 sm:grid-cols-2">
        <TextField label="Person number" hint={`Shows as "You're person 1" on the shared sheet`} inputMode="numeric" value={section.person_number} onChange={(e) => setSection((s) => ({ ...s, person_number: e.target.value }))} />
        <fieldset className="text-xs">
          <legend className="font-medium">Videos this person covers (their brief links show on the shared sheet)</legend>
          {assets.length === 0 ? <p className="text-muted-foreground">No assets linked to this shoot yet.</p> : (
            <div className="flex flex-wrap gap-3">
              {assets.map((a) => (
                <label key={a.id}>
                  <input type="checkbox" checked={section.asset_ids.includes(a.id)} onChange={(e) => setSection((s) => ({ ...s, asset_ids: e.target.checked ? [...s.asset_ids, a.id] : s.asset_ids.filter((x) => x !== a.id) }))} /> {assetLabel(a)}
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <TextField label="Talent call time" type="time" value={form.call_time} onChange={(e) => set({ call_time: e.target.value })} />
        <TextField label="Wardrobe" value={form.wardrobe} onChange={(e) => set({ wardrobe: e.target.value })} />
        <TextField label="Notes for the talent" className="sm:col-span-2" value={form.talent_notes} onChange={(e) => set({ talent_notes: e.target.value })} />
        <TextField label="Rate note" hint="Staff only" value={form.rate_note} onChange={(e) => set({ rate_note: e.target.value })} />
        <TextField label="Internal note" hint="Staff only" value={form.internal_note} onChange={(e) => set({ internal_note: e.target.value })} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving..." : "Save line"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export default function CallSheetsPage() {
  const prefix = useRolePrefix();
  // ?only=<client> (from Production > Overview, US-039): that client's shoots only.
  const [params, setParams] = useSearchParams();
  const only = params.get("only") ?? "";
  const showAllClients = () => { const next = new URLSearchParams(params); next.delete("only"); setParams(next, { replace: true }); };
  const [data, setData] = useState<CallSheetsData | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [showPast, setShowPast] = useState(false);
  const [editingSheet, setEditingSheet] = useState<string | null>(null);
  const [editingLine, setEditingLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualEmail, setManualEmail] = useState<{ key: string; text: string } | null>(null);
  const { confirm, dialog } = useConfirm();
  const today = useMemo(() => isoDay(new Date()), []);
  const from = useMemo(() => isoDay(new Date(Date.now() - PAST_DAYS * 86_400_000)), []);

  const load = useCallback(async () => {
    try {
      setData(await loadCallSheets(from));
      setLoadError(null);
    } catch (e) {
      setLoadError(messageOf(e, "Could not load call sheets."));
    }
  }, [from]);
  useEffect(() => {
    void load();
    loadBrandsAndTeam().then((b) => setNames(new Map(b.brands.map((x) => [x.slug, x.name]))), () => setNames(new Map()));
  }, [load]);

  const { upcoming, past } = useMemo(() => splitShoots((data?.shoots ?? []).filter((s) => !only || s.client_slug === only), today), [data, today, only]);
  const crewNames = useMemo(() => new Map((data?.crew ?? []).map((c) => [c.id, `${c.name} (${c.role})`])), [data]);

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
    await load();
    return ok;
  };

  const clientName = (s: SheetShoot) => names.get(s.client_slug) ?? s.client_slug;
  const where = (s: SheetShoot) => (s.location_id ? data?.locations.get(s.location_id) ?? "Linked location" : s.location) ?? "No location yet";

  const saveSheet = (s: SheetShoot, sheet: CallSheet | null, form: SheetForm) => {
    let args;
    try {
      args = formToSheetArgs(form);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the form.");
      return;
    }
    const location = formToLocationArgs(form);
    void run(async () => {
      if (sheet) {
        // Location boxes on an existing sheet save one at a time (US-012); this form does not touch them.
        await updateCallSheet(sheet.id, args);
        return `Call sheet saved for ${clientName(s)} on ${formatDay(s.shoot_date)}.`;
      }
      const id = await createCallSheet(s.id, args);
      await setCallSheetLocation(id, location);
      return `Call sheet made for ${clientName(s)} on ${formatDay(s.shoot_date)}.`;
    }).then((ok) => { if (ok) setEditingSheet(null); });
  };

  const toggleRevoked = async (sheet: CallSheet) => {
    if (!sheet.revoked && !(await confirm({ title: "Revoke this call sheet link?", description: "Anyone holding it can no longer open it once the public page reads this database.", actionLabel: "Revoke" }))) return;
    void run(async () => {
      await setCallSheetRevoked(sheet.id, !sheet.revoked);
      return sheet.revoked ? "Link restored." : "Link revoked.";
    });
  };

  const copy = (url: string) => {
    void navigator.clipboard?.writeText(url).then(() => setNotice("Link copied."), () => setNotice(`Copy the link: ${url}`));
  };

  const copyEmail = async (key: string, text: string) => {
    setManualEmail(null);
    setNotice(null);
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Email copied.");
    } catch {
      setManualEmail({ key, text });
    }
  };

  // US-055: the talent email carries the person's own page, never the whole call sheet link.
  const copyTalentEmail = async (key: string, s: SheetShoot, sheet: CallSheet, line: TalentLine, assets: ShootAsset[]) => {
    setError(null);
    let talentToken: string | null = null;
    try {
      talentToken = await ensureTalentLink(sheet.id, line.assignmentId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The talent link was not made.");
    }
    await copyEmail(key, talentEmail(s, sheet, line, clientName(s), assets, data?.briefTokens, talentToken));
  };

  const copyTalentLink = async (sheet: CallSheet, line: TalentLine) => {
    setError(null);
    try {
      copy(talentPageUrl(await ensureTalentLink(sheet.id, line.assignmentId)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The talent link was not made.");
    }
  };

  const saveLine = (s: SheetShoot, sheet: CallSheet, line: TalentLine, form: TalentForm, section: TalentSectionForm) => {
    let args;
    let person: number | null;
    try {
      args = formToTalentArgs(form);
      person = parsePersonNumber(section.person_number);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the form.");
      return;
    }
    const chosen = (s.shoot_assets ?? []).filter((a) => section.asset_ids.includes(a.id));
    void run(async () => {
      await saveTalentLine(sheet.id, line.assignmentId, args);
      await saveTalentSection(sheet.id, line.assignmentId, person, chosen);
      return `Saved the line for ${line.name}.`;
    }).then((ok) => { if (ok) setEditingLine(null); });
  };

  const removeLine = async (sheet: CallSheet, line: TalentLine) => {
    if (!(await confirm({ title: `Remove the call sheet line for ${line.name}?`, description: "The line is deleted from this call sheet.", actionLabel: "Remove" }))) return;
    void run(async () => {
      await removeTalentLine(sheet.id, line.assignmentId);
      return `Removed the line for ${line.name}.`;
    });
  };

  const renderShoot = (s: SheetShoot) => {
    const sheet = currentSheet(s);
    const lines = sheet ? talentLines(sheet, s.id, data?.castings ?? []) : [];
    const confirmedCount = (data?.castings ?? []).filter((c) => c.shoot_id === s.id).length;
    const url = sheet ? callSheetUrl(sheet.token) : null;
    const assets = [...(s.shoot_assets ?? [])].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
    return (
      <article key={s.id} className="space-y-2 rounded-lg border p-3" data-testid={`call-sheet-shoot-${s.id}`}>
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="text-sm font-semibold">{formatDay(s.shoot_date)}</h3>
          <Link to={`${prefix}/clients/${encodeURIComponent(s.client_slug)}`} className="text-sm underline">{clientName(s)}</Link>
          <span className="text-xs text-muted-foreground">{where(s)}</span>
          {sheet && <span className="rounded bg-muted px-1 text-xs">{sheet.revoked ? "Link revoked" : "Link live"}</span>}
        </div>

        {editingSheet === s.id ? (
          <SheetEditor
            initial={sheet ? sheetToForm(sheet) : EMPTY_SHEET_FORM}
            title={sheet ? "Edit call sheet" : "Make a call sheet"}
            busy={busy}
            crew={data?.crew ?? []}
            showLocation={!sheet}
            onSave={(f) => saveSheet(s, sheet, f)}
            onCancel={() => setEditingSheet(null)}
          />
        ) : !sheet ? (
          <div className="text-sm">
            <p className="text-muted-foreground">No call sheet yet.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => { setEditingSheet(s.id); setError(null); setNotice(null); }}>Make a call sheet</Button>
          </div>
        ) : (
          <div className="space-y-1 text-sm">
            <p>
              Call {sheet.call_time ? formatTime(sheet.call_time) : "time not set"}
              {sheet.wrap_time_estimate && <> · Wrap {sheet.wrap_time_estimate}</>}
            </p>
            {sheet.general_notes && <p className="whitespace-pre-line text-xs">{sheet.general_notes}</p>}
            <p className="text-xs">
              Crew: {sheet.call_sheet_crew.length === 0 ? "none yet" : sheet.call_sheet_crew.map((c) => crewNames.get(c.crew_member_id) ?? "Removed crew member").join(", ")}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => { setEditingSheet(s.id); setError(null); setNotice(null); }}>Edit</Button>
              <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void toggleRevoked(sheet)}>{sheet.revoked ? "Restore link" : "Revoke link"}</Button>
              {url && !sheet.revoked && (
                <>
                  <a href={url} target="_blank" rel="noreferrer" className="underline">Open public call sheet</a>
                  <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => copy(url)}>Copy link</Button>
                  <span className="text-muted-foreground" data-testid={`link-activity-${sheet.id}`}>{describeOpens(data?.stats?.[sheet.id], formatDay)}</span>
                </>
              )}
            </div>
          </div>
        )}

        {sheet && (
          <section aria-label="Talent lines" className="space-y-1">
            <h4 className="text-xs font-semibold">Talent</h4>
            {lines.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {confirmedCount === 0 ? "No talent confirmed onto this shoot. Confirm talent on the Production calendar." : "No talent lines."}
              </p>
            ) : (
              <ul className="space-y-1">
                {lines.map((line) => {
                  const key = `${sheet.id}:${line.assignmentId}`;
                  const e = line.entry;
                  return (
                    <li key={line.assignmentId} className="text-xs" data-testid={`talent-line-${line.assignmentId}`}>
                      {editingLine === key ? (
                        <TalentEditor
                          line={line}
                          busy={busy}
                          assets={assets}
                          initialSection={{ person_number: e?.person_number ? String(e.person_number) : "", asset_ids: (sheet.call_sheet_talent_assets ?? []).filter((x) => x.actor_assignment_id === line.assignmentId).map((x) => x.shoot_asset_id) }}
                          onSave={(f, sec) => saveLine(s, sheet, line, f, sec)}
                          onCancel={() => setEditingLine(null)}
                        />
                      ) : (
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="font-medium">{e?.person_number ? `Person ${e.person_number}: ` : ""}{line.name}</span>
                          {line.stale && <span className="rounded bg-muted px-1 font-medium">No longer on this shoot</span>}
                          {e ? (
                            <span className="text-muted-foreground">
                              {e.call_time ? `Call ${formatTime(e.call_time)}` : "Call time from the sheet"}
                              {e.wardrobe && ` · Wardrobe: ${e.wardrobe}`}
                              {e.talent_notes && ` · ${e.talent_notes}`}
                              {(() => {
                                const mine = (sheet.call_sheet_talent_assets ?? []).filter((x) => x.actor_assignment_id === line.assignmentId).map((x) => assetLabel(assets.find((a) => a.id === x.shoot_asset_id)));
                                return mine.length ? ` · Videos: ${mine.join(", ")}` : "";
                              })()}
                              {e.rate_note && ` · Rate (staff only): ${e.rate_note}`}
                              {e.internal_note && ` · Internal: ${e.internal_note}`}
                            </span>
                          ) : <span className="text-muted-foreground">No line saved yet</span>}
                          {!line.stale && <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => { setEditingLine(key); setError(null); setNotice(null); }}>{e ? "Edit line" : "Add line"}</Button>}
                          {!line.stale && <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => void copyTalentEmail(key, s, sheet, line, assets)}>Copy email</Button>}
                          {!line.stale && <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => void copyTalentLink(sheet, line)}>Copy talent link</Button>}
                          {e && <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void removeLine(sheet, line)}>Remove line</Button>}
                        </div>
                      )}
                      {editingLine !== key && manualEmail?.key === key && (
                        <TextareaField label="Copy this email manually" rows={8} readOnly value={manualEmail.text} onFocus={(event) => event.currentTarget.select()} />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {sheet && !sheet.revoked && (
          <LiveSheetPanels
            sheet={sheet}
            assets={assets}
            blockStarts={(s.shoot_schedule_blocks ?? []).map((b) => b.start_time)}
            timeBlocks={(s.shoot_schedule_blocks ?? []).map((b) => ({ label: b.label ?? "", start_time: b.start_time, location: b.location ?? null }))}
            staffNames={data?.staffNames ?? new Map()}
            busy={busy}
            run={run}
            confirm={confirm}
          />
        )}
      </article>
    );
  };

  return (
    <PageShell data-testid="call-sheets-page">
      <PageHeader title="Call sheets" description="One call sheet per shoot: call time, wrap, notes, crew, and a line for each confirmed talent." />
      {only && (
        <p className="flex flex-wrap items-center gap-2 rounded border bg-muted/40 px-2 py-1 text-sm" data-testid="only-client">
          Showing {names.get(only) ?? only} only.
          <Button type="button" size="sm" variant="link" className="h-auto p-0" onClick={showAllClients}>Show all clients</Button>
        </p>
      )}
      <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" data-testid="call-sheets-old-dashboard-note">
        Crew and talent open call sheets on Verdanote with no login, and an open sheet updates itself within 30 seconds. Links never expire; Revoke stops a link at once. Each talent person gets a section with their name, email, phone, call time, wardrobe, notes for the talent and brief links. Rate notes and internal notes are staff only and never appear on the public page.
      </p>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState label="Loading call sheets" variant="cards" count={2} />
      ) : (
        <>
          <section aria-label="Upcoming shoots" className="space-y-2">
            <h2 className="text-sm font-semibold">Upcoming shoots</h2>
            {upcoming.length === 0 ? <EmptyState title="No upcoming shoots." description="Schedule one on the Production calendar." /> : upcoming.map(renderShoot)}
          </section>
          <label className="text-sm"><input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} /> Show shoots from the last {PAST_DAYS} days</label>
          {showPast && (
            <section aria-label="Past shoots" className="space-y-2">
              <h2 className="text-sm font-semibold">Past shoots</h2>
              {past.length === 0 ? <EmptyState title={`No shoots in the last ${PAST_DAYS} days.`} /> : past.map(renderShoot)}
            </section>
          )}
        </>
      )}
      {dialog}
    </PageShell>
  );
}
