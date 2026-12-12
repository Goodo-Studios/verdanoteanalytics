// Pure helpers for scripts/import-creator-tracking.mjs (US-003): turn Ellie's
// "Whitelisted Creators" tab into creator_whitelisting rows. No database or network here.
//
// The tab's columns (row 1): Brand, Creator, Creator Email, Contract Link, Link to Content, Ad Code,
// Date of whitelist, Contract Start Date, Contract Stage, Gusto Status, Payment Terms,
// Whitelist end date, Follow up on:, payment, and an unlabeled last column she uses for renewal
// notes. Headers are matched by name (trimmed, any case), so a moved column still lands right.

export const CONTRACT_STAGES = ["Onboarding", "Contract sent", "Contracted", "Pending"];
export const GUSTO_STATUSES = ["Need to send to Gusto", "Sent to tottax", "Sent to Gusto", "In Gusto"];
export const PAYMENTS = ["Form Sent", "Invoice received", "Approved", "Paid"];

const HEADERS = {
  brand: ["brand", "client"],
  creator_name: ["creator"],
  creator_email: ["creator email"],
  contract_link: ["contract link"],
  content_link: ["link to content", "content link"],
  ad_code: ["ad code"],
  whitelist_start: ["date of whitelist", "whitelist start", "whitelist start date"],
  contract_start: ["contract start date", "contract start"],
  contract_stage: ["contract stage"],
  gusto_status: ["gusto status"],
  payment_terms: ["payment terms"],
  whitelist_end: ["whitelist end date", "whitelist end"],
  follow_up_on: ["follow up on:", "follow up on", "follow-up date", "follow up date"],
  payment: ["payment"],
  renewal_notes: ["renewal notes", "notes"],
};

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Column index for each field, from the header row. The unlabeled column after the last header holds renewal notes. */
export function mapHeaders(header) {
  const cols = {};
  const names = header.map((h) => norm(h).toLowerCase());
  for (const [field, aliases] of Object.entries(HEADERS)) {
    const i = names.findIndex((n) => aliases.includes(n));
    if (i >= 0) cols[field] = i;
  }
  if (cols.renewal_notes === undefined) {
    let last = -1;
    names.forEach((n, i) => { if (n) last = i; });
    cols.renewal_notes = last + 1;
  }
  for (const f of ["brand", "creator_name"]) if (cols[f] === undefined) throw new Error(`The tab has no "${f === "brand" ? "Brand" : "Creator"}" column.`);
  return cols;
}

