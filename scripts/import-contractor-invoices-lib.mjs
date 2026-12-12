// Pure helpers for scripts/import-contractor-invoices.mjs (PRD US-044): turn the "Form Responses"
// tab of the "Contracts register" Google Sheet into rows for import_contractor_invoices
// (migration 20261212052932), and describe the tab without printing anyone's personal data.
import { createHash } from "node:crypto";

/** The legal name given to a sheet row that has answers but no name. */
export const NO_NAME = "(No name given)";

/** The sheet's own Status values and what each becomes in Verdanote. A blank Status was never reviewed. */
export const STATUS_MAP = {
  "": "submitted",
  submitted: "submitted",
  "under contract": "submitted",
  approved: "approved",
  "ready to pay": "ready_to_pay",
  paid: "paid",
  rejected: "rejected",
};

/** Google Form timestamps are written in the sheet's time zone. */
export const SHEET_TIME_ZONE = "America/Denver";

const clean = (v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());
const lower = (v) => clean(v).toLowerCase();

/** Finds each column by the start of its header, so a moved column still maps. */
export function columnIndex(header) {
  const h = header.map((x) => lower(x));
  const find = (prefix) => h.findIndex((x) => x.startsWith(prefix));
  const all = (prefix) => h.map((x, i) => (x.startsWith(prefix) ? i : -1)).filter((i) => i >= 0);
  const idx = {
    status: find("status"),
    timestamp: find("timestamp"),
    legalName: find("legal name"),
    role: find("role"),
    signedContract: find("signed contract"),
    tax: find("working under ssn"),
    state: find("state of work"),
    contractMonth: find("contract month"),
    expenseCategory: find("expense category"),
    amountDue: find("total amount due"),
    paymentTerms: find("payment terms"),
    workDate: find("date of work"),
    client: find("client name"),
    hours: find("# of hours"),
    reimbursementNeeded: find("(optional) reimbursement needed"),
    receipt: find("(optional) reimbursement receipt"),
    dueDate: find("date invoice is due"),
    invoiceNumber: find("invoice number"),
    uploads: all("invoice upload"),
    reimbursementAmount: find("total reimbursement amount"),
    notes: [find("column 17"), find("column 1")].filter((i, n, a) => i >= 0 && a.indexOf(i) === n),
  };
  const missing = Object.entries(idx).filter(([k, v]) => k !== "notes" && (Array.isArray(v) ? v.length === 0 : v < 0)).map(([k]) => k);
  return { idx, missing };
}

/** A money answer as a number, or null when it is not a plain amount ("1815 usd" and "300$" are fine). */
export function parseMoney(raw) {
  const s = clean(raw);
  if (!s) return { value: null, ok: true };
  if (/^(n\/?a|none|-)$/i.test(s)) return { value: null, ok: true };
  const stripped = s.replace(/usd/gi, "").replace(/[$,\s]/g, "");
  if (/^\d+(\.\d{1,2})?$/.test(stripped)) return { value: Math.round(Number(stripped) * 100) / 100, ok: true };
  return { value: null, ok: false };
}

function zoneOffsetMinutes(utcMs, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(utcMs)).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return (asUtc - utcMs) / 60000;
}

/**
 * The sheet timestamp ("3/8/2026" or "10/14/2026 13:05:09", sheet time zone) as an ISO time.
 * A date with no time is taken as noon that day, so the date never moves. Null when it does not parse.
 */
export function parseTimestamp(raw, timeZone = SHEET_TIME_ZONE) {
  const m = clean(raw).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  const [, mo, d, y, h, mi, s] = m.map((x) => (x === undefined ? undefined : Number(x)));
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const wall = Date.UTC(y, mo - 1, d, h ?? 12, mi ?? 0, s ?? 0);
  let utc = wall - zoneOffsetMinutes(wall, timeZone) * 60000;
  utc = wall - zoneOffsetMinutes(utc, timeZone) * 60000;
  const check = new Date(wall);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return new Date(utc).toISOString();
}

export const splitLinks = (raw) =>
  clean(raw).split(/[,\s]+/).map((x) => x.trim()).filter((x) => /^https?:\/\/\S+$/i.test(x));

