// US-003: the "Whitelisted Creators" import (scripts/import-creator-tracking-lib.mjs). All data made up.
import test from "node:test";
import assert from "node:assert/strict";
import { importKey, insertStatement, mapHeaders, parseDate, pickOption, whitelistRows, PAYMENTS } from "./import-creator-tracking-lib.mjs";

// The tab's real header row, trailing spaces and all, with the unlabeled notes column after "payment".
const HEADER = ["Brand", "Creator ", "Creator Email ", "Contract Link ", "Link to Content ", "Ad Code ", "Date of whitelist ", "Contract Start Date  ", "Contract Stage", "Gusto Status ", "Payment Terms ", "Whitelist end date", "Follow up on: ", "payment"];
const FULL = ["Acme ", "Test Creator ", "Test@Example.test", "Test X Goodo Whitelisting Contract.pdf", "https://www.instagram.com/reel/abc/ ", "adcode-ABC ", "11/13/2026", "11/12/2026", "Contracted ", "Sent to tottax ", "$150/month ", "12/13/2026", "12/10/2026", "Approved", "Renewal confirmed on 12/9/2026 "];
const PARTIAL = ["Acme ", "Second Creator ", "second@example.test", "", "", "", "", "", "Contract Stage", "Gusto Status ", "$150/month ", "", "", "payment"];
const BLANK = ["Beta ", "", "", "", "", "", "", "", "Contract Stage", "Gusto Status ", "", "", "", "payment"];
const EMPTY = ["", "", "", "", "", "", "", "", "Contract Stage", "Gusto Status ", "", "", "", "payment"];
const clients = new Map([["acme", "acme"], ["beta", "beta-co"]]);

test("maps the tab's headers by name, and the unlabeled last column to renewal notes", () => {
  const cols = mapHeaders(HEADER);
  assert.equal(cols.brand, 0);
  assert.equal(cols.whitelist_start, 6);
  assert.equal(cols.follow_up_on, 12);
  assert.equal(cols.payment, 13);
  assert.equal(cols.renewal_notes, 14);
  assert.throws(() => mapHeaders(["Nope"]), /Brand/);
});

test("reads the sheet's dates and dropdowns", () => {
  assert.equal(parseDate("11/13/2026"), "2026-11-13");
  assert.equal(parseDate("2026-02-30"), null);
  assert.equal(parseDate("soon"), null);
  assert.equal(pickOption("Contracted ", ["Contracted"]), "Contracted");
  assert.equal(pickOption("payment", PAYMENTS), null, "an unset dropdown shows its header, which is not a value");
});

test("turns a full row into a whitelisting row, with the contract chip's link", () => {
  const links = [[], [null, null, null, "https://drive.google.com/file/d/xyz/view"]];
  const { rows, skipped } = whitelistRows([HEADER, FULL, PARTIAL, BLANK, EMPTY], { links, clients });
  assert.equal(rows.length, 2);
  assert.deepEqual(skipped, { noCreator: 2, unknownBrand: [], duplicates: 0 });
  assert.deepEqual(rows[0], {
    client_slug: "acme", creator_name: "Test Creator", creator_email: "test@example.test",
    contract_link: "https://drive.google.com/file/d/xyz/view", content_link: "https://www.instagram.com/reel/abc/", ad_code: "adcode-ABC",
    whitelist_start: "2026-11-13", whitelist_end: "2026-12-13", follow_up_on: "2026-12-10", contract_start: "2026-11-12",
    contract_stage: "Contracted", gusto_status: "Sent to tottax", payment_terms: "$150/month", payment: "Approved",
    renewal_notes: "Renewal confirmed on 12/9/2026", import_key: "whitelisted-creators|acme|test@example.test|adcode-ABC",
  });
  assert.equal(rows[1].contract_stage, null);
  assert.equal(rows[1].gusto_status, null);
  assert.equal(rows[1].payment, null);
  assert.equal(rows[1].payment_terms, "$150/month");
  assert.equal(rows[1].contract_link, null);
});

test("keeps the typed contract text when there is no chip, and reports unknown brands", () => {
  const { rows, skipped } = whitelistRows([HEADER, FULL, ["Gamma", "Someone", "", "", "", "", "", "", "", "", "", "", "", ""]], { clients });
  assert.equal(rows[0].contract_link, "Test X Goodo Whitelisting Contract.pdf");
  assert.deepEqual(skipped.unknownBrand, ["Gamma"]);
});

test("the same sheet row always has the same key, and a repeated line is one row", () => {
  const a = whitelistRows([HEADER, FULL], { clients }).rows[0];
  const b = whitelistRows([HEADER, FULL, FULL], { clients });
  assert.equal(b.rows.length, 1);
  assert.equal(b.skipped.duplicates, 1);
  assert.equal(importKey("acme", a), b.rows[0].import_key);
  const other = whitelistRows([HEADER, [...FULL.slice(0, 5), "adcode-OTHER", ...FULL.slice(6)]], { clients }).rows[0];
  assert.notEqual(other.import_key, a.import_key, "a second ad for the same creator is its own row");
});

test("the insert skips keys already there and links the creator by email", () => {
  const { rows } = whitelistRows([HEADER, FULL, PARTIAL], { clients });
  const { sql, params } = insertStatement(rows);
  assert.match(sql, /ON CONFLICT \(import_key\) DO NOTHING/);
  assert.match(sql, /dashboard_creators c WHERE v\.creator_email IS NOT NULL AND lower\(btrim\(c\.email\)\) = v\.creator_email/);
  assert.equal(params.length, rows.length * 16);
  for (const c of ["whitelist_start", "whitelist_end", "follow_up_on", "contract_start"]) assert.match(sql, new RegExp(`v\\.${c}::date`), `${c} is cast to date`);
  assert.doesNotMatch(sql, /v\.creator_name::date/);
  assert.equal(params[15], rows[0].import_key);
});
