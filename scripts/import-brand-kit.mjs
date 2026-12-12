#!/usr/bin/env node
/**
 * Import an HQ brand-kit.json into Verdanote (Ad Studio US-003).
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/import-brand-kit.mjs \
 *     --kit <path/brand-kit.json> [--fonts-dir <dir>] [--logo-html <file>] [--account <ad account id>] \
 *     [--name <client name>] [--production] [--dry-run]
 *
 * What it does:
 *   1. Finds the Verdanote ad account for the client. With --account it uses that id. Otherwise it
 *      matches the kit's client name against ad_accounts.name; when that is not exactly one match it
 *      stops (exit 2) and prints the candidates instead of guessing.
 *   2. Uploads font files to brand-assets/<account>/fonts/: every .otf/.ttf/.woff/.woff2 in
 *      --fonts-dir, and for a family with no local file, the files linked in typography.font_sources.
 *      A file that cannot be downloaded is listed in the output, never skipped silently.
 *   3. Lists weights the brand uses (typography.scale) that have no file as missing_fonts. It does not
 *      substitute another weight.
 *   4. Uploads the logo to brand-assets/<account>/logo/: logo.svg from the kit, or the first <svg>
 *      with the kit's logo viewBox in --logo-html, or logo.img_url.
 *   5. Saves the brand_kits row (insert or replace).
 * Fixed paths and upserts make a second run change nothing: same files, same single row.
 *
 * Refuses the production project unless --production is passed.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const PROD_REF = "gwyxaqoaldnaavkjqquv";
const FONT_EXT = { ".otf": "font/otf", ".ttf": "font/ttf", ".woff": "font/woff", ".woff2": "font/woff2" };
const WEIGHT_WORDS = [
  [/hairline|thin/i, "100"], [/extra-?light|ultra-?light/i, "200"], [/light/i, "300"], [/medium/i, "500"],
  [/semi-?bold|demi-?bold/i, "600"], [/extra-?bold|ultra-?bold|heavy/i, "800"], [/black/i, "900"], [/bold/i, "700"],
  [/regular|normal|book|roman/i, "400"],
];

// ----------------------------------------------------------------- pure helpers (tested)

export function parseArgs(argv) {
  const out = { dryRun: false, production: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--production") out.production = true;
    else if (a.startsWith("--")) out[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = argv[++i];
  }
  return out;
}

/** "Gilroy, arial" -> "Gilroy"; "Mikado (MikadoLP on ...)" -> "Mikado". */
export function primaryFamily(css) {
  if (!css) return null;
  return String(css).split(",")[0].replace(/\(.*$/, "").replace(/["']/g, "").trim() || null;
}

/** CSS weight words and numbers to a number string; ranges stay ranges. */
export function normalizeWeight(w) {
  if (w == null) return "400";
  const s = String(w).trim().toLowerCase();
  if (/^\d{3}\s+\d{3}$/.test(s)) return s.replace(/\s+/, " ");
  if (s === "normal") return "400";
  if (s === "bold") return "700";
  const n = s.match(/\d{3}/);
  return n ? n[0] : "400";
}

/** Weight from a font file name: Gilroy-SemiBold.otf -> 600. Unknown -> null. */
export function weightFromFileName(name) {
  const stem = basename(name, extname(name)).replace(/italic/i, "");
  const num = stem.match(/(?:^|[-_ ])([1-9]00)(?:$|[-_ ])/);
  if (num) return num[1];
  for (const [re, w] of WEIGHT_WORDS) if (re.test(stem)) return w;
  return null;
}

/** Which kit family a file belongs to, by name prefix (GoudyStd-Heavyface -> Goudy). */
export function familyForFile(fileName, families) {
  const stem = basename(fileName, extname(fileName)).toLowerCase().replace(/[^a-z0-9]/g, "");
  const byLength = [...families].sort((a, b) => b.length - a.length);
  return byLength.find((f) => stem.startsWith(f.toLowerCase().replace(/[^a-z0-9]/g, ""))) ?? null;
}

/** Weights each family is used at in typography.scale. */
export function usedWeights(kit) {
  const used = new Map();
  for (const entry of Object.values(kit?.typography?.scale ?? {})) {
    const fam = primaryFamily(entry?.font);
    if (!fam) continue;
    const w = normalizeWeight(entry.weight);
    if (!used.has(fam)) used.set(fam, new Set());
    used.get(fam).add(w);
    // A note can name extra weights, e.g. "Gilroy 800 at 32 to 44px".
    for (const m of String(entry.note ?? "").matchAll(/\b([A-Z][A-Za-z]+)\s+([1-9]00)\b/g)) {
      if (!used.has(m[1])) used.set(m[1], new Set());
      used.get(m[1]).add(m[2]);
    }
  }
  return used;
}

function covers(fileWeight, w) {
  if (fileWeight.includes(" ")) {
    const [lo, hi] = fileWeight.split(" ").map(Number);
    return Number(w) >= lo && Number(w) <= hi;
  }
  return fileWeight === w;
}

/**
 * The file family a kit name refers to: the same name, or a file family that extends it
 * ("Mikado" in the scale, "MikadoLP" on the store CDN). Unchanged when nothing matches.
 */
export function aliasFamily(name, fileFamilies) {
  if (!name) return name;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const n = norm(name);
  const exact = fileFamilies.find((f) => norm(f) === n);
  if (exact) return exact;
  const ext = fileFamilies.filter((f) => norm(f).startsWith(n) || n.startsWith(norm(f)));
  return ext.length === 1 ? ext[0] : name;
}

/** Weights in use that no file covers. */
export function missingFonts(kit, fonts) {
  const out = [];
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

const COLOR_SKIP = new Set(["palette_by_frequency"]);
export function kitColors(kit) {
  const seen = new Set();
  const out = [];
  for (const [key, value] of Object.entries(kit?.colors ?? {})) {
    if (COLOR_SKIP.has(key) || typeof value !== "string") continue;
    const hex = value.trim().toLowerCase();
    if (!/^#[0-9a-f]{3,8}$/.test(hex) || seen.has(hex)) continue;
    seen.add(hex);
    out.push({ name: key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), hex });
  }
  return out;
}

/** The first <svg> in html whose viewBox matches. */
export function svgFromHtml(html, viewBox) {
  const svgs = String(html).match(/<svg\b[\s\S]*?<\/svg>/gi) ?? [];
  if (!viewBox) return svgs[0] ?? null;
  const vb = viewBox.replace(/\s+/g, " ").trim();
  return svgs.find((s) => (s.match(/viewBox="([^"]+)"/i)?.[1] ?? "").replace(/\s+/g, " ").trim() === vb) ?? null;
}

export function safeFileName(name) {
  return basename(name).replace(/\?.*$/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
}

// ----------------------------------------------------------------- IO

function client(url, key) {
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  return {
    async rest(path, init = {}) {
      const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, "Content-Type": "application/json", ...(init.headers ?? {}) } });
      const text = await res.text();
      if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${text.slice(0, 300)}`);
      return text ? JSON.parse(text) : null;
    },
    async upload(path, bytes, contentType) {
      const res = await fetch(`${url}/storage/v1/object/brand-assets/${path}`, {
        method: "POST",
        headers: { ...headers, "Content-Type": contentType, "x-upsert": "true" },
        body: bytes,
      });
      if (!res.ok) throw new Error(`upload ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    },
    async list(prefix) {
      const res = await fetch(`${url}/storage/v1/object/list/brand-assets`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefix, limit: 1000 }),
      });
      if (!res.ok) throw new Error(`list ${prefix}: ${res.status}`);
      return (await res.json()).map((o) => o.name);
    },
  };
}

