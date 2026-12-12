// The live parts of one call sheet on the staff page (US-009 to US-014): location boxes saved one
// at a time, the shot list with order, timing and "got it", the script per asset, the notes and
// changes log, and the Director, Production/props and Camera/gear notes. Everything here shows on
// the public sheet within 30 seconds (it polls). Talent sections are edited on the talent lines.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField, TextField, TextareaField } from "@/components/page-kit";
import {
  EMPTY_SHOT_FORM,
  LOCATION_FIELDS,
  ROLE_SECTIONS,
  assetLabel,
  dropShot,
  formToShot,
  gotItBy,
  moveShot,
  shotStarts,
  sortShots,
  type CallSheet,
  type NoteKind,
  type RoleKey,
  type SheetShot,
  type ShootAsset,
  type ShotForm,
} from "./callSheetsModel";
import {
  addNote,
  addShot,
  loadAssetBrief,
  removeNote,
  removeShot,
  reorderShots,
  saveRoleNotes,
  saveScript,
  setLocationField,
  updateShot,
} from "./callSheetsApi";
import { formatTime } from "./productionModel";

const LINK_BTN = "h-auto p-0 text-xs";

const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

interface Props {
  sheet: CallSheet;
  assets: ShootAsset[];
  blockStarts: string[];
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
      .then((ok) => { if (ok) setForm((f) => ({ ...f, description: "", est_minutes: "" })); });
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
                <div className="grid gap-2 sm:grid-cols-[1fr_2fr_8rem_auto]">
                  <SelectField label="Asset" value={edit.shoot_asset_id} onChange={(e) => setEdit({ ...edit, shoot_asset_id: e.target.value })} placeholder="General" options={assetOptions} />
                  <TextField label="Shot" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
                  <TextField label="Minutes" inputMode="numeric" value={edit.est_minutes} onChange={(e) => setEdit({ ...edit, est_minutes: e.target.value })} />
                  <div className="flex items-end gap-2">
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
                  {s.got_it && <span className="text-muted-foreground" data-testid={`got-it-by-${s.id}`}>{gotItBy(s, staffNames, stamp)}</span>}
                  <span className="ml-auto flex gap-2">
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy || i === 0} aria-label={`Move up: ${s.description}`} onClick={() => move(moveShot(shots, s.id, -1))}>Up</Button>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy || i === shots.length - 1} aria-label={`Move down: ${s.description}`} onClick={() => move(moveShot(shots, s.id, 1))}>Down</Button>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} onClick={() => { setEditing(s.id); setEdit({ shoot_asset_id: s.shoot_asset_id ?? "", description: s.description, est_minutes: s.est_minutes == null ? "" : String(s.est_minutes) }); }}>Edit</Button>
                    <Button type="button" variant="link" size="sm" className={LINK_BTN} disabled={busy} onClick={() => void remove(s)}>Remove</Button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <form aria-label="Add a shot" className="grid gap-2 sm:grid-cols-[1fr_2fr_8rem_auto]" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <SelectField label="Asset" value={form.shoot_asset_id} onChange={(e) => setForm({ ...form, shoot_asset_id: e.target.value })} placeholder="General" options={assetOptions} />
        <TextField label="New shot" placeholder="Wide of the kitchen, product on counter" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <TextField label="Minutes" inputMode="numeric" placeholder="10" value={form.est_minutes} onChange={(e) => setForm({ ...form, est_minutes: e.target.value })} />
        <div className="flex items-end"><Button type="submit" size="sm" disabled={busy}>Add shot</Button></div>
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

export function LiveSheetPanels(props: Props) {
  return (
    <div className="space-y-3 border-t pt-2">
      <LocationBoxes sheet={props.sheet} busy={props.busy} run={props.run} />
      <ShotList {...props} />
      <Scripts sheet={props.sheet} assets={props.assets} busy={props.busy} run={props.run} />
      <RoleNotes sheet={props.sheet} busy={props.busy} run={props.run} />
      <NotesLog key={props.sheet.id} {...props} />
    </div>
  );
}
