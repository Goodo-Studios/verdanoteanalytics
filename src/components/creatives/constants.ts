import { type ColumnDef } from "@/components/ColumnPicker";

export const TABLE_COLUMNS: ColumnDef[] = [
  // Core
  { key: "creative", label: "Creative", defaultVisible: true, group: "Core" },
  { key: "grade", label: "Grade", defaultVisible: false, group: "Core" },
  { key: "ad_status", label: "Delivery Status", defaultVisible: false, group: "Core" },
  { key: "result_type", label: "Result Type", defaultVisible: false, group: "Core" },
  // Performance
  { key: "spend", label: "Spent", defaultVisible: true, group: "Performance" },
  { key: "cpa", label: "Cost/Result", defaultVisible: true, group: "Performance" },
  { key: "cpm", label: "CPM", defaultVisible: true, group: "Performance" },
  { key: "cpc", label: "CPC", defaultVisible: true, group: "Performance" },
  { key: "frequency", label: "Frequency", defaultVisible: true, group: "Performance" },
  { key: "cpmr", label: "CPMr", defaultVisible: true, group: "Performance" },
  { key: "roas", label: "Purchase ROAS", defaultVisible: false, group: "Performance" },
  // Engagement
  { key: "ctr", label: "Unique CTR", defaultVisible: true, group: "Engagement" },
  { key: "hook_rate", label: "Hook Rate", defaultVisible: true, group: "Engagement" },
  { key: "hold_rate", label: "Hold Rate", defaultVisible: true, group: "Engagement" },
  { key: "impressions", label: "Impressions", defaultVisible: false, group: "Engagement" },
  { key: "clicks", label: "Clicks", defaultVisible: false, group: "Engagement" },
  { key: "video_views", label: "Video Views", defaultVisible: false, group: "Engagement" },
  { key: "video_avg_play_time", label: "Video Avg Play Time", defaultVisible: false, group: "Engagement" },
  { key: "retention_p25", label: "Retention @25%", defaultVisible: false, group: "Engagement" },
  { key: "retention_p50", label: "Retention @50%", defaultVisible: true, group: "Engagement" },
  { key: "retention_p75", label: "Retention @75%", defaultVisible: false, group: "Engagement" },
  { key: "retention_p100", label: "Retention @100%", defaultVisible: true, group: "Engagement" },
  // Commerce
  { key: "purchases", label: "Results (Purchases)", defaultVisible: false, group: "Commerce" },
  { key: "purchase_value", label: "Purchase Value", defaultVisible: false, group: "Commerce" },
  { key: "adds_to_cart", label: "Adds to Cart", defaultVisible: false, group: "Commerce" },
  { key: "cost_per_atc", label: "Cost per Add to Cart", defaultVisible: false, group: "Commerce" },
  // Tags
  // Naming-convention order: Ad Type, Person, Creative Type, Product, Hook, Theme.
  // `style` is the DB column behind "Creative Type".
  { key: "type", label: "Ad Type", defaultVisible: true, group: "Tags" },
  { key: "person", label: "Person", defaultVisible: true, group: "Tags" },
  { key: "style", label: "Creative Type", defaultVisible: true, group: "Tags" },
  { key: "product", label: "Product", defaultVisible: true, group: "Tags" },
  { key: "hook", label: "Hook", defaultVisible: true, group: "Tags" },
  { key: "theme", label: "Theme", defaultVisible: true, group: "Tags" },
  { key: "tags", label: "Tag Source", defaultVisible: false, group: "Tags" },
  // Context
  { key: "campaign", label: "Campaign", defaultVisible: false, group: "Context" },
  { key: "adset", label: "Ad Set", defaultVisible: false, group: "Context" },
  // Analysis (AI), account audit. `hook` above stays the hook category tag; these are the
  // words of each ad's hook, so they are named by what they hold.
  { key: "analysis_status", label: "Analysis", defaultVisible: true, group: "Analysis" },
  { key: "hook_verbal", label: "Hook said", defaultVisible: false, group: "Analysis" },
  { key: "hook_visual", label: "Hook shown", defaultVisible: false, group: "Analysis" },
  { key: "hook_text", label: "Hook text", defaultVisible: false, group: "Analysis" },
  { key: "video_length", label: "Length", defaultVisible: true, group: "Analysis" },
  { key: "pain_point", label: "Pain point", defaultVisible: false, group: "Analysis" },
  { key: "promise", label: "Promise", defaultVisible: false, group: "Analysis" },
];