async function download(src) {
  const url = src.startsWith("//") ? `https:${src}` : src;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get("content-type") ?? "" };
}

function listFontFiles(dir) {
  if (!dir) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFontFiles(p));
    else if (FONT_EXT[extname(name).toLowerCase()]) out.push(p);
  }
  return out.sort();
}

async function resolveAccount(api, args, clientName) {
  if (args.account) {
    const rows = await api.rest(`ad_accounts?select=id,name&id=eq.${encodeURIComponent(args.account)}`);
    if (rows.length !== 1) throw new Error(`No ad account with id ${args.account}`);
    return rows[0];
  }
  const rows = await api.rest(`ad_accounts?select=id,name&name=ilike.${encodeURIComponent(`*${clientName}*`)}&order=name`);
  const exact = rows.filter((r) => r.name.trim().toLowerCase() === clientName.trim().toLowerCase());
  if (exact.length === 1) return exact[0];
  if (rows.length === 1) return rows[0];
  console.error(`Cannot tell which ad account is "${clientName}". ${rows.length === 0 ? "No account name contains it." : "Candidates:"}`);
  for (const r of rows) console.error(`  ${r.id}  ${r.name}`);
  console.error("Run again with --account <id>.");
  process.exit(2);
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!args.kit) throw new Error("--kit <brand-kit.json> is required");
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  if (url.includes(PROD_REF) && !args.production) throw new Error("This is the production project. Pass --production to import there.");

  const kit = JSON.parse(readFileSync(args.kit, "utf8"));
  const clientName = args.name ?? kit.client ?? null;
  if (!clientName) throw new Error("The kit has no client name. Pass --name.");
  const api = client(url, key);
  const account = await resolveAccount(api, args, clientName);
  const acct = account.id;
  console.log(`Client "${clientName}" -> ad account ${acct} (${account.name})`);

  const display = primaryFamily(kit.typography?.display_font);
  const body = primaryFamily(kit.typography?.body_font);
  const sources = Array.isArray(kit.typography?.font_sources) ? kit.typography.font_sources : [];
  const families = [...new Set([display, body, ...sources.map((s) => primaryFamily(s.family)), ...usedWeights(kit).keys()].filter(Boolean))];
  const role = (fam) => (fam === display ? "display" : fam === body ? "body" : "other");

  const fonts = [];
  const problems = [];
  const local = listFontFiles(args.fontsDir);
  const byFamily = new Map();
  for (const file of local) {
    const fam = familyForFile(file, families);
    if (!fam) {
      problems.push(`Font file ${basename(file)} matches no family in the kit (${families.join(", ")}); not imported.`);
      continue;
    }
    if (!byFamily.has(fam)) byFamily.set(fam, []);
    byFamily.get(fam).push(file);
  }
  for (const [fam, files] of byFamily) {
    for (const file of files) {
      // A family with one file covers every weight; otherwise read the weight from the name.
      const weight = files.length === 1 ? "100 900" : weightFromFileName(file);
      if (!weight) {
        problems.push(`Cannot tell the weight of ${basename(file)}; not imported.`);
        continue;
      }
      const name = safeFileName(file);
      const path = `${acct}/fonts/${name}`;
      if (!args.dryRun) await api.upload(path, readFileSync(file), FONT_EXT[extname(file).toLowerCase()]);
      fonts.push({ family: fam, role: role(fam), weight, style: /italic/i.test(name) ? "italic" : "normal", storage_path: path, file_name: name });
    }
  }
  for (const s of sources) {
    const fam = primaryFamily(s.family);
    if (!fam || byFamily.has(fam)) continue; // local files win
    const name = safeFileName(s.src ?? "");
    const ext = extname(name).toLowerCase();
    if (!FONT_EXT[ext]) {
      problems.push(`Linked font for ${fam} ${s.weight} has no font file type (${s.src}); not imported.`);
      continue;
    }
    try {
      const { bytes } = args.dryRun ? { bytes: null } : await download(s.src);
      const path = `${acct}/fonts/${name}`;
      if (!args.dryRun) await api.upload(path, bytes, FONT_EXT[ext]);
      fonts.push({ family: fam, role: role(fam), weight: normalizeWeight(s.weight), style: s.style === "italic" ? "italic" : "normal", storage_path: path, file_name: name });
    } catch (e) {
      problems.push(`Could not download ${fam} ${s.weight} from ${s.src}: ${e.message}`);
    }
  }
  // Roles by file family, so a display font named "Mikado" in the kit marks the MikadoLP files.
  const fileFamilies = [...new Set(fonts.map((f) => f.family))];
  const displayFile = aliasFamily(display, fileFamilies);
  const bodyFile = aliasFamily(body, fileFamilies);
  for (const f of fonts) f.role = f.family === displayFile ? "display" : f.family === bodyFile ? "body" : "other";
  const missing = missingFonts(kit, fonts);

  let logoPath = null;
  try {
    let svg = kit.logo?.svg ?? null;
    if (!svg && args.logoHtml) svg = svgFromHtml(readFileSync(args.logoHtml, "utf8"), kit.logo?.viewBox);
    if (svg) {
      logoPath = `${acct}/logo/logo.svg`;
      if (!svg.includes("xmlns=")) svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
      if (!args.dryRun) await api.upload(logoPath, new TextEncoder().encode(svg), "image/svg+xml");
    } else if (kit.logo?.img_url) {
      const ext = extname(safeFileName(kit.logo.img_url)).toLowerCase() || ".png";
      const type = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" }[ext];
      if (!type) throw new Error(`unsupported logo type ${ext}`);
      logoPath = `${acct}/logo/logo${ext}`;
      if (!args.dryRun) await api.upload(logoPath, (await download(kit.logo.img_url)).bytes, type);
    } else {
      problems.push("No logo in the kit (no svg, no img_url) and none found in --logo-html.");
    }
  } catch (e) {
    problems.push(`Logo not imported: ${e.message}`);
    logoPath = null;
  }

  const row = {
    account_id: acct,
    colors: kitColors(kit),
    fonts,
    missing_fonts: missing,
    logo_path: logoPath,
    buttons: kit.buttons && typeof kit.buttons === "object" ? kit.buttons : {},
    source: "extractor",
    source_ref: basename(args.kit) + (kit.extracted_at ? ` (${kit.extracted_at})` : ""),
  };
  if (!args.dryRun) {
    await api.rest("brand_kits?on_conflict=account_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(row),
    });
  }

  console.log(`\nFonts imported (${fonts.length}):`);
  for (const f of fonts) console.log(`  ${f.family} ${f.weight} ${f.style}  ${f.storage_path}`);
  console.log(`\nMissing font weights (${missing.length}):`);
  for (const m of missing) console.log(`  ${m.family} ${m.weight}: ${m.note}`);
  console.log(`\nLogo: ${logoPath ?? "none"}`);
  console.log(`Colors: ${row.colors.length}`);
  if (problems.length) {
    console.log(`\nNot imported (${problems.length}):`);
    for (const p of problems) console.log(`  ${p}`);
  }
  if (!args.dryRun) {
    const files = await api.list(`${acct}/fonts/`);
    const rows = await api.rest(`brand_kits?select=account_id&account_id=eq.${encodeURIComponent(acct)}`);
    console.log(`\nCheck: ${rows.length} brand_kits row, ${files.length} font files in brand-assets/${acct}/fonts/`);
  }
  return { account: acct, fonts, missing, logoPath, problems };
}

// pathToFileURL encodes spaces and other characters the same way import.meta.url does.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
