// The live parts of one call sheet on the staff page (US-009 to US-014): location boxes saved one
// at a time, the shot list with order, timing and "got it", the script per asset, the notes and
// changes log, and the Director, Production/props and Camera/gear notes. Everything here shows on
// the public sheet within 30 seconds (it polls). Talent sections are edited on the talent lines.
import { useState } from "react";
import { CAMERA_MOTION_OPTIONS, SHOT_LENS_MAX_LENGTH, SHOT_SUPPORT_OPTIONS, shotTechnicalSummary } from "@/lib/shotTechnicalFields";
import { Button } from "@/components/ui/button";
import { SelectField, TextField, TextareaField } from "@/components/page-kit";
import { RunOfShowPanel } from "./RunOfShowPanel";
import type { RosTimeBlock } from "./runOfShowModel";
import { PropRowStock, PropToolbar } from "./PropStockControls";
import {
  EMPTY_SHOT_FORM,
  LOCATION_FIELDS,
  ROLE_SECTIONS,
  SOURCING_OPTIONS,
  assetLabel,
  dropShot,
  formToShot,
  gotItBy,
  formToProp,
  gearReviewOf,
  moveShot,
  propsStatus,
  shotStarts,
  sortGear,
  sortProps,
  sortShots,
  type CallSheet,
  type NoteKind,
  type RoleKey,
  type SheetProp,
  type SheetShot,
  type ShootAsset,
  type ShotForm,
} from "./callSheetsModel";
import {
  addGear,
  addNote,
  addProp,
  addShot,
  generateGear,
  generateProps,
  loadAssetBrief,
  loadPropOptions,
  markGearReviewed,
  removeGear,
  removeNote,
  removeProp,
  removeShot,
  reorderShots,
  saveRoleNotes,
  saveScript,
  setLocationField,
  updateGear,
  updateProp,
  updateShot,
} from "./callSheetsApi";
import { formatTime } from "./productionModel";

const LINK_BTN = "h-auto p-0 text-xs";

const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

interface Props {
  sheet: CallSheet;
  assets: ShootAsset[];
  blockStarts: string[];
  /** The shoot's time blocks with their places, for the run of show (US-059). */
  timeBlocks?: RosTimeBlock[];
  staffNames: Map<string, string>;
  busy: boolean;
  /** Runs a change, shows its message or error, then reloads. Resolves true when it worked. */
  run: (fn: () => Promise<string>) => Promise<boolean>;
  confirm: (o: { title: string; description: string; actionLabel: string }) => Promise<boolean>;
}

