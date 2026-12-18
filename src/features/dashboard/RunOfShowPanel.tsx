// "Generate run of show" on a call sheet (US-059). Drafts an ordered run of show from the shoot's
// time blocks and the sheet's shot lists: talent shots in the talent block, no-talent shots in a
// separate optional block after it, shots at the same location or setup grouped. Staff (the director
// once there is one) edit it, and "Published" shows it on the live call sheet. Regenerating asks
// before it replaces a draft that was edited.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/page-kit";
import { saveRunOfShow } from "./callSheetsApi";
import { assetLabel, type CallSheet, type ShootAsset } from "./callSheetsModel";
import {
  ROS_BLOCK_LABEL,
  cleanItems,
  dayStartMinutes,
  generateRunOfShow,
  itemsOf,
  moveItem,
  newItem,
  normalizeOrder,
  withStarts,
  type RosBlock,
  type RosItem,
  type RosTimeBlock,
} from "./runOfShowModel";

type Run = (fn: () => Promise<string>) => Promise<boolean>;

const clock = (m: number | null) => (m === null ? "" : `${Math.floor(m / 60) % 12 === 0 ? 12 : Math.floor(m / 60) % 12}:${String(m % 60).padStart(2, "0")} ${m >= 720 ? "PM" : "AM"}`);

