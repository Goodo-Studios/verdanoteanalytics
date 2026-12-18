// US-040: one Google Calendar event per shoot. Pure pieces (no network, no database): what the event
// says, when it starts and ends, and whether an event on the calendar is one Verdanote manages.
//
// The keys in extendedProperties.private are the ones the old dashboard's sync job used
// (companies/goodo-studios/scripts/google-calendar/sync_shoot_calendar.py in HQ), on purpose: the
// shoots copied from the old app keep their google_calendar_event_id, so Verdanote picks up the same
// events on the same calendar instead of making a second one per shoot. The fingerprint key's
// presence is the ownership test; an event without it is never changed or deleted.

export const FINGERPRINT_KEY = "goodo_shoot_fingerprint";
export const MANAGED_KEY = "goodo_managed";
export const MANAGED_VALUE = "shoot";
export const SHOOT_ID_KEY = "goodo_shoot_id";
export const TIME_ZONE = "America/Los_Angeles";
export const DEFAULT_SITE_URL = "https://www.verdanote.com";
/** Without a wrap time or schedule, a timed shoot is shown as this many hours from call time. */
export const DEFAULT_LENGTH_HOURS = 8;

export interface ShootCallSheet {
  token: string | null;
  call_time: string | null;
  wrap_time_estimate: string | null;
  location_name: string | null;
  location_address: string | null;
  revoked: boolean;
  created_at?: string | null;
}

export interface ShootForCalendar {
  id: string;
  client_slug: string;
  client_name: string | null;
  shoot_date: string;
  location: string | null;
  google_calendar_event_id: string | null;
  call_sheets: ShootCallSheet[];
  /** US-053: the shoot's time blocks, with the talent and crew attached to each. The one place the schedule is typed. */
  blocks: ShootBlockForCalendar[];
}

export interface ShootBlockForCalendar {
  start_time: string | null;
  end_time: string | null;
  label?: string | null;
  talent?: string[];
  crew?: string[];
}

export interface EventTime {
  date: string | null;
  dateTime: string | null;
  timeZone?: string;
}

export interface EventBody {
  summary: string;
  location: string;
  description: string;
  start: EventTime;
  end: EventTime;
  extendedProperties: { private: Record<string, string> };
}

export interface CalendarEvent {
  id: string;
  status?: string;
  /** The fields Verdanote writes, as Google returns them. Used to spot a direct edit (US-053). */
  summary?: string;
  location?: string;
  description?: string;
  start?: { date?: string | null; dateTime?: string | null };
  end?: { date?: string | null; dateTime?: string | null };
  extendedProperties?: { private?: Record<string, string> };
}

