// The monthly creator-needs Slack post as plain text. Same wording as the panel's "Copy the Slack
// post" button (src/features/dashboard/creatorNeedsModel.ts slackPostText), so Slack gets one text
// whichever way it is built.

const pad = (n: number) => String(n).padStart(2, "0");

/** The month the request is about: the month after the date's own calendar month (YYYY-MM). */
export function nextMonth(year: number, monthIndex: number): string {
  const d = new Date(Date.UTC(year, monthIndex + 1, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** The calendar date in Los Angeles for a moment, as [year, monthIndex]. */
export function laYearMonth(ms: number): [number, number] {
  const [y, m] = new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }).split("-").map(Number);
  return [y, m - 1];
}

export function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export interface ClientLink {
  name: string;
  token: string;
}

export function needsUrl(origin: string, token: string, month: string): string {
  return `${origin.replace(/\/$/, "")}/creator-needs/${token}?month=${encodeURIComponent(month)}`;
}

export function slackPostText(month: string, links: ClientLink[], origin: string): string {
  const lines = links.map((l) => `- ${l.name}: ${needsUrl(origin, l.token, month)}`);
  return `Creator needs for ${monthName(month)}. Strategists, please fill in the short form for your client (how many creators, type, must-haves, and any disclosures like kids on camera or alcohol):\n${lines.join("\n")}`;
}

/** Constant-time comparison of two strings (the header secret against the stored one). */
export function sameSecret(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
