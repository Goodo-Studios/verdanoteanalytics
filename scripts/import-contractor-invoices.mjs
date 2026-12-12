#!/usr/bin/env node
// Imports the contractor invoice history (PRD US-044) from the "Form Responses" tab of the
// "Contracts register" Google Sheet into Verdanote. See docs/contractor-invoices-import.md.
//
//   node scripts/import-contractor-invoices.mjs --input form-responses.json            (profile only)
//   node scripts/import-contractor-invoices.mjs --input form-responses.json --write    (writes)
//
// --input is the tab as the Google Sheets API returns it ({ "values": [[...header], [...row]] }).
// The script never reads or writes the sheet itself.
//
// Without --write it only prints the profile: row count, the Status values and what each becomes,
// rows that are skipped and values that could not be parsed. Row numbers and field names only;
// it never prints names, amounts or tax answers.
//
// With --write it sends the rows to import_contractor_invoices (service role) in batches. Rows
// already imported (same source_key) are skipped, so running it again adds nothing. It then
// checks that Verdanote holds exactly one row per imported sheet row.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or the VERDANOTE_NEW_SUPABASE_* names), passed in
// with `hq secrets exec`, never typed.
import { readFileSync } from "node:fs";
import { buildImport, profileReport } from "./import-contractor-invoices-lib.mjs";

const args = process.argv.slice(2);
const inputAt = args.indexOf("--input");
const input = inputAt >= 0 ? args[inputAt + 1] : null;
const write = args.includes("--write");
if (!input) {
  console.error("Usage: node scripts/import-contractor-invoices.mjs --input <form-responses.json> [--write]");
  process.exit(2);
}

const sheet = JSON.parse(readFileSync(input, "utf8"));
const values = Array.isArray(sheet) ? sheet : sheet.values;
if (!Array.isArray(values) || values.length < 1) {
  console.error("The input has no rows.");
  process.exit(2);
}

const result = buildImport(values);
console.log(profileReport(result));
if (result.unknownStatuses.length) {
  console.error("Stopping: the sheet has Status values the import does not know.");
  process.exit(1);
}
if (!write) {
  console.log("\nProfile only. Nothing was written. Add --write to import.");
  process.exit(0);
}

const url = process.env.SUPABASE_URL ?? process.env.VERDANOTE_NEW_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.VERDANOTE_NEW_SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed to write.");
  process.exit(2);
}
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

let inserted = 0;
let skipped = 0;
const BATCH = 100;
for (let i = 0; i < result.rows.length; i += BATCH) {
  const batch = result.rows.slice(i, i + BATCH).map((r) => {
    const copy = { ...r };
    delete copy.sheet_row;
    return copy;
  });
  const res = await fetch(`${url}/rest/v1/rpc/import_contractor_invoices`, { method: "POST", headers, body: JSON.stringify({ p_rows: batch }) });
  if (!res.ok) {
    console.error(`Batch starting at import row ${i + 1} failed: HTTP ${res.status}`);
    process.exit(1);
  }
  const out = await res.json();
  inserted += out.inserted;
  skipped += out.skipped;
}
console.log(`\nWritten: ${inserted} new, ${skipped} already imported.`);

const keys = new Set(result.rows.map((r) => r.source_key));
const countRes = await fetch(`${url}/rest/v1/contractor_invoices?select=source_key&source=eq.sheet&limit=5000`, { headers });
if (!countRes.ok) {
  console.error(`Could not count the imported rows: HTTP ${countRes.status}`);
  process.exit(1);
}
const stored = (await countRes.json()).map((r) => r.source_key);
const matched = stored.filter((k) => keys.has(k)).length;
console.log(`Verdanote holds ${stored.length} imported rows; ${matched} of the ${keys.size} rows in this import.`);
if (matched !== keys.size) {
  console.error("Some rows of this import are not in Verdanote.");
  process.exit(1);
}
