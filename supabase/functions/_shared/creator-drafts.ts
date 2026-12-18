// Creator stage drafts (US-052), pure part: which stages still need a draft, and the merge values
// for each. Nothing here talks to Gmail or the database and nothing here can send mail.
//
// A stage is "reached" when the tracking row says so (creator_stages_reached in the database). It is
// "logged" once a draft was made or the stage was passed over (creator_draft_events). The pending
// stages are reached minus logged. Reminders catch up to the latest one: if the 3 day and 1 day
// reminders were never drafted and the due date is today, only the "today" reminder is drafted and
// the older two are marked skipped.

export const STAGES = ["approved", "product_request", "ready", "tracking", "footage_3d", "footage_1d", "footage_today"] as const;
export type StageKey = (typeof STAGES)[number];

export const STAGE_LABEL: Record<StageKey, string> = {
  approved: "Approved: contract",
  product_request: "Product request to client",
  ready: "Ready for creator: brief and upload link",
  tracking: "Tracking added",
  footage_3d: "Footage due in 3 days",
  footage_1d: "Footage due tomorrow",
  footage_today: "Footage due today",
};

const REMINDERS: StageKey[] = ["footage_3d", "footage_1d", "footage_today"];

export const isStage = (v: unknown): v is StageKey => typeof v === "string" && (STAGES as readonly string[]).includes(v);

export interface StageRef {
  production_id: string;
  stage_key: StageKey;
}

export interface CreatorContext {
  production_id: string;
  client_slug: string;
  client_name: string | null;
  month: string;
  asset_name: string | null;
  creator_name: string | null;
  creator_email: string | null;
  shipping_address: string | null;
  contract_link: string | null;
  product: string | null;
  product_tracking: string | null;
  product_eta: string | null;
  footage_due: string | null;
  brief_token: string | null;
  upload_link: string | null;
  contact_name: string | null;
  contact_email: string | null;
  kids_on_camera: boolean | null;
  alcohol: boolean | null;
  other_disclosures: string | null;
  needs_answered: boolean | null;
}

const key = (r: StageRef) => `${r.production_id}:${r.stage_key}`;

/** Reached stages that are not logged yet, with older reminders folded into the latest one. */
export function pendingStages(reached: StageRef[], logged: StageRef[]): { pending: StageRef[]; superseded: StageRef[] } {
  const done = new Set(logged.map(key));
  const open = reached.filter((r) => !done.has(key(r)));
  const latest = new Map<string, StageKey>();
  for (const r of open) {
    if (!REMINDERS.includes(r.stage_key)) continue;
    const cur = latest.get(r.production_id);
    if (!cur || REMINDERS.indexOf(r.stage_key) > REMINDERS.indexOf(cur)) latest.set(r.production_id, r.stage_key);
  }
  const pending: StageRef[] = [];
  const superseded: StageRef[] = [];
  for (const r of open) {
    if (REMINDERS.includes(r.stage_key) && latest.get(r.production_id) !== r.stage_key) superseded.push(r);
    else pending.push(r);
  }
  const order = (r: StageRef) => STAGES.indexOf(r.stage_key);
  pending.sort((a, b) => a.production_id.localeCompare(b.production_id) || order(a) - order(b));
  return { pending, superseded };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-01-20" as "January 20, 2027"; anything else is a gap (null). */
export function longDate(iso: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${month} ${Number(m[3])}, ${m[1]}` : null;
}

const clean = (v: string | null | undefined) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** The disclosure questions the brief asks the creator, with what the client already told us. */
export function disclosureQuestions(c: Pick<CreatorContext, "kids_on_camera" | "alcohol" | "other_disclosures" | "needs_answered">): string {
  const told = c.needs_answered
    ? [c.kids_on_camera ? "kids on camera" : null, c.alcohol ? "alcohol" : null, clean(c.other_disclosures)].filter(Boolean).join(", ") || "none"
    : null;
  const lines = [
    "1. Will anyone under 18 be on camera?",
    "2. Will alcohol appear in any shot?",
    "3. Is there anything else we should disclose (other brands, music, locations)?",
  ];
  if (told) lines.push(`The client listed: ${told}.`);
  return lines.join("\n");
}

const firstName = (name: string | null) => (clean(name) ?? "").split(/\s+/)[0] ?? "";

export interface StageDraftInput {
  /** Who the draft is addressed to. */
  to: string | null;
  name: string;
  fields: Record<string, string | null>;
}

/** Recipient and merge values for one stage of one tracking row. */
export function stageInput(stage: StageKey, c: CreatorContext, siteUrl: string): StageDraftInput {
  const base: Record<string, string | null> = {
    client: clean(c.client_name) ?? clean(c.client_slug),
    creator_name: clean(c.creator_name),
    first_name: clean(firstName(c.creator_name)),
    asset_name: clean(c.asset_name),
    product: clean(c.product),
    shipping_address: clean(c.shipping_address),
    contract_link: clean(c.contract_link),
    tracking: clean(c.product_tracking),
    eta: longDate(c.product_eta),
    footage_due: longDate(c.footage_due),
    brief_link: c.brief_token ? `${siteUrl.replace(/\/$/, "")}/brief/${c.brief_token}` : null,
    upload_link: clean(c.upload_link),
    disclosure_questions: disclosureQuestions(c),
    client_contact_name: clean(c.contact_name),
  };
  if (stage === "product_request") {
    return { to: clean(c.contact_email), name: clean(c.contact_name) ?? clean(c.client_name) ?? "Client", fields: base };
  }
  return { to: clean(c.creator_email), name: clean(c.creator_name) ?? "Creator", fields: base };
}
