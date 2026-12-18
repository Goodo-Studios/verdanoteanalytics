import test from "node:test";
import assert from "node:assert/strict";
import { rehearse, tabs } from "./creator-history.mjs";
import { matchHistory } from "./creator-history-run.mjs";

const headers = ["Client","Asset Name","Creator","Creator email","Gusto Status","payment","Extra info","Contract Link"];
const sample = ["ACME","October asset 4","Creator","test@example.test","Gusto Status ","payment","keep me","contract.pdf"];
const catalog = {
  clients: [{ slug: "acme", name: "ACME" }],
  creators: [{ id: "person", name: "Creator", email: "test@example.test" }, { id: "other", name: "Creator" }],
  assets: [{ client_slug: "acme", clickup_task_id: "test12345", task_name: "October Asset 4 - Creator" }],
  existing: [],
};
function source() {
  return Object.fromEntries(tabs.map((name) => [name, [headers]]));
}
test("preserves notes, discards placeholders, flags truncated Gusto and resolves exact scoped matches", () => {
  const data = source();
  delete data.October;
  data["October "] = [headers, sample, [...sample.slice(0,4), "Need to send "]];
  const { rows, report } = rehearse(data, catalog);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].gusto_status, null);
  assert.equal(rows[0].payment, null);
  assert.match(rows[0].notes, /keep me/);
  assert.equal(rows[0].creator_id, "person");
  assert.equal(rows[0].clickup_task_id, "test12345");
  assert.match(report.exceptions[0].reason, /Gusto/);
  assert.equal(rehearse(data, { ...catalog, existing: rows }).rows.length, 0);
});
test("explicit workspace links take priority, and a different task never falls back to a name match", () => {
  const data = source();
  data.October = { values: [headers, sample], links: [[], [null,"https://app.clickup.com/12345678900/t/test12345"]] };
  assert.equal(rehearse(data, catalog).rows[0].clickup_task_id, "test12345");
  data.October.links[1][1] = "https://app.clickup.com/12345678900/t/not-this-task";
  assert.match(rehearse(data, catalog).report.exceptions[0].reason, /explicit/);
});
test("ambiguous creator names are imported but never attach to a person", () => {
  const data = source();
  data.September.push(sample.slice(0, 3));
  const plan = rehearse(data, catalog);
  assert.ok(!plan.report.exceptions.some((e) => /Ambiguous creator/.test(e.reason)));
  assert.ok(plan.rows.some((r) => r.creator_id === null));
});
test("short client names in the sheet match their clients, and an unknown client is still skipped", () => {
  const data = source();
  const cat = { ...catalog, clients: [...catalog.clients, { slug: "natural-dog-company", name: "Natural Dog Company" }] };
  const row = (client) => [client, "Asset 1", "Zed Zimmer", "zed@example.test", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""];
  data.September = { values: [data.September.values?.[0] ?? headers, row("NDC"), row("Nobody Co")] };
  const plan = rehearse(data, cat);
  assert.ok(plan.rows.some((r) => r.client_slug === "natural-dog-company"));
  assert.ok(plan.report.exceptions.some((e) => /Unresolved client/.test(e.reason)));
});
test("holds both monthly copies of one CSV row for human reconciliation", () => {
  const data = source();
  const grid = [["Creator Name","Client","Stage","Monthly Delivery Period","Brief Names","End date and time"],
    ["Alex","ACME","Completed","2026-05-08 00:00:00","Brief",""]];
  data["CSV import"] = data.April = data.May = grid;
  const { rows, report } = rehearse(data);
  assert.equal(rows.length, 0);
  const held = report.exceptions.filter((e) => e.action === "skip");
  assert.deepEqual(held.map((entry) => entry.tab), ["CSV import", "April", "May"]);
  for (const entry of held) assert.match(entry.reason, /April 2, May 2/);
});

test("monthly tab wins over its CSV duplicate and flags date drift", () => {
  const data = source();
  const grid = [["Creator Name","Client","Stage","Monthly Delivery Period","Brief Names","End date and time"],
    ["Alex","ACME","Completed","2026-05-08 00:00:00","Brief",""]];
  data["CSV import"] = data.April = grid;
  const { rows, report } = rehearse(data);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].month, "2026-04");
  assert.equal(report.profiles["CSV import"].skipped, 1);
  assert.match(report.exceptions[1].reason, /differs/);
});
test("matched rehearsal is read only, changed plans and partial insertions roll back", async () => {
  const data = source();
  data.September.push(sample);
  const statements = [];
  const db = { async query(sql) {
    statements.push(sql);
    if (sql.includes("public.clients")) return { rows: catalog.clients };
    return { rows: [] };
  } };
  const { digest } = await matchHistory(db, data);
  assert.match(statements[0], /READ ONLY/);
  assert.ok(!statements.some((sql) => sql.startsWith("INSERT")));
  await assert.rejects(matchHistory(db, data, "old"), /Plan changed/);
  assert.equal(statements.at(-1), "ROLLBACK");
  await assert.rejects(matchHistory(db, data, digest), /reconcile/);
  assert.equal(statements.at(-1), "ROLLBACK");
});