/** Analysis columns that show free text; cut to fit the cell, full text on hover. */
export const ANALYSIS_TEXT_COLS = ["hook_verbal", "hook_visual", "hook_text", "pain_point", "promise"] as const;
/** Every analysis column, in display order. */
export const ANALYSIS_COLUMNS = ["analysis_status", "hook_verbal", "hook_visual", "hook_text", "video_length", "pain_point", "promise"];

export const GROUP_BY_OPTIONS = [
  { value: "__none__", label: "No grouping" },
  { value: "ad_type", label: "Ad Type" },
  { value: "person", label: "Person" },
  { value: "style", label: "Creative Type" },
  { value: "product", label: "Product" },
  { value: "hook", label: "Hook" },
  { value: "theme", label: "Theme" },
];

export const SORT_FIELD_MAP: Record<string, string> = {
  creative: "ad_name", type: "ad_type", person: "person", style: "style", hook: "hook",
  product: "product", theme: "theme",
  spend: "spend", roas: "roas", cpa: "cpa", ctr: "ctr", impressions: "impressions",
  clicks: "clicks", purchases: "purchases", purchase_value: "purchase_value",
  cpm: "cpm", cpc: "cpc", frequency: "frequency",
  hook_rate: "thumb_stop_rate", hold_rate: "hold_rate",
  video_views: "video_views", video_avg_play_time: "video_avg_play_time",
  retention_p25: "retention_p25", retention_p50: "retention_p50",
  retention_p75: "retention_p75", retention_p100: "retention_p100",
  adds_to_cart: "adds_to_cart", cost_per_atc: "cost_per_add_to_cart",
  result_type: "result_type", cpmr: "_cpmr",
  campaign: "campaign_name", adset: "adset_name", ad_status: "ad_status",
  grade: "_grade",
  // Not sortable on the server: these sort the rows loaded on the page.
  video_length: "video_length_seconds",
};

export const HEAD_LABELS: Record<string, string> = {
  creative: "Creative", grade: "Grade", ad_status: "Status", result_type: "Result Type",
  type: "Ad Type", person: "Person", style: "Creative Type", hook: "Hook",
  product: "Product", theme: "Theme", tags: "Tags",
  spend: "Spent", roas: "ROAS", cpa: "Cost/Result", cpm: "CPM",
  cpc: "CPC", frequency: "Frequency", cpmr: "CPMr",
  ctr: "Unique CTR", impressions: "Impressions", clicks: "Clicks",
  hook_rate: "Hook Rate", hold_rate: "Hold Rate",
  video_views: "Video Views", video_avg_play_time: "Avg Play Time",
  retention_p25: "Ret @25%", retention_p50: "Ret @50%",
  retention_p75: "Ret @75%", retention_p100: "Ret @100%",
  purchases: "Purchases", purchase_value: "Purchase Value",
  adds_to_cart: "Adds to Cart", cost_per_atc: "Cost/ATC",
  campaign: "Campaign", adset: "Ad Set",
  analysis_status: "Analysis", hook_verbal: "Hook said", hook_visual: "Hook shown",
  hook_text: "Hook text", video_length: "Length", pain_point: "Pain point", promise: "Promise",
};

export const NUMERIC_COLS = new Set([
  "spend", "roas", "cpa", "ctr", "impressions", "clicks", "purchases",
  "purchase_value", "cpm", "cpc", "frequency", "cpmr", "video_views",
  "hook_rate", "hold_rate", "video_avg_play_time", "adds_to_cart", "cost_per_atc",
  "retention_p25", "retention_p50", "retention_p75", "retention_p100",
]);