/** "11/13/2026" (the sheet's format) or "2026-11-13" to an ISO day; anything else is null. */
export function parseDate(value) {
  const v = norm(value);
  let m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return isoIfReal(y, Number(m[1]), Number(m[2]));
  }
  m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return isoIfReal(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

function isoIfReal(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A dropdown cell: the value when it is on the list (any case), else null. The sheet's unset dropdowns show their own header ("Contract Stage", "payment"), which is not on the list. */
export function pickOption(value, options) {
  const v = norm(value).toLowerCase();
  return options.find((o) => o.toLowerCase() === v) ?? null;
}

const text = (v, max) => {
  const t = norm(v);
  return t ? t.slice(0, max) : null;
};

/**
 * The key that makes the import safe to run twice: tab, client, creator (email, else name) and
 * the ad (ad code, else content link). A creator whitelisted for two ads of one brand is two rows.
 */
export function importKey(clientSlug, r) {
  const who = (r.creator_email ?? r.creator_name ?? "").toLowerCase();
  const ad = r.ad_code ?? r.content_link ?? "";
  return ["whitelisted-creators", clientSlug, who, ad].join("|");
}

/**
 * Sheet rows (values, header first) to creator_whitelisting rows. `links[i][j]` is the link behind
 * cell (i, j) when it is a smart chip or hyperlink (the contract cells are Drive file chips), and is
 * used instead of the chip's file name. `clients` maps a brand name or slug (lowercase) to a client
 * slug. Rows with no creator are skipped (Ellie keeps blank lines with only a brand).
 */
export function whitelistRows(values, { links = [], clients = new Map() } = {}) {
  const [header, ...body] = values;
  const cols = mapHeaders(header ?? []);
  const rows = [];
  const skipped = { noCreator: 0, unknownBrand: [] };
  body.forEach((cells, k) => {
    const i = k + 1;
    const cell = (f) => (cols[f] === undefined ? "" : cells[cols[f]] ?? "");
    const link = (f) => (cols[f] === undefined ? null : links[i]?.[cols[f]] ?? null);
    const creatorName = text(cell("creator_name"), 200);
    if (!creatorName) { skipped.noCreator += 1; return; }
    const brand = norm(cell("brand"));
    const clientSlug = clients.get(brand.toLowerCase()) ?? null;
    if (!clientSlug) { skipped.unknownBrand.push(brand || "(blank)"); return; }
    const r = {
      client_slug: clientSlug,
      creator_name: creatorName,
      creator_email: text(cell("creator_email"), 320)?.toLowerCase() ?? null,
      contract_link: text(link("contract_link") ?? cell("contract_link"), 2000),
      content_link: text(link("content_link") ?? cell("content_link"), 2000),
      ad_code: text(cell("ad_code"), 500),
      whitelist_start: parseDate(cell("whitelist_start")),
      whitelist_end: parseDate(cell("whitelist_end")),
      follow_up_on: parseDate(cell("follow_up_on")),
      contract_start: parseDate(cell("contract_start")),
      contract_stage: pickOption(cell("contract_stage"), CONTRACT_STAGES),
      gusto_status: pickOption(cell("gusto_status"), GUSTO_STATUSES),
      payment_terms: text(cell("payment_terms"), 500),
      payment: pickOption(cell("payment"), PAYMENTS),
      renewal_notes: text(cell("renewal_notes"), 4000),
    };
    r.import_key = importKey(clientSlug, r);
    rows.push(r);
  });
  // Two identical lines in the sheet are one row.
  const seen = new Set();
  const unique = rows.filter((r) => (seen.has(r.import_key) ? false : (seen.add(r.import_key), true)));
  return { rows: unique, skipped: { ...skipped, duplicates: rows.length - unique.length } };
}

export const WHITELIST_COLUMNS = [
  "client_slug", "creator_name", "creator_email", "contract_link", "content_link", "ad_code", "whitelist_start", "whitelist_end",
  "follow_up_on", "contract_start", "contract_stage", "gusto_status", "payment_terms", "payment", "renewal_notes", "import_key",
];

/** VALUES parameters arrive as text; these are cast to date in the insert. */
const DATE_COLUMNS = new Set(["whitelist_start", "whitelist_end", "follow_up_on", "contract_start"]);

/**
 * One INSERT for all rows. The creator is linked to the roster by email when one matches.
 * ON CONFLICT (import_key) DO NOTHING: a second run adds nothing and keeps edits made in Verdanote.
 */
export function insertStatement(rows) {
  const params = [];
  const tuples = rows.map((r) => {
    const ph = WHITELIST_COLUMNS.map((c) => { params.push(r[c] ?? null); return `$${params.length}`; });
    return `(${ph.join(", ")})`;
  });
  const sql = `INSERT INTO public.creator_whitelisting (creator_id, ${WHITELIST_COLUMNS.join(", ")})
SELECT (SELECT c.id FROM public.dashboard_creators c WHERE v.creator_email IS NOT NULL AND lower(btrim(c.email)) = v.creator_email ORDER BY c.created_at LIMIT 1),
       ${WHITELIST_COLUMNS.map((c) => (DATE_COLUMNS.has(c) ? `v.${c}::date` : `v.${c}`)).join(", ")}
FROM (VALUES ${tuples.join(",\n")}) AS v(${WHITELIST_COLUMNS.join(", ")})
ON CONFLICT (import_key) DO NOTHING
RETURNING id`;
  return { sql, params };
}