function LocationBoxes({ sheet, busy, run }: Pick<Props, "sheet" | "busy" | "run">) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  return (
    <section aria-label="Location boxes" className="space-y-2">
      <h4 className="text-xs font-semibold">Location (typed here, each box saves on its own; empty boxes show "Location details coming")</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        {LOCATION_FIELDS.map((f) => {
          const saved = sheet[f.key] ?? "";
          const value = draft[f.key] ?? saved;
          const changed = value !== saved;
          const save = () => void run(async () => {
            await setLocationField(sheet.id, f.key, value);
            return `${f.label} saved.`;
          }).then((ok) => { if (ok) setDraft((d) => { const n = { ...d }; delete n[f.key]; return n; }); });
          return (
            <div key={f.key} className="flex items-end gap-2" data-testid={`location-box-${f.key}`}>
              {f.multiline ? (
                <TextareaField className="flex-1" label={f.label} rows={2} value={value} onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} />
              ) : (
                <TextField className="flex-1" label={f.label} value={value} onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} />
              )}
              <Button type="button" size="sm" variant="outline" disabled={busy || !changed} onClick={save} aria-label={`Save ${f.label}`}>Save</Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ShotTechnicalInputs({ form, onChange }: { form: ShotForm; onChange: (next: ShotForm) => void }) {
  return (
    <div className="grid gap-2 sm:col-span-full sm:grid-cols-3">
      <TextField label="Lens" placeholder="25mm" maxLength={SHOT_LENS_MAX_LENGTH} value={form.lens} onChange={(e) => onChange({ ...form, lens: e.target.value })} />
      <SelectField label="Support" placeholder="Unspecified" options={SHOT_SUPPORT_OPTIONS} value={form.support} onChange={(e) => onChange({ ...form, support: e.target.value })} />
      <SelectField label="Camera motion" placeholder="Unspecified" options={CAMERA_MOTION_OPTIONS} value={form.camera_motion} onChange={(e) => onChange({ ...form, camera_motion: e.target.value })} />
    </div>
  );
}

function ShotList({ sheet, assets, blockStarts, staffNames, busy, run, confirm }: Props) {
  const shots = sortShots(sheet.call_sheet_shots ?? []);
  const [form, setForm] = useState<ShotForm>({ ...EMPTY_SHOT_FORM, shoot_asset_id: assets[0]?.id ?? "" });
  const [editing, setEditing] = useState<string | null>(null);
  const [edit, setEdit] = useState<ShotForm>(EMPTY_SHOT_FORM);
  const [dragging, setDragging] = useState<string | null>(null);
  const starts = shotStarts(shots, blockStarts, sheet.call_time);
  const assetName = (id: string | null) => (id ? assetLabel(assets.find((a) => a.id === id)) : "General");
  const total = shots.reduce((n, s) => n + (s.est_minutes ?? 0), 0);
  const assetOptions = assets.map((a) => ({ value: a.id, label: assetLabel(a) }));

  const add = () => {
    let s;
    try { s = formToShot(form); } catch (e) { void run(async () => { throw e; }); return; }
    const position = shots.length ? Math.max(...shots.map((x) => x.position)) + 1 : 0;
    void run(async () => { await addShot(sheet.id, position, s); return "Shot added."; })
      .then((ok) => { if (ok) setForm((f) => ({ ...EMPTY_SHOT_FORM, shoot_asset_id: f.shoot_asset_id })); });
  };
  const move = (moves: { id: string; position: number }[]) => {
    if (!moves.length) return;
    void run(async () => { await reorderShots(moves); return "Shot order saved."; });
  };
  const saveEdit = (shot: SheetShot) => {
    let s;
    try { s = formToShot(edit); } catch (e) { void run(async () => { throw e; }); return; }
    void run(async () => { await updateShot(shot.id, s); return "Shot saved."; }).then((ok) => { if (ok) setEditing(null); });
  };
  const remove = async (shot: SheetShot) => {
    if (!(await confirm({ title: "Remove this shot?", description: shot.description, actionLabel: "Remove" }))) return;
    void run(async () => { await removeShot(shot.id); return "Shot removed."; });
  };

  return (
    <section aria-label="Shot list" className="space-y-2">
      <h4 className="text-xs font-semibold">Shot list ({shots.filter((s) => s.got_it).length} of {shots.length} got{total ? `, about ${total} min` : ""})</h4>
      {shots.length === 0 ? <p className="text-xs text-muted-foreground">No shots yet. The public sheet says "Details coming".</p> : (
        <ol className="space-y-1">
          {shots.map((s, i) => (
            <li
              key={s.id}
              data-testid={`shot-row-${s.id}`}
              draggable={editing !== s.id}
              onDragStart={() => setDragging(s.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragging && dragging !== s.id) move(dropShot(shots, dragging, s.id)); setDragging(null); }}
              className="rounded border p-2 text-xs"
            >
              {editing === s.id ? (
                <div className="grid gap-2 sm:grid-cols-[1fr_2fr_8rem]">
                  <SelectField label="Asset" value={edit.shoot_asset_id} onChange={(e) => setEdit({ ...edit, shoot_asset_id: e.target.value })} placeholder="General" options={assetOptions} />
                  <TextField label="Shot" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
                  <TextField label="Minutes" inputMode="numeric" value={edit.est_minutes} onChange={(e) => setEdit({ ...edit, est_minutes: e.target.value })} />
                  <ShotTechnicalInputs form={edit} onChange={setEdit} />
                  <div className="flex gap-2 sm:col-span-full">
                    <Button type="button" size="sm" disabled={busy} onClick={() => saveEdit(s)}>Save shot</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="cursor-grab select-none text-muted-foreground" aria-hidden="true">⋮⋮</span>
                  <label className="flex items-baseline gap-1">
                    <input type="checkbox" checked={s.got_it} disabled={busy} aria-label={`Got it: ${s.description}`} onChange={(e) => void run(async () => { await updateShot(s.id, { got_it: e.target.checked }); return e.target.checked ? "Ticked." : "Unticked."; })} />
                    <span className={s.got_it ? "line-through" : "font-medium"}>{i + 1}. {s.description}</span>
                  </label>
                  <span className="text-muted-foreground">
                    {assetName(s.shoot_asset_id)}
                    {starts.get(s.id) && ` · ${formatTime(starts.get(s.id)!)}`}
                    {s.est_minutes != null && ` · ${s.est_minutes} min`}
                  </span>
                  {shotTechnicalSummary(s) && <span className="text-muted-foreground">{shotTechnicalSummary(s)}</span>}
                  {s.got_it && <span className="text-muted-foreground" data-testid={`got-it-by-${s.id}`}>{gotItBy(s, staffNames, stamp)}</span>}
                  <span className="ml-auto flex gap-2">
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy || i === 0} aria-label={`Move up: ${s.description}`} onClick={() => move(moveShot(shots, s.id, -1))}>Up</Button>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy || i === shots.length - 1} aria-label={`Move down: ${s.description}`} onClick={() => move(moveShot(shots, s.id, 1))}>Down</Button>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => { setEditing(s.id); setEdit({ shoot_asset_id: s.shoot_asset_id ?? "", description: s.description, est_minutes: s.est_minutes == null ? "" : String(s.est_minutes), lens: s.lens ?? "", support: s.support ?? "", camera_motion: s.camera_motion ?? "" }); }}>Edit</Button>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void remove(s)}>Remove</Button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <form aria-label="Add a shot" className="grid gap-2 sm:grid-cols-[1fr_2fr_8rem]" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <SelectField label="Asset" value={form.shoot_asset_id} onChange={(e) => setForm({ ...form, shoot_asset_id: e.target.value })} placeholder="General" options={assetOptions} />
        <TextField label="New shot" placeholder="Wide of the kitchen, product on counter" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <TextField label="Minutes" inputMode="numeric" placeholder="10" value={form.est_minutes} onChange={(e) => setForm({ ...form, est_minutes: e.target.value })} />
        <ShotTechnicalInputs form={form} onChange={setForm} />
        <div className="sm:col-span-full"><Button type="submit" size="sm" disabled={busy}>Add shot</Button></div>
      </form>
      {assets.length === 0 && <p className="text-xs text-muted-foreground">No assets linked to this shoot yet. Link them on the Production calendar to group shots and scripts by asset.</p>}
    </section>
  );
}

function Scripts({ sheet, assets, busy, run }: Pick<Props, "sheet" | "assets" | "busy" | "run">) {
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [prefilled, setPrefilled] = useState(false);
  const saved = new Map((sheet.call_sheet_scripts ?? []).map((s) => [s.shoot_asset_id, s.body]));
  const start = async (a: ShootAsset) => {
    setOpen(a.id);
    const body = saved.get(a.id) ?? "";
    setText(body);
    setPrefilled(false);
    if (!body.trim()) {
      // Empty: start from the asset's brief (US-010).
      const brief = await loadAssetBrief(a.clickup_task_id).catch(() => "");
      if (brief) { setText(brief); setPrefilled(true); }
    }
  };
  return (
    <section aria-label="Scripts" className="space-y-1">
      <h4 className="text-xs font-semibold">Scripts (shown on the public sheet with a text size control)</h4>
      {assets.length === 0 ? <p className="text-xs text-muted-foreground">Link assets to this shoot to add a script per asset.</p> : (
        <ul className="space-y-1">
          {assets.map((a) => (
            <li key={a.id} className="text-xs" data-testid={`script-${a.id}`}>
              {open === a.id ? (
                <form aria-label={`Script for ${assetLabel(a)}`} className="space-y-2 rounded border p-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await saveScript(sheet.id, a.id, text); return `Script saved for ${assetLabel(a)}.`; }).then((ok) => { if (ok) setOpen(null); }); }}>
                  {prefilled && <p className="text-muted-foreground">Started from the asset's brief. Edit it down to the lines talent read, then save.</p>}
                  <TextareaField label={`Script: ${assetLabel(a)}`} rows={8} value={text} onChange={(e) => setText(e.target.value)} />
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={busy}>Save script</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setOpen(null)}>Cancel</Button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-medium">{assetLabel(a)}</span>
                  <span className="text-muted-foreground">{saved.get(a.id)?.trim() ? `${saved.get(a.id)!.trim().split(/\s+/).length} words` : "No script yet"}</span>
                  <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => void start(a)}>{saved.get(a.id)?.trim() ? "Edit script" : "Add script"}</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NotesLog({ sheet, assets, staffNames, busy, run, confirm }: Pick<Props, "sheet" | "assets" | "staffNames" | "busy" | "run" | "confirm">) {
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<NoteKind>("note");
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const notes = [...(sheet.call_sheet_notes ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const save = () => {
    const linkedIds = assets.filter((asset) => assetIds.includes(asset.id)).map((asset) => asset.id);
    void run(async () => {
      await addNote(sheet.id, body, kind, linkedIds);
      return kind === "change" ? "Change logged." : "Note added.";
    }).then((ok) => {
      if (ok) {
        setBody("");
        setAssetIds([]);
      }
    });
  };
  return (
    <section aria-label="Notes and changes" className="space-y-1">
      <h4 className="text-xs font-semibold">Notes and changes (newest first on the public sheet)</h4>
      <form aria-label="Add a note" className="grid gap-2 sm:grid-cols-[8rem_1fr_auto]" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <SelectField label="Kind" value={kind} onChange={(e) => setKind(e.target.value as NoteKind)} options={[{ value: "note", label: "Note" }, { value: "change", label: "Change" }]} />
        <TextField label="Note" placeholder="Wi-Fi password changed to ..." value={body} onChange={(e) => setBody(e.target.value)} />
        <div className="flex items-end"><Button type="submit" size="sm" disabled={busy}>Add</Button></div>
        {assets.length > 0 && (
          <fieldset className="flex flex-wrap gap-2 text-xs sm:col-span-3">
            <legend>Tag linked assets</legend>
            {assets.map((asset) => (
              <label key={asset.id} className="inline-flex items-center gap-1">
                <input type="checkbox" checked={assetIds.includes(asset.id)} disabled={busy} onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setAssetIds((ids) => checked ? [...ids, asset.id] : ids.filter((id) => id !== asset.id));
                }} />
                {assetLabel(asset)}
              </label>
            ))}
          </fieldset>
        )}
      </form>
      {notes.length > 0 && (
        <ul className="space-y-1">
          {notes.map((n) => (
            <li key={n.id} className="text-xs" data-testid={`note-row-${n.id}`}>
              <span className="mr-1 rounded bg-muted px-1 font-medium">{n.kind === "change" ? "Change" : "Note"}</span>
              <span className="text-muted-foreground">{stamp(n.created_at)}{n.author && staffNames.get(n.author) ? `, ${staffNames.get(n.author)}` : ""}: </span>
              <span className="whitespace-pre-wrap">{n.body}</span>{" "}
              {(n.call_sheet_note_assets ?? []).map(({ shoot_asset_id }) => (
                <span key={shoot_asset_id} className="mr-1 rounded bg-muted px-1">{assetLabel(assets.find((asset) => asset.id === shoot_asset_id))}</span>
              ))}
              <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void (async () => {
                if (!(await confirm({ title: "Delete this note?", description: n.body, actionLabel: "Delete" }))) return;
                void run(async () => { await removeNote(n.id); return "Note deleted."; });
              })()}>Delete</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RoleNotes({ sheet, busy, run }: Pick<Props, "sheet" | "busy" | "run">) {
  const saved = new Map((sheet.call_sheet_role_notes ?? []).map((r) => [r.role, r.notes]));
  const [draft, setDraft] = useState<Partial<Record<RoleKey, string>>>({});
  return (
    <section aria-label="Role sections" className="space-y-2">
      <h4 className="text-xs font-semibold">Role sections</h4>
      <div className="grid gap-2 sm:grid-cols-3">
        {ROLE_SECTIONS.map((r) => {
          const value = draft[r.key] ?? saved.get(r.key) ?? "";
          const changed = value !== (saved.get(r.key) ?? "");
          return (
            <div key={r.key} className="space-y-1" data-testid={`role-${r.key}`}>
              <TextareaField label={`${r.label} notes`} rows={3} value={value} onChange={(e) => setDraft((d) => ({ ...d, [r.key]: e.target.value }))} />
              {r.checklist && <p className="text-xs text-muted-foreground">{r.checklist}: not generated yet.</p>}
              <Button type="button" size="sm" variant="outline" disabled={busy || !changed} onClick={() => void run(async () => { await saveRoleNotes(sheet.id, r.key, value.trim()); return `${r.label} notes saved.`; }).then((ok) => { if (ok) setDraft((d) => { const n = { ...d }; delete n[r.key]; return n; }); })}>Save {r.label}</Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The prop checklist (US-015). "Generate props" drafts it from the briefs and scripts; regenerating
 * asks before replacing props a person changed. Sourcing, "have it" and the Props link are set
 * here by people only. "Do we have everything?" is green only when every prop is checked.
 */
function PropsPanel({ sheet, assets, busy, run, confirm }: Pick<Props, "sheet" | "assets" | "busy" | "run" | "confirm">) {
  const props = sortProps(sheet.call_sheet_props ?? []);
  const [item, setItem] = useState("");
  const [qty, setQty] = useState("");
  const [asset, setAsset] = useState("");
  const [options, setOptions] = useState<{ id: string; name: string }[] | null>(null);
  const status = propsStatus(props);
  const assetOptions = assets.map((a) => ({ value: a.id, label: assetLabel(a) }));
  const loadOptions = () => { if (!options) loadPropOptions().then(setOptions, () => setOptions([])); };

  const generate = () => void run(async () => {
    const first = await generateProps(sheet.id, false);
    if ("hasEdits" in first) {
      const ok = await confirm({
        title: "Replace the prop list?",
        description: `${first.hasEdits} prop${first.hasEdits === 1 ? " was" : "s were"} added, changed, sourced or checked by hand. A new draft replaces the whole list.`,
        actionLabel: "Replace",
      });
      if (!ok) return "Kept the current prop list.";
      const again = await generateProps(sheet.id, true);
      return "items" in again ? `Drafted ${again.items} props.` : "Kept the current prop list.";
    }
    return `Drafted ${first.items} props from the briefs. Set how each one gets to the studio.`;
  });
  const add = () => {
    let p;
    try { p = formToProp(item, qty); } catch (e) { void run(async () => { throw e; }); return; }
    const position = props.length ? Math.max(...props.map((x) => x.position)) + 1 : 0;
    void run(async () => { await addProp(sheet.id, position, { ...p, shoot_asset_id: asset || null }); return "Prop added."; })
      .then((ok) => { if (ok) { setItem(""); setQty(""); } });
  };

  return (
    <section aria-label="Prop checklist" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold">Prop checklist (Production/props)</h4>
        <Button type="button" size="sm" variant="outline" disabled={busy || assets.length === 0} onClick={generate}>{props.length ? "Regenerate props" : "Generate props"}</Button>
        {assets.length === 0 && <span className="text-xs text-muted-foreground">Link assets to this shoot first.</span>}
        <PropToolbar sheetId={sheet.id} props={props} busy={busy} run={run} />
      </div>
      {props.length > 0 && (
        <p data-testid="props-ready" className={`rounded px-2 py-1 text-xs ${status.ready ? "bg-green-100 text-green-900" : "bg-amber-100 text-amber-900"}`}>
          {status.ready ? "Do we have everything? Yes, every prop is checked." : `Do we have everything? Not yet. Missing: ${status.missing.join(", ")}`}
        </p>
      )}
      {props.length === 0 ? <p className="text-xs text-muted-foreground">No props yet. The shared sheet says "Not generated yet".</p> : (
        <ul className="space-y-1">
          {props.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 rounded border p-1 text-xs" data-testid={`prop-row-${p.id}`}>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={p.have_it} disabled={busy} aria-label={`Have it: ${p.item}`} onChange={(e) => void run(async () => { await updateProp(p.id, { have_it: e.target.checked }); return e.target.checked ? `Checked ${p.item}.` : `Unchecked ${p.item}.`; })} />
                <span className="font-medium">{p.quantity > 1 ? `${p.quantity} x ` : ""}{p.item}</span>
              </label>
              <span className="text-muted-foreground">{p.shoot_asset_id ? assetLabel(assets.find((a) => a.id === p.shoot_asset_id)) : "General"}{p.origin === "ai" && !p.edited ? " · drafted" : ""}</span>
              <SelectField label={`Sourcing for ${p.item}`} hideLabel value={p.sourcing ?? ""} disabled={busy} placeholder="How it gets here" options={SOURCING_OPTIONS} onChange={(e) => void run(async () => { await updateProp(p.id, { sourcing: (e.target.value || null) as SheetProp["sourcing"] }); return `Sourcing saved for ${p.item}.`; })} />
              <span onFocus={loadOptions} onMouseEnter={loadOptions}>
                <SelectField label={`Props row for ${p.item}`} hideLabel value={p.prop_id ?? ""} disabled={busy} placeholder="Not linked to Props" options={(options ?? []).map((o) => ({ value: o.id, label: o.name })).concat(p.prop_id && !(options ?? []).some((o) => o.id === p.prop_id) ? [{ value: p.prop_id, label: "Linked prop" }] : [])} onChange={(e) => void run(async () => { await updateProp(p.id, { prop_id: e.target.value || null }); return `Props link saved for ${p.item}.`; })} />
              </span>
              <PropRowStock p={p} busy={busy} run={run} />
              <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void (async () => {
                if (!(await confirm({ title: `Delete ${p.item}?`, description: "It comes off this call sheet's prop list.", actionLabel: "Delete" }))) return;
                void run(async () => { await removeProp(p.id); return `Deleted ${p.item}.`; });
              })()}>Delete</Button>
            </li>
          ))}
        </ul>
      )}
      <form aria-label="Add a prop" className="grid gap-2 sm:grid-cols-[2fr_6rem_1fr_auto]" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <TextField label="New prop" placeholder="Notepad" value={item} onChange={(e) => setItem(e.target.value)} />
        <TextField label="Qty" inputMode="numeric" placeholder="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        <SelectField label="For" value={asset} onChange={(e) => setAsset(e.target.value)} placeholder="General" options={assetOptions} />
        <div className="flex items-end"><Button type="submit" size="sm" disabled={busy}>Add prop</Button></div>
      </form>
    </section>
  );
}

/**
 * Ricky's gear checklist (US-016). "Generate gear list" drafts it from the shot list (it also runs
 * by itself two days before the shoot); regenerating asks before replacing a reviewed or edited
 * list. Items are packed, edited, added and removed here; "Mark reviewed" shows "Reviewed by ...".
 */
function GearPanel({ sheet, staffNames, busy, run, confirm }: Pick<Props, "sheet" | "staffNames" | "busy" | "run" | "confirm">) {
  const gear = sortGear(sheet.call_sheet_gear ?? []);
  const review = gearReviewOf(sheet);
  const shots = sortShots(sheet.call_sheet_shots ?? []);
  const cameraShots = shots.flatMap((shot, index) => {
    const summary = shotTechnicalSummary(shot);
    return summary ? [{ shot, index: index + 1, summary }] : [];
  });
  const [item, setItem] = useState("");
  const [qty, setQty] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [edit, setEdit] = useState({ item: "", qty: "" });
  const packed = gear.filter((g) => g.packed).length;

  const generate = () => void run(async () => {
    const first = await generateGear(sheet.id, false);
    if ("hasEdits" in first) {
      const why = first.reviewed ? "This list was reviewed" : `${first.hasEdits} item${first.hasEdits === 1 ? " was" : "s were"} added, changed or packed by hand`;
      if (!(await confirm({ title: "Replace the gear list?", description: `${why}. A new draft replaces the whole list and clears the review.`, actionLabel: "Replace" }))) return "Kept the current gear list.";
      const again = await generateGear(sheet.id, true);
      return "items" in again ? `Drafted ${again.items} gear items.` : "Kept the current gear list.";
    }
    return `Drafted ${first.items} gear items from the shot list.`;
  });
  const add = () => {
    let g;
    try { g = formToProp(item, qty); } catch (e) { void run(async () => { throw e; }); return; }
    const position = gear.length ? Math.max(...gear.map((x) => x.position)) + 1 : 0;
    void run(async () => { await addGear(sheet.id, position, g); return "Gear added."; }).then((ok) => { if (ok) { setItem(""); setQty(""); } });
  };
  const saveEdit = (id: string) => {
    let g;
    try { g = formToProp(edit.item, edit.qty); } catch (e) { void run(async () => { throw e; }); return; }
    void run(async () => { await updateGear(id, g); return "Gear saved."; }).then((ok) => { if (ok) setEditing(null); });
  };

  return (
    <section aria-label="Gear checklist" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold">Gear checklist (Camera/gear)</h4>
        <Button type="button" size="sm" variant="outline" disabled={busy || shots.length === 0} onClick={generate}>{gear.length ? "Regenerate gear list" : "Generate gear list"}</Button>
        {gear.length > 0 && (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await markGearReviewed(sheet.id); return "Gear list marked reviewed."; })}>Mark reviewed</Button>
        )}
        {shots.length === 0 && <span className="text-xs text-muted-foreground">Add the shot list first.</span>}
      </div>
      {cameraShots.length > 0 && (
        <ul aria-label="Technical shot details" className="space-y-1 text-xs">
          {cameraShots.map(({ shot, index, summary }) => (
            <li key={shot.id}>
              <span className="font-medium">{index}. {shot.description}</span>
              <span className="text-muted-foreground"> · {summary}</span>
            </li>
          ))}
        </ul>
      )}
      {gear.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="gear-review">
          {packed} of {gear.length} packed · {review ? `Reviewed by ${(review.reviewed_by && staffNames.get(review.reviewed_by)) || "a staff member"}, ${stamp(review.reviewed_at)}` : "Not reviewed yet"}
        </p>
      )}
      {gear.length === 0 ? <p className="text-xs text-muted-foreground">No gear yet. It drafts itself two days before the shoot once there are shots; the shared sheet says "Not generated yet".</p> : (
        <ul className="space-y-1">
          {gear.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 rounded border p-1 text-xs" data-testid={`gear-row-${g.id}`}>
              {editing === g.id ? (
                <>
                  <TextField label="Gear item" value={edit.item} onChange={(e) => setEdit({ ...edit, item: e.target.value })} />
                  <TextField label="Qty" inputMode="numeric" value={edit.qty} onChange={(e) => setEdit({ ...edit, qty: e.target.value })} />
                  <Button type="button" size="sm" disabled={busy} onClick={() => saveEdit(g.id)}>Save gear</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                </>
              ) : (
                <>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={g.packed} disabled={busy} aria-label={`Packed: ${g.item}`} onChange={(e) => void run(async () => { await updateGear(g.id, { packed: e.target.checked }); return e.target.checked ? `Packed ${g.item}.` : `Unpacked ${g.item}.`; })} />
                    <span className="font-medium">{g.quantity > 1 ? `${g.quantity} x ` : ""}{g.item}</span>
                  </label>
                  {g.category && <span className="text-muted-foreground">{g.category}</span>}
                  <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => { setEditing(g.id); setEdit({ item: g.item, qty: String(g.quantity) }); }}>Edit</Button>
                  <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void (async () => {
                    if (!(await confirm({ title: `Remove ${g.item}?`, description: "It comes off this call sheet's gear list.", actionLabel: "Remove" }))) return;
                    void run(async () => { await removeGear(g.id); return `Removed ${g.item}.`; });
                  })()}>Remove</Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form aria-label="Add gear" className="grid gap-2 sm:grid-cols-[2fr_6rem_auto]" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <TextField label="New gear" placeholder="Slider" value={item} onChange={(e) => setItem(e.target.value)} />
        <TextField label="Qty" inputMode="numeric" placeholder="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        <div className="flex items-end"><Button type="submit" size="sm" disabled={busy}>Add gear</Button></div>
      </form>
    </section>
  );
}

export function LiveSheetPanels(props: Props) {
  return (
    <div className="space-y-3 border-t pt-2">
      <LocationBoxes sheet={props.sheet} busy={props.busy} run={props.run} />
      <ShotList {...props} />
      <RunOfShowPanel sheet={props.sheet} assets={props.assets} blocks={props.timeBlocks ?? []} busy={props.busy} run={props.run} confirm={props.confirm} />
      <Scripts sheet={props.sheet} assets={props.assets} busy={props.busy} run={props.run} />
      <RoleNotes sheet={props.sheet} busy={props.busy} run={props.run} />
      <PropsPanel sheet={props.sheet} assets={props.assets} busy={props.busy} run={props.run} confirm={props.confirm} />
      <GearPanel sheet={props.sheet} staffNames={props.staffNames} busy={props.busy} run={props.run} confirm={props.confirm} />
      <NotesLog key={props.sheet.id} {...props} />
    </div>
  );
}