/** Columns hidden on mobile (< 640px) to keep table scannable. Keep: creative, roas, spend */
export const MOBILE_HIDDEN_COLS = new Set([
  "cpa", "cpm", "cpc", "frequency", "cpmr", "ctr", "hook_rate", "hold_rate",
  "impressions", "clicks", "purchases", "purchase_value", "video_views", "score",
  "video_avg_play_time", "adds_to_cart", "cost_per_atc", "grade",
  "retention_p25", "retention_p50", "retention_p75", "retention_p100",
  "tags", "type", "person", "style", "hook", "product", "theme",
  "campaign", "adset", "ad_status", "result_type",
  "hook_verbal", "hook_visual", "hook_text", "pain_point", "promise", "video_length",
]);

/**
 * Shared comparator for the creatives table's numeric/string columns.
 *
 * Resolves the data field via SORT_FIELD_MAP, then compares. Null/undefined
 * values (non-video or not-yet-backfilled creatives, e.g. retention_p25..p100)
 * always sort LAST regardless of direction — they are NOT treated as 0, which
 * would mislead a retention ranking. Numeric fields compare numerically;
 * everything else falls back to a locale string compare.
 */
export const compareCreativesBy = (
  a: any,
  b: any,
  sortKey: string,
  direction: "asc" | "desc",
) => {
  const field = SORT_FIELD_MAP[sortKey] || sortKey;
  const dir = direction === "asc" ? 1 : -1;
  const va = a[field], vb = b[field];
  if (va == null && vb == null) return 0;
  if (va == null) return 1;  // nulls last, regardless of direction
  if (vb == null) return -1; // nulls last, regardless of direction
  if (typeof va === "number" || !isNaN(Number(va))) return (Number(va) - Number(vb)) * dir;
  return String(va).localeCompare(String(vb)) * dir;
};

export const fmt = (v: number | null | undefined, prefix = "", suffix = "", decimals = 2) => {
  if (v === null || v === undefined) return "—";
  const n = Number(v);
  if (isNaN(n)) return "—";
  return `${prefix}${n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`;
};

// Data-driven cell configuration for CreativesTable
interface CellCfg {
  field: string;
  format?: { prefix?: string; suffix?: string; decimals?: number };
  truncate?: boolean;
}

export const CELL_CONFIG: Record<string, CellCfg> = {
  ad_status:   { field: "ad_status" },
  result_type: { field: "result_type" },
  campaign:    { field: "campaign_name", truncate: true },
  adset:       { field: "adset_name", truncate: true },
  spend:       { field: "spend", format: { prefix: "$" } },
  roas:        { field: "roas", format: { suffix: "x" } },
  cpa:         { field: "cpa", format: { prefix: "$" } },
  cpm:         { field: "cpm", format: { prefix: "$" } },
  cpc:         { field: "cpc", format: { prefix: "$" } },
  frequency:   { field: "frequency", format: { decimals: 1 } },
  cpmr:        { field: "_cpmr", format: { prefix: "$" } },
  ctr:         { field: "ctr", format: { suffix: "%" } },
  impressions: { field: "impressions", format: { decimals: 0 } },
  clicks:      { field: "clicks", format: { decimals: 0 } },
  hook_rate:   { field: "thumb_stop_rate", format: { suffix: "%" } },
  hold_rate:   { field: "hold_rate", format: { suffix: "%" } },
  video_views: { field: "video_views", format: { decimals: 0 } },
  video_avg_play_time: { field: "video_avg_play_time", format: { suffix: "s", decimals: 1 } },
  retention_p25:  { field: "retention_p25", format: { suffix: "%", decimals: 0 } },
  retention_p50:  { field: "retention_p50", format: { suffix: "%", decimals: 0 } },
  retention_p75:  { field: "retention_p75", format: { suffix: "%", decimals: 0 } },
  retention_p100: { field: "retention_p100", format: { suffix: "%", decimals: 0 } },
  purchases:      { field: "purchases", format: { decimals: 0 } },
  purchase_value: { field: "purchase_value", format: { prefix: "$" } },
  adds_to_cart:   { field: "adds_to_cart", format: { decimals: 0 } },
  cost_per_atc:   { field: "cost_per_add_to_cart", format: { prefix: "$" } },
};

