// Tests for the contractor invoice history import (US-044). Made-up rows only.
//   node --test scripts/import-contractor-invoices.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildImport, parseMoney, parseTimestamp, profileReport, repeatKey, splitLinks } from "./import-contractor-invoices-lib.mjs";

const HEADER = [
  "Status", "Timestamp", "Legal Name", "Role", "Signed Contract", "Working under SSN or Legal Entity (like LLC)",
  "State of work and residence (or country, if outside of US)", "Contract Month", "Expense Category", "Total amount due",
  "Payment terms (these are outlined in the contract you signed with Goodo)", "Date of work", "Client name your work is related to:",
  "# of Hours", "(Optional) Reimbursement needed? Note reimbursements should be agreed upon in advance.",
  "(Optional) Reimbursement receipt. Note: required for any reimbursements.",
  "Date invoice is due to be paid (based on work completed and payment terms in your contract).",
  "Invoice number (note this is your invoice number and should be unique for each invoice)", "Invoice upload (not required but recommended)",
  "Total reimbursement amount", "Column 17", "Column 1", "Invoice upload",
];

const row = (o) => {
  const r = Array(HEADER.length).fill("");
  for (const [k, v] of Object.entries(o)) r[Number(k)] = v;
  return r;
};

const SAMPLE = [
  HEADER,
  row({ 0: "Paid", 1: "3/8/2026", 2: "Pat Example ", 5: "TAX-SECRET-1", 9: "$1,000", 17: "12", 22: "https://drive.google.com/open?id=a1" }),
  row({ 0: "", 1: "10/14/2026 13:05:09", 2: "pat  example", 9: "300$", 17: "#12", 14: "Yes", 19: "40", 15: "https://drive.google.com/open?id=r1, https://drive.google.com/open?id=r2" }),
  row({ 0: "Rejected", 1: "4/1/2026", 2: "Other Person", 9: "March 26 - April 13 | $1815", 17: "12", 19: "n/a", 20: "Duplicate" }),
  row({}),
  row({ 0: "Approved", 1: "not a date", 2: "Third Person", 9: "550 USD" }),
  row({ 0: "Approved", 1: "not a date", 2: "Third Person", 9: "550 USD" }),
];

test("money answers become numbers or stay text", () => {
  assert.deepEqual(parseMoney("$1,000"), { value: 1000, ok: true });
  assert.deepEqual(parseMoney("1815 usd"), { value: 1815, ok: true });
  assert.deepEqual(parseMoney("300$"), { value: 300, ok: true });
  assert.deepEqual(parseMoney("$300USD"), { value: 300, ok: true });
  assert.deepEqual(parseMoney("N/A"), { value: null, ok: true });
  assert.deepEqual(parseMoney(""), { value: null, ok: true });
  assert.equal(parseMoney("March 26 - April 13 | $1815").ok, false);
});

test("timestamps are read in the sheet's Denver time; a bare date is noon", () => {
  assert.equal(parseTimestamp("3/7/2026"), "2026-03-07T19:00:00.000Z");
  // Daylight time starts in Denver on 8 March 2026, so noon that day is 18:00 UTC.
  assert.equal(parseTimestamp("3/8/2026"), "2026-03-08T18:00:00.000Z");
  assert.equal(parseTimestamp("10/14/2026 13:05:09"), "2026-10-14T19:05:09.000Z");
  assert.equal(parseTimestamp("12/1/2026 9:00:00"), "2026-12-01T16:00:00.000Z");
  assert.equal(parseTimestamp("2/30/2026"), null);
  assert.equal(parseTimestamp("soon"), null);
});

test("links are split and only http(s) kept", () => {
  assert.deepEqual(splitLinks("https://a.example/1, https://a.example/2"), ["https://a.example/1", "https://a.example/2"]);
  assert.deepEqual(splitLinks("see email"), []);
});

test("repeat keys ignore case, spacing and #", () => {
  assert.equal(repeatKey("Pat Example", "#12"), repeatKey(" pat  example ", "12"));
  assert.equal(repeatKey("Pat", ""), null);
});

test("every row maps with its status and timestamp, blanks are skipped", () => {
  const r = buildImport(SAMPLE);
  assert.equal(r.dataRows, 6);
  assert.equal(r.rows.length, 5);
  assert.deepEqual(r.skips, [{ sheetRow: 5, reason: "blank row" }]);
  assert.deepEqual(r.rows.map((x) => x.status), ["paid", "submitted", "rejected", "approved", "approved"]);
  const first = r.rows[0];
  assert.equal(first.legal_name, "Pat Example");
  assert.equal(first.submitted_at, "2026-03-08T18:00:00.000Z");
  assert.equal(first.tax_status, "TAX-SECRET-1");
  assert.deepEqual(first.invoice_links, ["https://drive.google.com/open?id=a1"]);
  const second = r.rows[1];
  assert.equal(second.reimbursement_needed, true);
  assert.equal(second.reimbursement_amount, 40);
  assert.equal(second.receipt_links.length, 2);
  const third = r.rows[2];
  assert.equal(third.amount_due, null);
  assert.equal(third.amount_due_text, "March 26 - April 13 | $1815");
  assert.match(third.staff_notes, /Sheet note: Duplicate/);
});

test("repeated invoice numbers in history are flagged, not dropped", () => {
  const r = buildImport(SAMPLE);
  assert.equal(r.repeatedRows, 2);
  assert.equal(r.rows.filter((x) => x.invoice_number?.replace("#", "") === "12").length, 3);
});

test("source keys are stable, unique, and do not depend on the status", () => {
  const a = buildImport(SAMPLE).rows.map((x) => x.source_key);
  assert.equal(new Set(a).size, a.length);
  assert.ok(a[4].endsWith("#2"));
  const changed = SAMPLE.map((r, i) => (i === 1 ? ["Approved", ...r.slice(1)] : r));
  assert.deepEqual(buildImport(changed).rows.map((x) => x.source_key), a);
});

test("the profile lists counts, rows and fields but no personal data", () => {
  const text = profileReport(buildImport(SAMPLE));
  assert.match(text, /Rows to import: 5/);
  assert.match(text, /Paid: 1 -> paid/);
  assert.match(text, /\(blank\): 1 -> submitted/);
  assert.match(text, /row 7: timestamp/);
  for (const secret of ["Pat", "TAX-SECRET-1", "1815", "Third Person", "drive.google"]) assert.ok(!text.includes(secret), secret);
});

test("a row with answers but no name is imported under a marker, not dropped", () => {
  const r = buildImport([HEADER, row({ 1: "3/7/2026", 5: "SSN", 9: "100" })]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].legal_name, "(No name given)");
  assert.equal(r.problems[0].sheetRow, 2);
});

test("an unknown Status stops the import", () => {
  const r = buildImport([HEADER, row({ 0: "On hold", 1: "3/8/2026", 2: "Pat" })]);
  assert.deepEqual(r.unknownStatuses, ["On hold"]);
  assert.equal(r.rows.length, 0);
});

test("a tab without the expected columns is refused", () => {
  assert.throws(() => buildImport([["Name", "Amount"]]), /missing columns/);
});
