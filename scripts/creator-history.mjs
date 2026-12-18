import { createHash } from "node:crypto";
import { CONTRACT_STAGES, GUSTO_STATUSES, PAYMENTS, parseDate, pickOption } from "./import-creator-tracking-lib.mjs";

export const tabs = ["CSV import", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// Short names Ellie uses in the sheet for clients whose Verdanote name or slug differs.
export const CLIENT_ALIASES = { ndc: "natural-dog-company", royo: "royo-bread", maelys: "maelys", barriere: "barriere" };
const clean = (value) => String(value ?? "").trim();
const key = (value) => clean(value).toLowerCase().replace(/\s+/g, " ");
const date = (value) => parseDate(clean(value).split(/[T ]/)[0]);
const columns = {
  client_slug: ["client"], creator_name: ["creator name", "creator"], creator_email: ["creator email"],
  asset_name: ["brief names", "asset name", "asset"], shipping_address: ["shipping address"],
  contract_link: ["contract link"], contract_start: ["contract start date", "contract start"],
  contract_stage: ["contract stage", "contracted"], gusto_status: ["gusto status"],
  product: ["product", "product / theme"], product_tracking: ["product tracking"],
  product_stage: ["product stage"], product_eta: ["eta product delivery", "eta"],
  prop: ["prop"], prop_tracking: ["prop tracking"], brief_sent: ["brief sent"],
  upload_link_sent: ["upload link sent", "upload link"], footage_due: ["footage due date", "footage due"],
  footage_received: ["footage received date", "footage received"], reminder_3d: ["3 day", "3 days"],
  reminder_1d: ["1 day"], reminder_today: ["today"], status: ["status"],
  payment: ["payment", "invoice"], completed: ["completed"],
};
const limits = { creator_name: 200, creator_email: 320, asset_name: 500, shipping_address: 1000,
  contract_link: 2000, product: 500, product_tracking: 2000, prop: 500, prop_tracking: 2000, notes: 4000, upload_link: 2000 };
const options = {
  contract_stage: CONTRACT_STAGES, gusto_status: GUSTO_STATUSES, payment: PAYMENTS,
  product_stage: ["Product Requested", "In transit", "Delivered", "DELAY"],
  status: ["Shooting", "footage due", "needs review", "sent to queue", "Stuck/reshoot", "footage approved"],
};
const flags = ["brief_sent", "upload_link_sent", "completed", "reminder_3d", "reminder_1d", "reminder_today"];
const dates = ["contract_start", "product_eta", "footage_due", "footage_received"];
const legacyDates = ["monthly delivery period", "end date and time"];
const signature = (cells) => JSON.stringify(cells.slice(0, 6).map(key));
const fingerprint = (row) => JSON.stringify([row.month, row.client_slug, key(row.creator_name), key(row.asset_name)]);

function convert(headers, cells, links, warnings) {
  const row = { upload_link: null };
  const notes = [];
  for (const [field, aliases] of Object.entries(columns)) {
    const index = headers.findIndex((h) => aliases.includes(h));
    const value = clean(cells[index]);
    row[field] = value || null;
    if (flags.includes(field)) {
      row[field] = field.startsWith("reminder_") ? null : false;
      if (field === "upload_link_sent" && /^https?:\/\/\S+$/i.test(value)) row.upload_link = value;
      else if (["true", "yes", "sent", "completed"].includes(key(value))) row[field] = true;
      else if (["false", "no"].includes(key(value))) row[field] = false;
      else if (value) notes.push(headers[index] + ": " + value);
    } else if (dates.includes(field)) {
      row[field] = date(value);
      if (value && !row[field]) notes.push(headers[index] + ": " + value);
    } else if (options[field]) {
      row[field] = pickOption(value, options[field]);
      if (value && !row[field] && key(value) !== headers[index]) {
        notes.push(headers[index] + ": " + value);
        if (field === "gusto_status") warnings.push("Review Gusto value at column " + (index + 1));
      }
    } else if (field === "contract_link" && links[index]) row[field] = clean(links[index]);
  }
  const mapped = new Set([...Object.values(columns).flat(), ...legacyDates]);
  cells.forEach((cell, i) => {
    if (!mapped.has(headers[i]) && clean(cell)) notes.push((headers[i] || "column " + (i + 1)) + ": " + clean(cell));
  });
  row.notes = notes.join("\n") || null;
  return row;
}

export function rehearse(exported, catalog) {
  const source = Object.fromEntries(Object.entries(exported).map(([name, tab]) => [clean(name), tab]));
  if (Object.keys(source).length !== Object.keys(exported).length) throw new Error("Duplicate tab names");
  const profiles = {};
  const exceptions = [];
  const rows = [];
  const keys = new Set(catalog?.existing.map((r) => r.import_key));
  const seen = new Set(catalog?.existing.map(fingerprint));
  const monthly = new Map();
  for (const tab of tabs.slice(1, 5)) {
    const data = Array.isArray(source[tab]) ? source[tab] : source[tab]?.values;
    if (!Array.isArray(data)) throw new Error("Missing export for " + tab);
    data.slice(1).forEach((cells, i) => {
      const identity = signature(cells);
      const coordinates = monthly.get(identity) ?? [];
      coordinates.push(tab + " " + (i + 2));
      monthly.set(identity, coordinates);
    });
  }
  for (const [index, tab] of tabs.entries()) {
    const grid = Array.isArray(source[tab]) ? source[tab] : source[tab]?.values;
    if (!Array.isArray(grid) || !Array.isArray(grid[0])) throw new Error("Missing export for " + tab);
    const headers = grid[0].map(key);
    for (const field of ["client_slug", "creator_name", "asset_name"]) {
      if (!headers.some((h) => columns[field].includes(h))) throw new Error(tab + " missing " + field);
    }
    const profile = profiles[tab] = { columns: headers, monthSource: index ? "tab" : legacyDates,
      candidates: 0, skipped: 0, ready: 0, existing: 0, unlinkedCreators: 0, unlinkedAssets: 0 };
    const tabMonth = "2026-" + String(index + 3).padStart(2, "0");
    for (const [pos, cells] of grid.slice(1).entries()) {
      const number = pos + 2;
      const links = source[tab].links?.[number - 1] ?? [];
      const issues = [];
      const row = convert(headers, cells, links, issues);
      if (!row.client_slug && !row.asset_name && !row.creator_email && !row.creator_name) continue;
      profile.candidates++;
      const exception = (reason, action = "skip") => exceptions.push({ tab, number, reason, action });
      const period = legacyDates.map((name) => date(cells[headers.indexOf(name)])).find(Boolean)?.slice(0, 7);
      row.month = index ? tabMonth : period;
      row.position = number;
      row.import_key = "creator-tracking-2026|" + tab + "|" + number;
      if (index && index <= 4 && period !== tabMonth) exception(period ? "Date differs from tab" : "No delivery date", "review");
      for (const field of dates) {
        if (row[field] && !row[field].startsWith("2026-")) exception("Check year of " + field, "review");
      }
      const copies = monthly.get(signature(cells)) ?? [];
      if (!index && copies.length) issues.push("Exact monthly overlap with " + copies.join(", "));
      if (index && index <= 4 && copies.length > 1) issues.push("Reconcile duplicate rows " + copies.join(", "));
      if (!row.month) issues.push("Unknown month");
      if (!row.client_slug || !row.creator_name || !row.asset_name) issues.push("Missing client, creator or asset");
      for (const [field, max] of Object.entries(limits)) {
        if (row[field]?.length > max) issues.push(field + " exceeds storage limit");
      }
      if (catalog && !issues.length) {
        const asked = CLIENT_ALIASES[key(row.client_slug)] ?? key(row.client_slug);
        const plain = (v) => key(v).normalize("NFD").replace(/[\u0300-\u036f']/g, "");
        const clients = catalog.clients.filter((c) => [key(c.name), key(c.slug), plain(c.name)].includes(asked) || plain(c.name) === plain(asked));
        if (clients.length !== 1) issues.push("Unresolved client");
        else row.client_slug = clients[0].slug;
        const emails = row.creator_email ? catalog.creators.filter((c) => key(c.email) === key(row.creator_email)) : [];
        const people = emails.length ? emails : catalog.creators.filter((c) => key(c.name) === key(row.creator_name));
        // More than one creator record with this email or name: keep the row, link nobody.
        row.creator_id = people.length === 1 ? people[0].id : null;
        const assetColumn = headers.findIndex((h) => columns.asset_name.includes(h));
        const explicit = clean(links[assetColumn]) || (/^https?:\/\//i.test(row.asset_name) ? row.asset_name : "");
        const id = explicit.match(/^https:\/\/app\.clickup\.com\/(?:\d+\/)?t\/(?:\d+\/)?([\w-]+)(?:[/?#]|$)/i)?.[1];
        const names = [key(row.asset_name), key(row.asset_name + " - " + row.creator_name)];
        const assets = catalog.assets.filter((a) => a.client_slug === row.client_slug &&
          (explicit ? !!id && a.clickup_task_id === id : names.includes(key(a.task_name))));
        if (explicit && assets.length !== 1) issues.push("Unresolved explicit asset link");
        // More than one ClickUp asset with this name: keep the row, link no asset.
        row.clickup_task_id = assets.length === 1 ? assets[0].clickup_task_id : null;
        if (keys.has(row.import_key)) {
          profile.existing++;
          if (!seen.has(fingerprint(row))) exception("Source key already exists with different data", "review");
          continue;
        }
        if (seen.has(fingerprint(row))) issues.push("Possible duplicate creator and asset");
      }
      if (issues.length) {
        profile.skipped++;
        exception(issues.join(", "));
        continue;
      }
      if (catalog) {
        if (!row.creator_id) profile.unlinkedCreators++;
        if (!row.clickup_task_id) profile.unlinkedAssets++;
        seen.add(fingerprint(row));
      }
      rows.push(row);
      profile.ready++;
    }
  }
  const report = { mode: catalog ? "matched" : "source only", profiles, exceptions };
  const digest = createHash("sha256").update(JSON.stringify({ report, rows })).digest("hex");
  return { rows, report, digest };
}
