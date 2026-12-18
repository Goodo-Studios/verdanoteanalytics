// Creators > Creator needs (US-048): each month Ellie asks strategists what creators their client
// needs next month. A client has one permanent no-login form; answers are saved per client and
// month. The monthly Slack post runs through Zapier on the third Monday (not cron); this file holds
// the rule and the post text. Pure helpers only; reads and writes are in creatorNeedsApi.ts.
import { publicLinkUrl } from "@/features/public-links/publicLinkApi";

export interface CreatorNeed {
  id: string;
  client_slug: string;
  month: string;
  creators_count: number;
  creator_type: string | null;
  must_haves: string | null;
  kids_on_camera: boolean;
  alcohol: boolean;
  other_disclosures: string | null;
  answered_by: string | null;
  answered_at: string;
}

export const NEED_COLUMNS = "id, client_slug, month, creators_count, creator_type, must_haves, kids_on_camera, alcohol, other_disclosures, answered_by, answered_at";

const pad = (n: number) => String(n).padStart(2, "0");

/** The day of the month (1 to 31) of the third Monday in a month. monthIndex is 0 for January. */
export function thirdMondayDay(year: number, monthIndex: number): number {
  const dow = new Date(year, monthIndex, 1).getDay();
  const firstMonday = 1 + ((8 - dow) % 7);
  return firstMonday + 14;
}

/** True on the third Monday of the month, in the date's own calendar. */
export function isThirdMonday(d: Date): boolean {
  return d.getDay() === 1 && d.getDate() === thirdMondayDay(d.getFullYear(), d.getMonth());
}

/** The next third Monday on or after a date, as YYYY-MM-DD. */
export function nextThirdMonday(from: Date): string {
  let y = from.getFullYear();
  let m = from.getMonth();
  for (let i = 0; i < 2; i += 1) {
    const day = thirdMondayDay(y, m);
    const candidate = new Date(y, m, day);
    if (candidate >= new Date(from.getFullYear(), from.getMonth(), from.getDate())) return `${y}-${pad(m + 1)}-${pad(day)}`;
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return `${y}-${pad(m + 1)}-${pad(thirdMondayDay(y, m))}`;
}

/** The month the request is about: the month after the date. */
export function needsMonth(from: Date): string {
  const d = new Date(from.getFullYear(), from.getMonth() + 1, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function needsUrl(token: string, month: string, origin?: string): string {
  return `${publicLinkUrl("creator-needs", token, origin)}?month=${encodeURIComponent(month)}`;
}

export interface NeedsForm {
  creators_count: string;
  creator_type: string;
  must_haves: string;
  kids_on_camera: boolean;
  alcohol: boolean;
  other_disclosures: string;
}

export const EMPTY_NEEDS_FORM: NeedsForm = { creators_count: "", creator_type: "", must_haves: "", kids_on_camera: false, alcohol: false, other_disclosures: "" };

/** The form to the values sent, or the message to show. */
export function needsFormProblem(f: NeedsForm): { count: number } | { error: string } {
  const t = f.creators_count.trim();
  if (!/^\d{1,2}$/.test(t) || Number(t) > 50) return { error: "Enter how many creators, from 0 to 50." };
  if (f.creator_type.length > 300) return { error: "Keep the creator type under 300 characters." };
  if (f.must_haves.length > 2000) return { error: "Keep the must-haves under 2000 characters." };
  if (f.other_disclosures.length > 1000) return { error: "Keep the other disclosures under 1000 characters." };
  return { count: Number(t) };
}

export function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export interface ClientLink {
  name: string;
  token: string;
}

/** The Slack post the Zapier workflow sends on the third Monday: one form link per client. */
export function slackPostText(month: string, links: ClientLink[], origin?: string): string {
  const lines = links.map((l) => `- ${l.name}: ${needsUrl(l.token, month, origin)}`);
  return `Creator needs for ${monthName(month)}. Strategists, please fill in the short form for your client (how many creators, type, must-haves, and any disclosures like kids on camera or alcohol):\n${lines.join("\n")}`;
}

/** Needs for one month, clients in name order. */
export function needsByClient(needs: CreatorNeed[], month: string): Map<string, CreatorNeed> {
  return new Map(needs.filter((n) => n.month === month).map((n) => [n.client_slug, n]));
}

export function disclosuresText(n: Pick<CreatorNeed, "kids_on_camera" | "alcohol" | "other_disclosures">): string {
  const parts = [n.kids_on_camera ? "Kids on camera" : null, n.alcohol ? "Alcohol" : null, n.other_disclosures?.trim() || null].filter(Boolean);
  return parts.length ? parts.join(", ") : "None";
}