/** Minutes after midnight of "HH:MM" or "HH:MM:SS", or null. */
export function minutesOf(value: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec((value ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/**
 * A wrap estimate as typed on the call sheet ("6pm", "6:30 PM", "18:00", "around 5"), in minutes.
 * With no am or pm, an hour before the call time is read as the afternoon.
 */
export function parseWrapTime(text: string | null | undefined, callMinutes: number | null): number | null {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/i.exec(text ?? "");
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  const ampm = m[3]?.toLowerCase().replace(/\./g, "");
  if (ampm === "pm" && h < 12) h += 12;
  else if (ampm === "am" && h === 12) h = 0;
  else if (!ampm && callMinutes !== null && h * 60 + min <= callMinutes && h < 12) h += 12;
  return h * 60 + min;
}

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "7:00 AM" for 420. */
export function clockLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The shoot's live call sheet: not revoked, newest first. */
export function liveCallSheet(s: ShootForCalendar): ShootCallSheet | null {
  const live = s.call_sheets.filter((c) => !c.revoked);
  live.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  return live[0] ?? null;
}

/** Start and end of the shoot in minutes, or null for an all-day event. */
export function shootTimes(s: ShootForCalendar, sheet: ShootCallSheet | null): { start: number; end: number } | null {
  const starts = s.blocks.map((b) => minutesOf(b.start_time)).filter((v): v is number => v !== null);
  const ends = s.blocks.map((b) => minutesOf(b.end_time)).filter((v): v is number => v !== null);
  const call = minutesOf(sheet?.call_time);
  const start = call ?? (starts.length ? Math.min(...starts) : null);
  if (start === null) return null;
  const lastBlock = ends.length ? Math.max(...ends) : null;
  const wrap = parseWrapTime(sheet?.wrap_time_estimate, start);
  let end = lastBlock !== null && lastBlock > start ? lastBlock : wrap !== null && wrap > start ? wrap : start + DEFAULT_LENGTH_HOURS * 60;
  if (end > 23 * 60 + 59) end = 23 * 60 + 59;
  return { start, end };
}

export function callSheetUrl(token: string | null | undefined, siteUrl: string): string | null {
  if (!token || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  return `${siteUrl.replace(/\/+$/, "")}/call-sheet/${token}`;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * One line per time block, earliest first: "7:30 AM to 9:00 AM Hair (Ana; crew: Ricky)".
 * Blocks without both times are left out. The calendar shows the schedule from the same blocks as the call sheet.
 */
export function scheduleLines(blocks: ShootBlockForCalendar[]): string[] {
  return blocks
    .map((b) => ({ b, start: minutesOf(b.start_time), end: minutesOf(b.end_time) }))
    .filter((x): x is { b: ShootBlockForCalendar; start: number; end: number } => x.start !== null && x.end !== null)
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.b.label ?? "").localeCompare(b.b.label ?? ""))
    .map(({ b, start, end }) => {
      const talent = (b.talent ?? []).slice().sort().join(", ");
      const crew = (b.crew ?? []).slice().sort().join(", ");
      const people = [talent, crew ? `crew: ${crew}` : ""].filter(Boolean).join("; ");
      const who = people ? ` (${people})` : "";
      return `${clockLabel(start)} to ${clockLabel(end)} ${(b.label ?? "").trim() || "Block"}${who}`;
    });
}

const wall = (t: { date?: string | null; dateTime?: string | null } | undefined): string => (t?.dateTime ? t.dateTime.slice(0, 19) : t?.date ?? "");

/**
 * Which of the fields Verdanote writes an event on the calendar no longer matches (US-053: a direct
 * edit in Google Calendar). Compared by wall-clock time and trimmed text; Google adds an offset to
 * times and may add trailing whitespace. Empty means the event is as Verdanote wrote it.
 */
export function eventDrift(event: CalendarEvent, body: EventBody): string[] {
  const out: string[] = [];
  const same = (a: string | undefined, b: string) => (a ?? "").trim() === b.trim();
  if (!same(event.summary, body.summary)) out.push("title");
  if (!same(event.location, body.location)) out.push("location");
  if (!same(event.description, body.description)) out.push("description");
  if (wall(event.start) !== wall(body.start)) out.push("start");
  if (wall(event.end) !== wall(body.end)) out.push("end");
  return out;
}

/** The event for one shoot: client, date, call time, location and the call sheet link. */
export async function buildEventBody(s: ShootForCalendar, siteUrl = DEFAULT_SITE_URL): Promise<EventBody> {
  const client = (s.client_name ?? "").trim() || s.client_slug;
  const sheet = liveCallSheet(s);
  const place = [sheet?.location_name, sheet?.location_address].map((v) => (v ?? "").trim()).filter(Boolean);
  const location = place.length ? [...new Set(place)].join(", ") : (s.location ?? "").trim();
  const times = shootTimes(s, sheet);
  const link = callSheetUrl(sheet?.token, siteUrl);

  const lines = [`Shoot for ${client}.`];
  if (times) lines.push(`Call time: ${clockLabel(times.start)}`);
  if (location) lines.push(`Location: ${location}`);
  lines.push(link ? `Call sheet: ${link}` : "Call sheet: not made yet");
  const schedule = scheduleLines(s.blocks);
  if (schedule.length) lines.push("", "Schedule:", ...schedule);
  lines.push("", "Made by Verdanote from the shoot. Edit the shoot in Verdanote; changes made here are replaced.");

  const start: EventTime = times
    ? { date: null, dateTime: `${s.shoot_date}T${hhmm(times.start)}:00`, timeZone: TIME_ZONE }
    : { date: s.shoot_date, dateTime: null };
  const end: EventTime = times
    ? { date: null, dateTime: `${s.shoot_date}T${hhmm(times.end)}:00`, timeZone: TIME_ZONE }
    : { date: nextDay(s.shoot_date), dateTime: null };

  const content = { summary: `${client} shoot`, location, description: lines.join("\n"), start, end };
  const fingerprint = (await sha256Hex(JSON.stringify(content))).slice(0, 16);
  return {
    ...content,
    extendedProperties: { private: { [FINGERPRINT_KEY]: fingerprint, [MANAGED_KEY]: MANAGED_VALUE, [SHOOT_ID_KEY]: s.id } },
  };
}

export function privateProps(e: CalendarEvent | null | undefined): Record<string, string> {
  return e?.extendedProperties?.private ?? {};
}

/** Only events Verdanote (or the old dashboard) made are ever changed or deleted. */
export function weOwn(e: CalendarEvent | null | undefined): boolean {
  return !!e && FINGERPRINT_KEY in privateProps(e);
}

export const REQUIRED_SECRETS = ["GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET", "GOOGLE_CALENDAR_REFRESH_TOKEN", "GOOGLE_CALENDAR_ID"] as const;

/** Names of the Google secrets that are not set. Empty means connected. */
export function missingSecrets(env: (name: string) => string | undefined): string[] {
  return REQUIRED_SECRETS.filter((n) => !(env(n) ?? "").trim());
}
