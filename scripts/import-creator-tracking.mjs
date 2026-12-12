#!/usr/bin/env node
// US-003: import Ellie's "Whitelisted Creators" tab (Google Sheet "Creator Production Tracking -
// 2026", 1xF6EHYlCJiRoSgdBewushUxLWjZ8nrYVcJoUhUdjCno) into creator_whitelisting.
//
// The script never touches the sheet. Export the tab first (read only) to a JSON file:
//   { "values": [[...header...], [...row...], ...], "links": [[...], ...] }
// where values is the tab's A1:Z grid (spreadsheets.values.get) and links[i][j] is the URL behind
// cell (i, j) when it is a smart chip or hyperlink (spreadsheets.get with chipRuns / hyperlink).
// The contract cells are Drive file chips, so their links are what gets stored.
//
// Safe to run twice: every row carries an import key (client, creator, ad) and the insert skips
// keys already there, so a second run adds nothing and never overwrites edits made in Verdanote.
// Brands are matched to clients by name or slug; rows with no creator are skipped. Only counts are
// printed, never creator details.
//
// Needs the `pg` package (not an app dependency):  npm install --no-save pg
// Usage (password injected, never printed):
//   hq secrets exec --company goodo-studios --only VERDANOTE_DB_PASSWORD -- \
//     node scripts/import-creator-tracking.mjs --tab whitelisting --file whitelisted.json [--apply]
// Without --apply it only reports what it would add. PGHOST / PGUSER override the pooler address.
import fs from "node:fs";
import { insertStatement, whitelistRows } from "./import-creator-tracking-lib.mjs";

const REF = "gwyxaqoaldnaavkjqquv";
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const fail = (msg) => { console.error(msg); process.exit(2); };

const tab = opt("--tab") ?? "whitelisting";
if (tab !== "whitelisting") fail(`Only --tab whitelisting is supported (the monthly history import, US-002, waits for Ellie's sign-off).`);
const file = opt("--file");
if (!file) fail("Pass --file <export.json>.");
const apply = args.includes("--apply");
const password = process.env.VERDANOTE_DB_PASSWORD;
if (!password) fail("Set VERDANOTE_DB_PASSWORD (hq secrets exec).");

const exported = JSON.parse(fs.readFileSync(file, "utf8"));
if (!Array.isArray(exported.values)) fail("The export has no values grid.");

let pg;
try {
  pg = (await import("pg")).default;
} catch {
  fail("The pg package is missing. Run: npm install --no-save pg");
}
const client = new pg.Client({
  host: process.env.PGHOST ?? "aws-1-us-east-2.pooler.supabase.com",
  port: Number(process.env.PGPORT ?? 5432),
  user: process.env.PGUSER ?? `postgres.${REF}`,
  password,
  database: "postgres",
  ssl: { rejectUnauthorized: false },
});
await client.connect();
try {
  const { rows: clientRows } = await client.query("SELECT slug, name FROM public.clients");
  const clients = new Map();
  for (const c of clientRows) {
    clients.set(String(c.slug).toLowerCase(), c.slug);
    if (c.name) clients.set(String(c.name).trim().toLowerCase(), c.slug);
  }
  const { rows, skipped } = whitelistRows(exported.values, { links: exported.links ?? [], clients });
  const { rows: existing } = await client.query("SELECT import_key FROM public.creator_whitelisting WHERE import_key = ANY($1)", [rows.map((r) => r.import_key)]);
  const have = new Set(existing.map((r) => r.import_key));
  const fresh = rows.filter((r) => !have.has(r.import_key));
  console.log(`Sheet rows with a creator: ${rows.length + skipped.duplicates}; already imported: ${rows.length - fresh.length}; new: ${fresh.length}; skipped with no creator: ${skipped.noCreator}; duplicate lines: ${skipped.duplicates}; unknown brands: ${skipped.unknownBrand.length ? [...new Set(skipped.unknownBrand)].join(", ") : "none"}.`);
  if (!apply) {
    console.log("Dry run: nothing written. Add --apply to import.");
  } else if (fresh.length) {
    await client.query("BEGIN");
    try {
      const { sql, params } = insertStatement(fresh);
      const res = await client.query(sql, params);
      await client.query("COMMIT");
      console.log(`Imported ${res.rowCount} rows into creator_whitelisting.`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  } else {
    console.log("Nothing new to import.");
  }
} finally {
  await client.end();
}
