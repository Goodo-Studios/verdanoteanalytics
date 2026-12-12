// Creators > Tracking > Whitelisting (US-003): Ellie's "Whitelisted Creators" tab as a Verdanote
// table (creator_whitelisting). Pure helpers only; reads and writes are in creatorWhitelistingApi.ts.
// Payment terms are shown as typed (standard deals are $150 per 30 days after the first 30, net 30);
// nothing here computes them.
import { CONTRACT_STAGES, GUSTO_STATUSES, PAYMENTS } from "./creatorTrackingModel";

export interface WhitelistRow {
  id: string;
  client_slug: string;
  creator_id: string | null;
  creator_name: string | null;
  creator_email: string | null;
  contract_link: string | null;
  content_link: string | null;
  ad_code: string | null;
  whitelist_start: string | null;
  whitelist_end: string | null;
  follow_up_on: string | null;
  contract_start: string | null;
  contract_stage: string | null;
  gusto_status: string | null;
  payment_terms: string | null;
  payment: string | null;
  renewal_notes: string | null;
  created_at: string;
}

export const WHITELIST_COLUMNS =
  "id, client_slug, creator_id, creator_name, creator_email, contract_link, content_link, ad_code, whitelist_start, whitelist_end, follow_up_on, contract_start, contract_stage, gusto_status, payment_terms, payment, renewal_notes, created_at";

export type WhitelistField = Exclude<keyof WhitelistRow, "id" | "creator_id" | "created_at">;
export type WhitelistKind = "client" | "text" | "link" | "date" | "select";

export interface WhitelistColumn {
  field: WhitelistField;
  label: string;
  kind: WhitelistKind;
  options?: readonly string[];
  frozen?: boolean;
  width: number;
}

/** Ellie's tab, in her order, with renewal notes (her unlabeled last column) at the end. */
export const WHITELIST_TABLE: WhitelistColumn[] = [
  { field: "client_slug", label: "Brand", kind: "client", frozen: true, width: 120 },
  { field: "creator_name", label: "Creator", kind: "text", frozen: true, width: 160 },
  { field: "creator_email", label: "Creator email", kind: "text", width: 200 },
  { field: "contract_link", label: "Contract Link", kind: "link", width: 180 },
  { field: "content_link", label: "Link to Content", kind: "link", width: 200 },
  { field: "ad_code", label: "Ad Code", kind: "text", width: 200 },
  { field: "whitelist_start", label: "Date of whitelist", kind: "date", width: 140 },
  { field: "contract_start", label: "Contract Start", kind: "date", width: 140 },
  { field: "contract_stage", label: "Contract Stage", kind: "select", options: CONTRACT_STAGES, width: 140 },
  { field: "gusto_status", label: "Gusto Status", kind: "select", options: GUSTO_STATUSES, width: 170 },
  { field: "payment_terms", label: "Payment Terms", kind: "text", width: 140 },
  { field: "whitelist_end", label: "Whitelist end", kind: "date", width: 140 },
  { field: "follow_up_on", label: "Follow up on", kind: "date", width: 140 },
  { field: "payment", label: "payment", kind: "select", options: PAYMENTS, width: 140 },
  { field: "renewal_notes", label: "Renewal notes", kind: "text", width: 240 },
];

/** How close a whitelist is to its end. */
export type Ending = "ended" | "soon" | null;

const DAY = 86400000;
const daysUntil = (today: string, day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);

/** "ended" once the end date has passed, "soon" when it ends within 14 days (today included). */
export function endingState(r: Pick<WhitelistRow, "whitelist_end">, today: string): Ending {
  if (!r.whitelist_end) return null;
  const d = daysUntil(today, r.whitelist_end);
  if (d < 0) return "ended";
  return d <= 14 ? "soon" : null;
}

/** The follow-up date is today or past. */
export function followUpDue(r: Pick<WhitelistRow, "follow_up_on">, today: string): boolean {
  return !!r.follow_up_on && r.follow_up_on <= today;
}

/**
 * Rows to follow up on (today or past) first, oldest follow-up first; then the rest by end date
 * (soonest first, no end date last), then brand and creator.
 */
export function sortWhitelist(rows: WhitelistRow[], today: string, clientName: (slug: string) => string = (s) => s): WhitelistRow[] {
  const key = (s: string | null) => (s ?? "").trim().toLowerCase();
  return [...rows].sort((a, b) => {
    const fa = followUpDue(a, today), fb = followUpDue(b, today);
    if (fa !== fb) return fa ? -1 : 1;
    if (fa && fb && a.follow_up_on !== b.follow_up_on) return a.follow_up_on! < b.follow_up_on! ? -1 : 1;
    const ea = a.whitelist_end ?? "9999-12-31", eb = b.whitelist_end ?? "9999-12-31";
    if (ea !== eb) return ea < eb ? -1 : 1;
    return clientName(a.client_slug).localeCompare(clientName(b.client_slug))
      || key(a.creator_name).localeCompare(key(b.creator_name))
      || a.created_at.localeCompare(b.created_at);
  });
}

export const ENDING_CLASS: Record<Exclude<Ending, null>, string> = {
  soon: "bg-amber-50",
  ended: "bg-red-100",
};
