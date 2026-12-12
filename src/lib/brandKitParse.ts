/**
 * Reading brand kit inputs in the browser (US-007): font file names and the HQ extractor's
 * brand-kit.json. The same rules as scripts/import-brand-kit.mjs, which runs in Node; the test
 * src/test/brandKitParse.test.ts runs both on the same cases so they cannot drift apart.
 */
import type { BrandColor, BrandFont, MissingBrandFont } from "@/lib/brandKits";

export const FONT_TYPES: Record<string, string> = { ".otf": "font/otf", ".ttf": "font/ttf", ".woff": "font/woff", ".woff2": "font/woff2" };
export const LOGO_TYPES: Record<string, string> = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;

const WEIGHT_WORDS: [RegExp, string][] = [
  [/hairline|thin/i, "100"], [/extra-?light|ultra-?light/i, "200"], [/light/i, "300"], [/medium/i, "500"],
  [/semi-?bold|demi-?bold/i, "600"], [/extra-?bold|ultra-?bold|heavy/i, "800"], [/black/i, "900"], [/bold/i, "700"],
  [/regular|normal|book|roman/i, "400"],
];

export function extOf(name: string): string {
  const m = name.toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : "";
}

function stemOf(name: string): string {
  return name.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
}

export function safeFileName(name: string): string {
  return name.replace(/^.*[\\/]/, "").replace(/\?.*$/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
}

/** Weight from a font file name: Gilroy-SemiBold.otf -> 600. Unknown -> null. */
export function weightFromFileName(name: string): string | null {
  const stem = stemOf(name).replace(/italic/i, "");
  const num = stem.match(/(?:^|[-_ ])([1-9]00)(?:$|[-_ ])/);
  if (num) return num[1];
  for (const [re, w] of WEIGHT_WORDS) if (re.test(stem)) return w;
  return null;
}

/** A family guess from a font file name: "Gilroy-SemiBold.otf" -> "Gilroy". */
export function familyFromFileName(name: string): string {
  const stem = stemOf(name);
  return stem.split(/[-_ ]/)[0].replace(/(Std|Pro|LP)$/, "") || stem;
}

export function primaryFamily(css: unknown): string | null {
  if (!css) return null;
  return String(css).split(",")[0].replace(/\(.*$/, "").replace(/["']/g, "").trim() || null;
}

export function normalizeWeight(w: unknown): string {
  if (w == null) return "400";
  const s = String(w).trim().toLowerCase();
  if (/^\d{3}\s+\d{3}$/.test(s)) return s.replace(/\s+/, " ");
  if (s === "normal") return "400";
  if (s === "bold") return "700";
  return s.match(/\d{3}/)?.[0] ?? "400";
}

export function aliasFamily(name: string, fileFamilies: string[]): string {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const n = norm(name);
  const exact = fileFamilies.find((f) => norm(f) === n);
  if (exact) return exact;
  const ext = fileFamilies.filter((f) => norm(f).startsWith(n) || n.startsWith(norm(f)));
  return ext.length === 1 ? ext[0] : name;
}

interface KitJson {
  colors?: Record<string, unknown>;
  typography?: { display_font?: string; body_font?: string; scale?: Record<string, { font?: string; weight?: unknown; note?: string }> };
  buttons?: Record<string, Record<string, string>>;
  logo?: { svg?: string | null };
}

export function usedWeights(kit: KitJson): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  for (const entry of Object.values(kit?.typography?.scale ?? {})) {
    const fam = primaryFamily(entry?.font);
    if (!fam) continue;
    if (!used.has(fam)) used.set(fam, new Set());
    used.get(fam)!.add(normalizeWeight(entry.weight));
    for (const m of String(entry.note ?? "").matchAll(/\b([A-Z][A-Za-z]+)\s+([1-9]00)\b/g)) {
      if (!used.has(m[1])) used.set(m[1], new Set());
      used.get(m[1])!.add(m[2]);
    }
  }
  return used;
}

function covers(fileWeight: string, w: string): boolean {
  if (fileWeight.includes(" ")) {
    const [lo, hi] = fileWeight.split(" ").map(Number);
    return Number(w) >= lo && Number(w) <= hi;
  }
  return fileWeight === w;
}

export function missingFonts(kit: KitJson, fonts: Pick<BrandFont, "family" | "weight">[]): MissingBrandFont[] {
  const out: MissingBrandFont[] = [];
  const fileFamilies = [...new Set(fonts.map((f) => f.family))];
  for (const [kitFamily, weights] of usedWeights(kit)) {
    const family = aliasFamily(kitFamily, fileFamilies);
    const files = fonts.filter((f) => f.family === family);
    for (const w of [...weights].sort()) {
      if (!files.some((f) => covers(f.weight, w))) {
        out.push({ family, weight: w, note: files.length ? `No ${family} ${w} file saved; not substituted.` : `No ${family} file saved.` });
      }
    }
  }
  return out;
}

export function kitColors(kit: KitJson): BrandColor[] {
  const seen = new Set<string>();
  const out: BrandColor[] = [];
  for (const [key, value] of Object.entries(kit?.colors ?? {})) {
    if (key === "palette_by_frequency" || typeof value !== "string") continue;
    const hex = value.trim().toLowerCase();
    if (!/^#[0-9a-f]{3,8}$/.test(hex) || seen.has(hex)) continue;
    seen.add(hex);
    out.push({ name: key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), hex });
  }
  return out;
}

/** What an uploaded brand-kit.json fills in: colors, buttons, display/body names, an inline logo svg. */
export function parseKitJson(text: string): { colors: BrandColor[]; buttons: Record<string, Record<string, string>>; display: string | null; body: string | null; logoSvg: string | null; kit: KitJson } {
  let kit: KitJson;
  try {
    kit = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON. Upload the brand-kit.json the HQ extractor wrote.");
  }
  if (!kit || typeof kit !== "object" || (!kit.colors && !kit.typography)) {
    throw new Error("That JSON has no colors or typography. Upload the brand-kit.json the HQ extractor wrote.");
  }
  return {
    colors: kitColors(kit),
    buttons: kit.buttons && typeof kit.buttons === "object" ? kit.buttons : {},
    display: primaryFamily(kit.typography?.display_font),
    body: primaryFamily(kit.typography?.body_font),
    logoSvg: typeof kit.logo?.svg === "string" && kit.logo.svg.includes("<svg") ? kit.logo.svg : null,
    kit,
  };
}

/** A refusal message for a file that is not an allowed font, or null when it is fine. */
export function fontFileProblem(file: { name: string; size: number }): string | null {
  if (!FONT_TYPES[extOf(file.name)]) return `${file.name} is not a font file. Upload .woff2, .woff, .otf or .ttf.`;
  if (file.size > MAX_ASSET_BYTES) return `${file.name} is larger than 20 MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}

export function logoFileProblem(file: { name: string; size: number }): string | null {
  if (!LOGO_TYPES[extOf(file.name)]) return `${file.name} is not a logo file. Upload .svg, .png, .jpg or .webp.`;
  if (file.size > MAX_ASSET_BYTES) return `${file.name} is larger than 20 MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}
