import fs from "node:fs";
import { rehearse } from "./creator-history.mjs";

export async function matchHistory(db, source, approvedDigest) {
  await db.query(approvedDigest ? "BEGIN ISOLATION LEVEL SERIALIZABLE" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    const catalog = {
      clients: (await db.query("SELECT slug,name FROM public.clients")).rows,
      creators: (await db.query("SELECT id,email,name FROM public.dashboard_creators")).rows,
      assets: (await db.query("SELECT client_slug,clickup_task_id,task_name FROM public.pipeline_tasks WHERE clickup_task_id IS NOT NULL")).rows,
      existing: (await db.query("SELECT month,client_slug,creator_name,asset_name,to_jsonb(p)->>'import_key' AS import_key FROM public.creator_productions p")).rows,
    };
    const plan = rehearse(source, catalog);
    if (approvedDigest) {
      if (approvedDigest !== plan.digest) throw new Error("Plan changed. Review the new dry run.");
      if (plan.rows.length) {
        // Field names come only from the fixed mapping, never the sheet's headers.
        const fields = Object.keys(plan.rows[0]).join(",");
        const inserted = await db.query(
          "INSERT INTO public.creator_productions (" + fields + ") SELECT " + fields +
          " FROM jsonb_populate_recordset(NULL::public.creator_productions,$1::jsonb)" +
          " ON CONFLICT (import_key) DO NOTHING RETURNING month,import_key",
          [JSON.stringify(plan.rows)],
        );
        const months = new Map(inserted.rows.map((row) => [row.import_key, row.month]));
        if (plan.rows.some((row) => months.get(row.import_key) !== row.month)) {
          throw new Error("Imported rows did not reconcile. Rehearse again.");
        }
      }
    }
    await db.query("COMMIT");
    return plan;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function runHistory(args) {
  const opt = (flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const file = opt("--file");
  if (!file) throw new Error("A history export is required.");
  const source = JSON.parse(fs.readFileSync(file, "utf8"));
  const profile = rehearse(source);
  const apply = args.includes("--apply");
  const digest = opt("--approved-digest");
  if (apply && (!args.includes("--match") || !args.includes("--layout-approved") || !/^[0-9a-f]{64}$/.test(digest ?? ""))) {
    throw new Error("Apply requires matching, layout sign-off and the approved matched dry-run digest.");
  }
  let plan = profile;
  if (args.includes("--match")) {
    if (!process.env.VERDANOTE_DB_PASSWORD) throw new Error("Missing project database access.");
    const { Client } = await import("pg");
    const db = new Client({
      host: "aws-1-us-east-2.pooler.supabase.com",
      port: 5432,
      user: "postgres.gwyxaqoaldnaavkjqquv",
      password: process.env.VERDANOTE_DB_PASSWORD,
      database: "postgres",
      ssl: { rejectUnauthorized: true },
    });
    await db.connect();
    try {
      plan = await matchHistory(db, source, apply ? digest : null);
    } finally {
      await db.end();
    }
  }
  const summary = { ...plan.report, applied: apply, count: plan.rows.length, digest: plan.digest };
  const report = JSON.stringify(summary, null, 2);
  if (opt("--report") && !apply) fs.writeFileSync(opt("--report"), report, { flag: "wx", mode: 0o600 });
  console.log(report);
}
