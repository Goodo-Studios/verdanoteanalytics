// A small Google Calendar client for shoot-calendar-sync (US-040). Signs in with an OAuth refresh
// token (the same kind of credential the old dashboard's sync job used), then reads and writes
// events on one calendar. fetch is injectable so the tests never reach Google.
import { MANAGED_KEY, MANAGED_VALUE, SHOOT_ID_KEY, type CalendarEvent, type EventBody } from "./shoot-calendar.ts";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  calendarId: string;
}

export class GoogleCalendarError extends Error {
  constructor(public step: string, public status: number) {
    super(`Google Calendar ${step} failed (${status})`);
  }
}

export interface CalendarApi {
  get(eventId: string): Promise<CalendarEvent | null>;
  insert(body: EventBody): Promise<string>;
  patch(eventId: string, body: EventBody): Promise<void>;
  remove(eventId: string): Promise<void>;
  /** Events this app manages, optionally only those of one shoot or from a date on. */
  listOwned(opts?: { shootId?: string; timeMin?: string }): Promise<CalendarEvent[]>;
}

const API = "https://www.googleapis.com/calendar/v3";

export function googleCalendar(cfg: GoogleConfig, fetchFn: Fetch = fetch): CalendarApi {
  let token: string | null = null;
  const base = `${API}/calendars/${encodeURIComponent(cfg.calendarId)}/events`;

  async function accessToken(): Promise<string> {
    if (token) return token;
    const res = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: "refresh_token" }).toString(),
    });
    if (!res.ok) { await res.body?.cancel(); throw new GoogleCalendarError("sign-in", res.status); }
    const j = await res.json();
    if (typeof j?.access_token !== "string") throw new GoogleCalendarError("sign-in", 502);
    token = j.access_token as string;
    return token;
  }

  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    return await fetchFn(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" } });
  }

  return {
    async get(eventId) {
      const res = await call(`${base}/${encodeURIComponent(eventId)}`);
      if (res.status === 404 || res.status === 410) { await res.body?.cancel(); return null; }
      if (!res.ok) { await res.body?.cancel(); throw new GoogleCalendarError("read", res.status); }
      return await res.json() as CalendarEvent;
    },
    async insert(body) {
      const res = await call(base, { method: "POST", body: JSON.stringify(body) });
      if (!res.ok) { await res.body?.cancel(); throw new GoogleCalendarError("create", res.status); }
      const j = await res.json();
      if (typeof j?.id !== "string") throw new GoogleCalendarError("create", 502);
      return j.id as string;
    },
    async patch(eventId, body) {
      const res = await call(`${base}/${encodeURIComponent(eventId)}`, { method: "PATCH", body: JSON.stringify(body) });
      await res.body?.cancel();
      if (!res.ok) throw new GoogleCalendarError("update", res.status);
    },
    async remove(eventId) {
      const res = await call(`${base}/${encodeURIComponent(eventId)}`, { method: "DELETE" });
      await res.body?.cancel();
      if (!res.ok && res.status !== 404 && res.status !== 410) throw new GoogleCalendarError("delete", res.status);
    },
    async listOwned(opts = {}) {
      const out: CalendarEvent[] = [];
      let pageToken: string | null = null;
      for (let page = 0; page < 50; page++) {
        const q = new URLSearchParams({ maxResults: "250", showDeleted: "false" });
        q.append("privateExtendedProperty", `${MANAGED_KEY}=${MANAGED_VALUE}`);
        if (opts.shootId) q.append("privateExtendedProperty", `${SHOOT_ID_KEY}=${opts.shootId}`);
        if (opts.timeMin) q.set("timeMin", opts.timeMin);
        if (pageToken) q.set("pageToken", pageToken);
        const res = await call(`${base}?${q}`);
        if (!res.ok) { await res.body?.cancel(); throw new GoogleCalendarError("list", res.status); }
        const j = await res.json();
        for (const e of (j?.items ?? []) as CalendarEvent[]) if (e?.id) out.push(e);
        pageToken = typeof j?.nextPageToken === "string" ? j.nextPageToken : null;
        if (!pageToken) break;
      }
      return out;
    },
  };
}
