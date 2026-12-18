// The draft run of show (US-059), built from a shoot's time blocks and each asset's shot list.
// Pure: the draft is a starting point a director edits, then publishes to the live call sheet.
//
// Rules (Matthew and Chloe, 2026-12-17):
//   - Talent shots sit inside the talent block. Shots with no talent go in a separate optional block
//     after it. A shot is a talent shot when a talent person covers its asset (video).
//   - Shots that need the same location or setup are grouped, to cut resets. Location groups follow
//     the order of the time blocks in the day; within a location, shots go by video, then talking to
//     camera before b-roll, then setup, then their order on the shot list.
//   - A shot's location is the location of the time block whose location its description names (a
//     "kitchen" shot goes with the block at "Kitchen"); otherwise the call sheet's own location.

/** Minutes after midnight of "HH:MM" or "HH:MM:SS", or null. */
export function minutesOf(value: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec((value ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

export type RosBlock = "talent" | "optional";

export interface RosItem {
  id: string;
  block: RosBlock;
  text: string;
  /** Minutes the item is planned to take. */
  minutes: number | null;
  location: string | null;
  setup: string | null;
  /** The shot it was drafted from, or null for an item a person added. */
  shot_id: string | null;
  asset: string | null;
  kind: "talking" | "broll";
}

export const ROS_BLOCK_LABEL: Record<RosBlock, string> = {
  talent: "With talent",
  optional: "No talent (optional, if time allows)",
};

export const DEFAULT_ITEM_MINUTES = 10;
const MAX_ITEMS = 300;

export interface RosShot {
  id: string;
  shoot_asset_id: string | null;
  position: number;
  description: string;
  est_minutes: number | null;
  lens?: string | null;
  support?: string | null;
  camera_motion?: string | null;
}

export interface RosAsset {
  id: string;
  position: number;
  name: string;
}

export interface RosTimeBlock {
  label: string;
  start_time: string;
  location: string | null;
}

export interface RosInput {
  shots: RosShot[];
  assets: RosAsset[];
  /** Asset ids a talent person covers (call_sheet_talent_assets). */
  talentAssetIds: string[];
  blocks: RosTimeBlock[];
  /** The call sheet's own location name, the fallback place. */
  sheetLocation: string | null;
}

const TALKING = /\b(to camera|talking|talks|speaks?|says?|saying|interview|dialog(?:ue)?|testimonial|selfie|monologue|voice ?over|vo)\b/i;

export const shotKind = (description: string): "talking" | "broll" => (TALKING.test(description) ? "talking" : "broll");

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** A key for shots that need the same setup: the camera support, lens and move. Empty when none are set. */
export function setupKey(s: Pick<RosShot, "lens" | "support" | "camera_motion">): string {
  return [s.support, s.lens, s.camera_motion].map(norm).filter(Boolean).join(" / ");
}

/** The place a shot is in: the time block whose location the description names, else the sheet's place. */
export function shotLocation(description: string, blocks: RosTimeBlock[], sheetLocation: string | null): string | null {
  const text = description.toLowerCase();
  const hit = blocks.find((b) => norm(b.location).length >= 3 && text.includes(norm(b.location)));
  return hit?.location?.trim() || sheetLocation?.trim() || null;
}

/** Location order of the day: the order the time blocks visit places. Unknown places go last. */
function locationOrder(blocks: RosTimeBlock[], sheetLocation: string | null): Map<string, number> {
  const order = new Map<string, number>();
  const sorted = [...blocks].sort((a, b) => (minutesOf(a.start_time) ?? 0) - (minutesOf(b.start_time) ?? 0));
  for (const b of sorted) {
    const k = norm(b.location);
    if (k && !order.has(k)) order.set(k, order.size);
  }
  const base = norm(sheetLocation);
  if (base && !order.has(base)) order.set(base, order.size);
  return order;
}

export function generateRunOfShow(input: RosInput): RosItem[] {
  const talentAssets = new Set(input.talentAssetIds);
  const assetPos = new Map(input.assets.map((a) => [a.id, a.position]));
  const assetName = new Map(input.assets.map((a) => [a.id, a.name]));
  const places = locationOrder(input.blocks, input.sheetLocation);
  const rank = (loc: string | null) => places.get(norm(loc)) ?? places.size + 1;

  const rows = input.shots
    .filter((s) => s.description.trim() !== "")
    .map((s) => ({
      s,
      block: (s.shoot_asset_id && talentAssets.has(s.shoot_asset_id) ? "talent" : "optional") as RosBlock,
      location: shotLocation(s.description, input.blocks, input.sheetLocation),
      kind: shotKind(s.description),
      setup: setupKey(s),
    }));

  rows.sort(
    (a, b) =>
      (a.block === "talent" ? 0 : 1) - (b.block === "talent" ? 0 : 1) ||
      rank(a.location) - rank(b.location) ||
      (assetPos.get(a.s.shoot_asset_id ?? "") ?? 9999) - (assetPos.get(b.s.shoot_asset_id ?? "") ?? 9999) ||
      (a.kind === "talking" ? 0 : 1) - (b.kind === "talking" ? 0 : 1) ||
      a.setup.localeCompare(b.setup) ||
      a.s.position - b.s.position ||
      a.s.id.localeCompare(b.s.id),
  );

  return rows.slice(0, MAX_ITEMS).map(({ s, block, location, kind, setup }) => ({
    id: s.id,
    block,
    text: s.description.trim(),
    minutes: s.est_minutes && s.est_minutes > 0 ? s.est_minutes : null,
    location,
    setup: setup || null,
    shot_id: s.id,
    asset: s.shoot_asset_id ? assetName.get(s.shoot_asset_id) ?? null : null,
    kind,
  }));
}

/** Items of one block, in order. The talent block always comes first. */
export const itemsOf = (items: RosItem[], block: RosBlock): RosItem[] => items.filter((i) => i.block === block);

/** The start of each item: the day's first block (or the call time), then item after item. */
export function withStarts(items: RosItem[], dayStart: number | null): { item: RosItem; start: number | null }[] {
  let t = dayStart;
  return items.map((item) => {
    const start = t;
    if (t !== null) t += item.minutes && item.minutes > 0 ? item.minutes : DEFAULT_ITEM_MINUTES;
    return { item, start };
  });
}

export function dayStartMinutes(blocks: RosTimeBlock[], callTime: string | null): number | null {
  const starts = blocks.map((b) => minutesOf(b.start_time)).filter((v): v is number => v !== null);
  return minutesOf(callTime) ?? (starts.length ? Math.min(...starts) : null);
}

/** Talent items first, then the optional ones. Moves an item up or down inside its own block. */
export function moveItem(items: RosItem[], id: string, dir: -1 | 1): RosItem[] {
  const target = items.find((i) => i.id === id);
  if (!target) return items;
  const same = items.filter((i) => i.block === target.block);
  const at = same.findIndex((i) => i.id === id);
  const swap = same[at + dir];
  if (!swap) return items;
  return items.map((i) => (i.id === id ? swap : i.id === swap.id ? target : i));
}

/** Keeps the talent block ahead of the optional block (after a block change) without reordering inside a block. */
export function normalizeOrder(items: RosItem[]): RosItem[] {
  return [...itemsOf(items, "talent"), ...itemsOf(items, "optional")];
}

export function newItem(block: RosBlock, text: string): RosItem {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `item-${Math.random().toString(36).slice(2)}`;
  return { id, block, text: text.trim().slice(0, 500), minutes: null, location: null, setup: null, shot_id: null, asset: null, kind: shotKind(text) };
}

/** Checks items read back from the database. */
export function cleanItems(raw: unknown): RosItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RosItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.text !== "string") continue;
    out.push({
      id: o.id,
      block: o.block === "optional" ? "optional" : "talent",
      text: o.text.slice(0, 500),
      minutes: typeof o.minutes === "number" && Number.isFinite(o.minutes) && o.minutes > 0 ? Math.min(Math.round(o.minutes), 600) : null,
      location: typeof o.location === "string" && o.location.trim() ? o.location.slice(0, 120) : null,
      setup: typeof o.setup === "string" && o.setup.trim() ? o.setup.slice(0, 120) : null,
      shot_id: typeof o.shot_id === "string" ? o.shot_id : null,
      asset: typeof o.asset === "string" ? o.asset.slice(0, 120) : null,
      kind: o.kind === "talking" ? "talking" : "broll",
    });
  }
  return out.slice(0, MAX_ITEMS);
}