// ─────────────────────────────────────────────────────────────────────────────
// Saved column preferences (localStorage) + one-time migrations.
//
// Visibility and order are stored as explicit key lists, so a changed
// `defaultVisible` never reaches users who already saved prefs. Each entry in
// COLUMN_PREF_MIGRATIONS runs once per browser (tracked by a version number)
// and edits the saved lists in place; everything else the user chose stays.
// ─────────────────────────────────────────────────────────────────────────────

export const COLUMN_VISIBLE_KEY = "creatives_visible_columns";
export const COLUMN_ORDER_KEY = "creatives_column_order";
export const COLUMN_PREFS_VERSION_KEY = "creatives_columns_prefs_version";

/** The naming-convention tag columns, in display order. */
export const NAMING_TAG_COLUMNS = ["type", "person", "style", "product", "hook", "theme"];

/**
 * Current prefs version. v2 = naming-convention tag columns shown + reordered.
 * v3 = the analysis columns exist: they join a saved order (so the column picker can switch
 * them on) and the status and length columns join a saved visible list.
 */
export const COLUMN_PREFS_VERSION = 3;

export interface ColumnPrefs {
  visible: string[] | null;
  order: string[] | null;
}

/**
 * Re-sequence `keys` inside `order` so they appear in `wanted` order while
 * occupying the same slots they already held. Keys missing from `order` are
 * appended at the end in `wanted` order.
 */
function reorderInPlace(order: string[], wanted: string[]): string[] {
  const wantedSet = new Set(wanted);
  const present = wanted.filter((k) => order.includes(k));
  const out: string[] = [];
  let i = 0;
  for (const k of order) {
    if (wantedSet.has(k)) out.push(present[i++]);
    else out.push(k);
  }
  for (const k of wanted) if (!out.includes(k)) out.push(k);
  return out;
}

/**
 * Apply every migration newer than `fromVersion` to saved prefs. Returns the
 * (possibly unchanged) prefs. Null lists mean "never saved" and stay null so
 * the new defaults apply.
 */
export function migrateColumnPrefs(prefs: ColumnPrefs, fromVersion: number): ColumnPrefs {
  let { visible, order } = prefs;
  if (fromVersion < 2) {
    if (visible) visible = [...new Set([...visible, ...NAMING_TAG_COLUMNS])];
    if (order) order = reorderInPlace(order, NAMING_TAG_COLUMNS);
  }
  if (fromVersion < 3) {
    if (visible) visible = [...new Set([...visible, "analysis_status", "video_length"])];
    if (order) order = [...order, ...ANALYSIS_COLUMNS.filter((k) => !order!.includes(k))];
  }
  return { visible, order };
}

function readList(key: string): string[] | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

/** Load saved column prefs, running (and persisting) any pending migration. */
export function loadColumnPrefs(): ColumnPrefs {
  const prefs: ColumnPrefs = { visible: readList(COLUMN_VISIBLE_KEY), order: readList(COLUMN_ORDER_KEY) };
  const fromVersion = Number(localStorage.getItem(COLUMN_PREFS_VERSION_KEY) || "1") || 1;
  if (fromVersion >= COLUMN_PREFS_VERSION) return prefs;
  const migrated = migrateColumnPrefs(prefs, fromVersion);
  if (migrated.visible) localStorage.setItem(COLUMN_VISIBLE_KEY, JSON.stringify(migrated.visible));
  if (migrated.order) localStorage.setItem(COLUMN_ORDER_KEY, JSON.stringify(migrated.order));
  localStorage.setItem(COLUMN_PREFS_VERSION_KEY, String(COLUMN_PREFS_VERSION));
  return migrated;
}