export function RunOfShowPanel({ sheet, assets, blocks, busy, run, confirm }: {
  sheet: CallSheet;
  assets: ShootAsset[];
  blocks: RosTimeBlock[];
  busy: boolean;
  run: Run;
  confirm: (o: { title: string; description: string; actionLabel: string }) => Promise<boolean>;
}) {
  const saved = Array.isArray(sheet.call_sheet_run_of_show) ? sheet.call_sheet_run_of_show[0] : sheet.call_sheet_run_of_show;
  const items = cleanItems(saved?.items);
  const published = saved?.published === true;
  const edited = saved?.edited === true;
  const [draftText, setDraftText] = useState("");
  const [block, setBlock] = useState<RosBlock>("talent");
  const hasShots = (sheet.call_sheet_shots ?? []).length > 0;
  const starts = new Map(withStarts(normalizeOrder(items), dayStartMinutes(blocks, sheet.call_time)).map((x) => [x.item.id, x.start]));

  const save = (next: RosItem[], message: string, opts: { edited?: boolean; published?: boolean; generated?: boolean } = {}) =>
    run(async () => {
      await saveRunOfShow(sheet.id, { items: normalizeOrder(next), edited: opts.edited ?? true, published: opts.published ?? published, generated: opts.generated === true });
      return message;
    });

  const generate = async () => {
    if (items.length > 0 && edited) {
      const ok = await confirm({
        title: "Replace the run of show?",
        description: "It was edited by hand. A new draft replaces every item and every change.",
        actionLabel: "Replace",
      });
      if (!ok) return;
    }
    const draft = generateRunOfShow({
      shots: (sheet.call_sheet_shots ?? []).map((s) => ({ id: s.id, shoot_asset_id: s.shoot_asset_id, position: s.position, description: s.description, est_minutes: s.est_minutes, lens: s.lens, support: s.support, camera_motion: s.camera_motion })),
      assets: assets.map((a) => ({ id: a.id, position: a.position, name: assetLabel(a) })),
      talentAssetIds: (sheet.call_sheet_talent_assets ?? []).map((t) => t.shoot_asset_id),
      blocks,
      sheetLocation: sheet.location_name,
    });
    void save(draft, draft.length ? `Drafted a run of show with ${draft.length} item${draft.length === 1 ? "" : "s"}. Edit it, then publish it to the live call sheet.` : "There are no shots to draft from yet.", { edited: false, generated: true });
  };

  const patchItem = (id: string, patch: Partial<RosItem>, message: string) => save(items.map((i) => (i.id === id ? { ...i, ...patch } : i)), message);

  return (
    <section aria-label="Run of show" className="space-y-2" data-testid="run-of-show">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold">Run of show</h4>
        <Button type="button" size="sm" variant="outline" disabled={busy || !hasShots} onClick={() => void generate()}>{items.length ? "Regenerate run of show" : "Generate run of show"}</Button>
        {!hasShots && <span className="text-xs text-muted-foreground">Add shots to the shot list first.</span>}
        {items.length > 0 && (
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={published} disabled={busy} aria-label="Published to the live call sheet" onChange={(e) => void save(items, e.target.checked ? "Run of show published to the live call sheet." : "Run of show taken off the live call sheet.", { edited, published: e.target.checked })} />
            Published to the live call sheet
          </label>
        )}
      </div>

      {(["talent", "optional"] as RosBlock[]).map((b) => {
        const list = itemsOf(items, b);
        if (list.length === 0) return null;
        return (
          <div key={b} data-testid={`ros-block-${b}`}>
            <h5 className="text-xs font-semibold">{ROS_BLOCK_LABEL[b]}</h5>
            <ol className="space-y-1">
              {list.map((i, at) => (
                <li key={i.id} className="flex flex-wrap items-end gap-2 rounded border p-1 text-xs" data-testid={`ros-item-${i.id}`}>
                  <span className="w-16 tabular-nums text-muted-foreground">{clock(starts.get(i.id) ?? null)}</span>
                  <TextField label={`Run of show item ${at + 1}`} hideLabel defaultValue={i.text} key={`${i.id}-${i.text}`} className="min-w-[14rem] flex-1" disabled={busy}
                    onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== i.text) void patchItem(i.id, { text: v.slice(0, 500) }, "Item saved."); }} />
                  <TextField label={`Minutes for ${i.text}`} hideLabel inputMode="numeric" className="w-16" placeholder="min" defaultValue={i.minutes ?? ""} key={`${i.id}-m-${i.minutes}`} disabled={busy}
                    onBlur={(e) => { const n = e.target.value.trim() === "" ? null : Math.max(1, Math.min(600, Math.round(Number(e.target.value)))); if (n !== null && !Number.isFinite(n)) return; if (n !== i.minutes) void patchItem(i.id, { minutes: n }, "Minutes saved."); }} />
                  <TextField label={`Location for ${i.text}`} hideLabel className="w-32" placeholder="Where" defaultValue={i.location ?? ""} key={`${i.id}-l-${i.location}`} disabled={busy}
                    onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== i.location) void patchItem(i.id, { location: v }, "Location saved."); }} />
                  <span className="text-muted-foreground">{i.kind === "talking" ? "talking" : "b-roll"}{i.setup ? ` · ${i.setup}` : ""}{i.asset ? ` · ${i.asset}` : ""}</span>
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy || at === 0} aria-label={`Move up: ${i.text}`} onClick={() => void save(moveItem(items, i.id, -1), "Moved up.")}>Up</Button>
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy || at === list.length - 1} aria-label={`Move down: ${i.text}`} onClick={() => void save(moveItem(items, i.id, 1), "Moved down.")}>Down</Button>
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy} aria-label={`Switch block: ${i.text}`} onClick={() => void patchItem(i.id, { block: i.block === "talent" ? "optional" : "talent" }, i.block === "talent" ? "Moved to the optional block." : "Moved to the talent block.")}>{b === "talent" ? "Make optional" : "Make talent"}</Button>
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy} aria-label={`Remove: ${i.text}`} onClick={() => void save(items.filter((x) => x.id !== i.id), "Item removed.")}>Remove</Button>
                </li>
              ))}
            </ol>
          </div>
        );
      })}

      <form aria-label="Add a run of show item" className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const t = draftText.trim(); if (!t) return; void save([...items, newItem(block, t)], "Item added.").then((ok) => { if (ok) setDraftText(""); }); }}>
        <TextField label="New item" placeholder="Reset lights for the kitchen" value={draftText} onChange={(e) => setDraftText(e.target.value)} className="min-w-[14rem] flex-1" />
        <label className="flex h-10 items-center gap-1 text-xs">
          <input type="checkbox" checked={block === "optional"} onChange={(e) => setBlock(e.target.checked ? "optional" : "talent")} /> Optional (no talent)
        </label>
        <Button type="submit" size="sm" disabled={busy || draftText.trim() === ""}>Add item</Button>
      </form>
    </section>
  );
}
