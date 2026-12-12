// OS-007 nightly ClickUp comparison on STAGING only. Run by .github/workflows/os007-nightly-check.yml.
// Read-only against ClickUp; the staging function records differences in os_sync_discrepancies
// before repairing them. Prints one JSON line and exits non-zero when the run failed, found
// discrepancies, or could not walk every space.
import { STAGING_PROJECT_REF, exitCodeFor, summarize } from "./os007-nightly-check-lib.mjs";

const u = process.env.STAGING_SUPABASE_URL;
const k = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY;
if (!u || !u.includes(STAGING_PROJECT_REF)) throw new Error("staging only");
if (!k) throw new Error("STAGING_SUPABASE_SERVICE_ROLE_KEY is not set");

async function run() {
  const r = await fetch(u + "/functions/v1/clickup-os-sync", {
    method: "POST",
    headers: { apikey: k, Authorization: "Bearer " + k, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "nightly" }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

let res = await run();
// Allow up to four 110-second walks with rate-limit cooldowns inside the 15-minute job.
// Keep differences found before repairs visible even if a later pass finishes cleanly.
let earlierDifferences = 0;
for (let attempt = 1; !res.body.success && attempt < 4; attempt++) {
  if (attempt > 1 && !res.body.partial) break;
  earlierDifferences += Number(res.body.discrepancies ?? 0);
  await new Promise((s) => setTimeout(s, 90_000));
  res = await run();
}
const summary = summarize(res);
if (typeof summary.discrepancies === "number") summary.discrepancies += earlierDifferences;
console.log(JSON.stringify(summary));
process.exitCode = exitCodeFor(summary);