/** The repeat key: legal name (case and spacing ignored) and invoice number (case, spaces and # ignored). Matches the database. */
export function repeatKey(name, number) {
  const n = lower(number).replace(/[\s#]+/g, "");
  if (!n) return null;
  return `${lower(name).replace(/\s+/g, " ")}|${n}`;
}

/**
 * The stable key of one sheet row: a hash of what the contractor sent (timestamp, legal name, amount,
 * invoice number and upload links). Status and staff notes are left out so a status changed in the
 * sheet later does not make the row look new. Two identical rows get #2, #3 in sheet order.
 */
function baseKey(cells) {
  return createHash("sha256").update(JSON.stringify(cells)).digest("hex").slice(0, 32);
}

const cell = (row, i) => (i >= 0 && i < row.length ? clean(row[i]) : "");

/**
 * Turns the tab (header plus rows, as the Sheets API returns them) into import rows.
 * Returns { rows, skips, problems, statusCounts, unknownStatuses, repeatedRows }.
 * skips and problems name sheet row numbers and the field only, never a value.
 */
export function buildImport(values) {
  const [header = [], ...data] = values;
  const { idx, missing } = columnIndex(header);
  if (missing.length) throw new Error(`The tab is missing columns: ${missing.join(", ")}`);
  const rows = [];
  const skips = [];
  const problems = [];
  const statusCounts = {};
  const unknownStatuses = new Set();
  const seen = new Map();

  data.forEach((row, n) => {
    const sheetRow = n + 2;
    if (!row.some((c) => clean(c) !== "")) {
      skips.push({ sheetRow, reason: "blank row" });
      return;
    }
    // A row with answers but no name is still an invoice: it comes in under NO_NAME for staff to sort out.
    const legalName = cell(row, idx.legalName) || NO_NAME;
    if (legalName === NO_NAME) problems.push({ sheetRow, field: `legal name (imported as "${NO_NAME}")` });
    const rawStatus = cell(row, idx.status);
    statusCounts[rawStatus || "(blank)"] = (statusCounts[rawStatus || "(blank)"] ?? 0) + 1;
    const status = STATUS_MAP[rawStatus.toLowerCase()];
    if (!status) {
      unknownStatuses.add(rawStatus);
      return;
    }
    const submittedAt = parseTimestamp(cell(row, idx.timestamp));
    if (!submittedAt) problems.push({ sheetRow, field: "timestamp" });

    const amountRaw = cell(row, idx.amountDue);
    const amount = parseMoney(amountRaw);
    if (!amount.ok) problems.push({ sheetRow, field: "total amount due (kept as text)" });
    const reimbRaw = cell(row, idx.reimbursementAmount);
    const reimb = parseMoney(reimbRaw);
    if (!reimb.ok) problems.push({ sheetRow, field: "reimbursement amount (kept in notes)" });

    const uploads = idx.uploads.flatMap((i) => splitLinks(cell(row, i)));
    const receiptRaw = cell(row, idx.receipt);
    const receipts = splitLinks(receiptRaw);
    const notes = [
      ...idx.notes.map((i) => cell(row, i)).filter(Boolean).map((x) => `Sheet note: ${x}`),
      receiptRaw && receipts.length === 0 ? `Receipt answer in the sheet: ${receiptRaw}` : "",
      !reimb.ok ? `Reimbursement amount in the sheet: ${reimbRaw}` : "",
    ].filter(Boolean);
    const needed = lower(cell(row, idx.reimbursementNeeded));

    const base = baseKey([cell(row, idx.timestamp), legalName.replace(/\s+/g, " ").toLowerCase(), amountRaw, cell(row, idx.invoiceNumber), uploads]);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);

    rows.push({
      sheet_row: sheetRow,
      source_key: `form-responses:${base}${count > 1 ? `#${count}` : ""}`,
      legal_name: legalName,
      role: cell(row, idx.role) || null,
      signed_contract: cell(row, idx.signedContract) || null,
      tax_status: cell(row, idx.tax) || null,
      state_or_country: cell(row, idx.state) || null,
      contract_month: cell(row, idx.contractMonth) || null,
      expense_category: cell(row, idx.expenseCategory) || null,
      amount_due: amount.value,
      amount_due_text: amount.ok ? null : amountRaw,
      payment_terms: cell(row, idx.paymentTerms) || null,
      work_date: cell(row, idx.workDate) || null,
      client_name: cell(row, idx.client) || null,
      hours: cell(row, idx.hours) || null,
      reimbursement_needed: needed === "yes" ? true : needed === "no" ? false : null,
      reimbursement_amount: reimb.value,
      invoice_due_date: cell(row, idx.dueDate) || null,
      invoice_number: cell(row, idx.invoiceNumber) || null,
      invoice_links: uploads,
      receipt_links: receipts,
      status,
      staff_notes: notes.length ? notes.join("\n") : null,
      submitted_at: submittedAt,
    });
  });

  const byKey = new Map();
  for (const r of rows) {
    const k = repeatKey(r.legal_name, r.invoice_number);
    if (k) byKey.set(k, (byKey.get(k) ?? 0) + 1);
  }
  const repeatedRows = rows.filter((r) => (byKey.get(repeatKey(r.legal_name, r.invoice_number)) ?? 0) > 1).length;

  return { rows, skips, problems, statusCounts, unknownStatuses: [...unknownStatuses], repeatedRows, dataRows: data.length };
}

/** The profile report. Counts, row numbers and field names only: no names, amounts or tax answers. */
export function profileReport(result) {
  const lines = [];
  lines.push(`Data rows in the tab: ${result.dataRows}`);
  lines.push(`Rows to import: ${result.rows.length}`);
  lines.push(`Skipped: ${result.skips.length}${result.skips.length ? ` (${result.skips.map((s) => `row ${s.sheetRow}: ${s.reason}`).join("; ")})` : ""}`);
  lines.push("Status values in the sheet, and what they become:");
  for (const [k, v] of Object.entries(result.statusCounts).sort((a, b) => b[1] - a[1])) {
    const mapped = STATUS_MAP[k === "(blank)" ? "" : k.toLowerCase()] ?? "UNKNOWN (import stops)";
    lines.push(`  ${k}: ${v} -> ${mapped}`);
  }
  lines.push(`Rows flagged for a repeated invoice number: ${result.repeatedRows}`);
  lines.push(`Rows with a value that could not be parsed: ${result.problems.length}`);
  for (const p of result.problems) lines.push(`  row ${p.sheetRow}: ${p.field}`);
  if (result.unknownStatuses.length) lines.push(`Unknown Status values: ${result.unknownStatuses.length}. Add them to STATUS_MAP before writing.`);
  return lines.join("\n");
}
