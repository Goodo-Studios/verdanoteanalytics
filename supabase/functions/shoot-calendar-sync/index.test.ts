// US-040: one Google Calendar event per shoot. Run: deno test --allow-all supabase/functions/shoot-calendar-sync/
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { ShootStore } from "./index.ts";
import { GoogleCalendarError, googleCalendar, type CalendarApi } from "../_shared/google-calendar.ts";
import {
  FINGERPRINT_KEY,
  MANAGED_KEY,
  SHOOT_ID_KEY,
  buildEventBody,
  eventDrift,
  parseWrapTime,
  scheduleLines,
  shootTimes,
  weOwn,
  type CalendarEvent,
  type EventBody,
  type ShootForCalendar,
} from "../_shared/shoot-calendar.ts";

Deno.env.set("SHOOT_CALENDAR_SYNC_NO_SERVE", "1");
const { handler } = await import("./index.ts");

const SHOOT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const TOKEN = "abcdefghijklmnopqrstuvwxyz0123456789ABCD";
const SECRETS: Record<string, string> = {
  GOOGLE_CALENDAR_CLIENT_ID: "cid",
  GOOGLE_CALENDAR_CLIENT_SECRET: "csecret",
  GOOGLE_CALENDAR_REFRESH_TOKEN: "rtoken",
  GOOGLE_CALENDAR_ID: "cal@group.calendar.google.com",
};

const shoot = (extra: Partial<ShootForCalendar> = {}): ShootForCalendar => ({
  id: SHOOT_ID,
  client_slug: "bearaby",
  client_name: "Bearaby",
  shoot_date: "2026-12-20",
  location: "Studio A",
  google_calendar_event_id: null,
  call_sheets: [{ token: TOKEN, call_time: "07:30:00", wrap_time_estimate: "5pm", location_name: "Echo Park house", location_address: "123 Main St, Los Angeles", revoked: false, created_at: "2026-12-10T00:00:00Z" }],
  blocks: [],
  ...extra,
});

/** An event as Google returns it after Verdanote wrote `body`. */
const asEvent = (id: string, body: EventBody): CalendarEvent => ({
  id, summary: body.summary, location: body.location, description: body.description, start: body.start, end: body.end, extendedProperties: body.extendedProperties,
});

function fakeStore(shoots: ShootForCalendar[], switchOn = true) {
  const rows = new Map(shoots.map((s) => [s.id, { ...s }]));
  const writes: [string, string | null][] = [];
  const synced: string[] = [];
  const failed: [string, string][] = [];
  const overwrites: [string, string[]][] = [];
  const store: ShootStore = {
    markSynced: (id) => { synced.push(id); return Promise.resolve(); },
    markFailed: (id, message) => { failed.push([id, message]); return Promise.resolve(); },
    logOverwrite: (id, fields) => { overwrites.push([id, fields]); return Promise.resolve(); },
    switchEnabled: (name) => Promise.resolve(switchOn && name === "shoot_calendar_sync"),
    loadShoot: (id) => Promise.resolve(rows.get(id) ?? null),
    loadShootsFrom: (date) => Promise.resolve([...rows.values()].filter((s) => s.shoot_date >= date)),
    eventIds: () => Promise.resolve(new Map([...rows.values()].map((s) => [s.id, s.google_calendar_event_id]))),
    setEventId: (id, ev) => {
      writes.push([id, ev]);
      const r = rows.get(id);
      if (r) r.google_calendar_event_id = ev;
      return Promise.resolve();
    },
  };
  return { store, writes, rows, synced, failed, overwrites };
}

function fakeCalendar(events: CalendarEvent[] = []) {
  const byId = new Map(events.map((e) => [e.id, e]));
  const log: string[] = [];
  let n = 0;
  const cal: CalendarApi & { log: string[]; byId: Map<string, CalendarEvent> } = {
    log,
    byId,
    get: (id) => { log.push(`get ${id}`); return Promise.resolve(byId.get(id) ?? null); },
    insert: (body: EventBody) => {
      const id = `new${++n}`;
      log.push(`insert ${id}`);
      byId.set(id, asEvent(id, body));
      return Promise.resolve(id);
    },
    patch: (id, body) => { log.push(`patch ${id}`); byId.set(id, asEvent(id, body)); return Promise.resolve(); },
    remove: (id) => { log.push(`delete ${id}`); byId.delete(id); return Promise.resolve(); },
    listOwned: (opts = {}) => {
      log.push(`list ${opts.shootId ?? "all"}`);
      return Promise.resolve([...byId.values()].filter((e) => e.extendedProperties?.private?.[MANAGED_KEY] === "shoot" && (!opts.shootId || e.extendedProperties?.private?.[SHOOT_ID_KEY] === opts.shootId)));
    },
  };
  return cal;
}

const post = (body: unknown) => new Request("http://x/shoot-calendar-sync", { method: "POST", body: JSON.stringify(body) });
const env = (extra: Record<string, string | undefined> = {}) => (n: string) => ({ ...SECRETS, ...extra } as Record<string, string | undefined>)[n];
const deps = (o: { who?: "service" | "staff"; store?: ShootStore; calendar?: CalendarApi; env?: (n: string) => string | undefined } = {}) => ({
  authorize: () => Promise.resolve(o.who ?? "staff"),
  env: o.env ?? env(),
  store: o.store,
  calendar: o.calendar,
  today: () => "2026-12-12",
});

// ---------------------------------------------------------------- the event
Deno.test("event: client, date, call time, location and the call sheet link", async () => {
  const b = await buildEventBody(shoot(), "https://www.verdanote.com/");
  assertEquals(b.summary, "Bearaby shoot");
  assertEquals(b.location, "Echo Park house, 123 Main St, Los Angeles");
  assertEquals(b.start, { date: null, dateTime: "2026-12-20T07:30:00", timeZone: "America/Los_Angeles" });
  assertEquals(b.end, { date: null, dateTime: "2026-12-20T17:00:00", timeZone: "America/Los_Angeles" });
  assert(b.description.includes("Call time: 7:30 AM"));
  assert(b.description.includes("Location: Echo Park house, 123 Main St, Los Angeles"));
  assert(b.description.includes(`Call sheet: https://www.verdanote.com/call-sheet/${TOKEN}`));
  assertEquals(b.extendedProperties.private[MANAGED_KEY], "shoot");
  assertEquals(b.extendedProperties.private[SHOOT_ID_KEY], SHOOT_ID);
  assertEquals(b.extendedProperties.private[FINGERPRINT_KEY].length, 16);
  assert(!b.description.includes("—"), "no em dash");
});

Deno.test("event: all day with no call time or schedule, and no link for a revoked call sheet", async () => {
  const b = await buildEventBody(shoot({ call_sheets: [{ token: TOKEN, call_time: null, wrap_time_estimate: null, location_name: null, location_address: null, revoked: true }] }));
  assertEquals(b.start, { date: "2026-12-20", dateTime: null });
  assertEquals(b.end, { date: "2026-12-21", dateTime: null });
  assertEquals(b.location, "Studio A");
  assert(b.description.includes("Call sheet: not made yet"));
  assert(!b.description.includes(TOKEN));
});

Deno.test("event: the schedule sets the end, and the call time wins for the start", () => {
  const s = shoot({ blocks: [{ start_time: "08:00:00", end_time: "12:00:00" }, { start_time: "13:00:00", end_time: "18:30:00" }] });
  assertEquals(shootTimes(s, s.call_sheets[0]), { start: 450, end: 1110 });
  const noCall = shoot({ call_sheets: [], blocks: [{ start_time: "09:15:00", end_time: null }] });
  assertEquals(shootTimes(noCall, null), { start: 555, end: 555 + 480 });
});

Deno.test("event: wrap times as people type them", () => {
  assertEquals(parseWrapTime("6pm", 420), 18 * 60);
  assertEquals(parseWrapTime("6:30 PM", 420), 18 * 60 + 30);
  assertEquals(parseWrapTime("18:00", 420), 18 * 60);
  assertEquals(parseWrapTime("around 5", 420), 17 * 60);
  assertEquals(parseWrapTime("11am", 420), 11 * 60);
  assertEquals(parseWrapTime("TBD", 420), null);
});

Deno.test("event: a change to the shoot changes the fingerprint", async () => {
  const a = await buildEventBody(shoot());
  const b = await buildEventBody(shoot({ shoot_date: "2026-12-21" }));
  assert(a.extendedProperties.private[FINGERPRINT_KEY] !== b.extendedProperties.private[FINGERPRINT_KEY]);
  assertEquals(a.extendedProperties.private[FINGERPRINT_KEY], (await buildEventBody(shoot())).extendedProperties.private[FINGERPRINT_KEY]);
});

// ---------------------------------------------------------------- off until connected
Deno.test("not connected: names the missing secrets and touches nothing", async () => {
  const cal = fakeCalendar();
  const { store, writes } = fakeStore([shoot()]);
  const res = await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal, env: env({ GOOGLE_CALENDAR_REFRESH_TOKEN: undefined, GOOGLE_CALENDAR_ID: " " }) }));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { status: "not_configured", missing: ["GOOGLE_CALENDAR_REFRESH_TOKEN", "GOOGLE_CALENDAR_ID"] });
  assertEquals(cal.log, []);
  assertEquals(writes, []);
});

Deno.test("switch off: does nothing", async () => {
  const cal = fakeCalendar();
  const { store } = fakeStore([shoot()], false);
  const res = await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }));
  assertEquals(await res.json(), { status: "switch_off" });
  assertEquals(cal.log, []);
});

Deno.test("access: refused callers get the gate's answer, a bad body is 400, the sweep is service only", async () => {
  const res = await handler(post({ shoot_id: SHOOT_ID }), { authorize: () => Promise.resolve(new Response("{}", { status: 403 })), env: env() });
  assertEquals(res.status, 403);
  assertEquals((await handler(post({ shoot_id: "nope" }), deps())).status, 400);
  assertEquals((await handler(post({}), deps())).status, 400);
  assertEquals((await handler(post({ sweep: true }), deps({ who: "staff" }))).status, 403);
  assertEquals((await handler(new Request("http://x", { method: "GET" }), deps())).status, 405);
});

// ---------------------------------------------------------------- one shoot
Deno.test("a new shoot gets an event and its id is saved", async () => {
  const cal = fakeCalendar();
  const { store, writes } = fakeStore([shoot()]);
  const res = await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }));
  assertEquals(await res.json(), { status: "ok", result: "created", event_id: "new1" });
  assertEquals(writes, [[SHOOT_ID, "new1"]]);
});

Deno.test("an unchanged shoot is left alone; a moved one is patched in place", async () => {
  const body = await buildEventBody(shoot());
  const cal = fakeCalendar([asEvent("ev1", body)]);
  const { store, rows, writes } = fakeStore([shoot({ google_calendar_event_id: "ev1" })]);
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "unchanged");
  rows.get(SHOOT_ID)!.shoot_date = "2026-12-22";
  assertEquals(await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json(), { status: "ok", result: "updated", event_id: "ev1" });
  assert(cal.log.includes("patch ev1"));
  assertEquals(writes, []);
});

Deno.test("an event the old dashboard made (same keys) is taken over, not duplicated", async () => {
  const cal = fakeCalendar([{ id: "old1", extendedProperties: { private: { [FINGERPRINT_KEY]: "0000000000000000", [MANAGED_KEY]: "shoot", [SHOOT_ID_KEY]: SHOOT_ID } } }]);
  const { store } = fakeStore([shoot({ google_calendar_event_id: "old1" })]);
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "updated");
  assert(!cal.log.some((l) => l.startsWith("insert")));
});

Deno.test("an event that is not ours, or was deleted in Google, is never changed: a new one is made", async () => {
  const cal = fakeCalendar([{ id: "personal", extendedProperties: { private: {} } }, { id: "gone", status: "cancelled", extendedProperties: { private: { [FINGERPRINT_KEY]: "x" } } }]);
  const { store, writes, rows } = fakeStore([shoot({ google_calendar_event_id: "personal" })]);
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "created");
  assert(!cal.log.includes("patch personal") && !cal.log.includes("delete personal"));
  rows.get(SHOOT_ID)!.google_calendar_event_id = "gone";
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "created");
  assertEquals(writes.length, 2);
});

Deno.test("a deleted (cancelled) shoot has its event removed", async () => {
  const body = await buildEventBody(shoot());
  const cal = fakeCalendar([
    { id: "ev1", extendedProperties: body.extendedProperties },
    { id: "other", extendedProperties: { private: { ...body.extendedProperties.private, [SHOOT_ID_KEY]: OTHER_ID } } },
  ]);
  const { store } = fakeStore([]);
  assertEquals(await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json(), { status: "ok", result: "deleted", count: 1 });
  assert(cal.byId.has("other"));
  assert(!cal.byId.has("ev1"));
});

// ---------------------------------------------------------------- the sweep
Deno.test("sweep: syncs every shoot and deletes events of gone shoots and spares, never others", async () => {
  const kept = await buildEventBody(shoot({ id: OTHER_ID }));
  const cal = fakeCalendar([
    asEvent("keep", kept),
    { id: "orphan", extendedProperties: { private: { [FINGERPRINT_KEY]: "x", [MANAGED_KEY]: "shoot", [SHOOT_ID_KEY]: "33333333-3333-4333-8333-333333333333" } } },
    { id: "spare", extendedProperties: { private: { [FINGERPRINT_KEY]: "x", [MANAGED_KEY]: "shoot", [SHOOT_ID_KEY]: OTHER_ID } } },
    { id: "personal", extendedProperties: { private: { [MANAGED_KEY]: "shoot" } } },
  ]);
  const { store } = fakeStore([shoot(), shoot({ id: OTHER_ID, google_calendar_event_id: "keep" }), shoot({ id: "44444444-4444-4444-8444-444444444444", shoot_date: "2026-10-01" })]);
  const res = await handler(post({ sweep: true }), deps({ who: "service", store, calendar: cal }));
  assertEquals(await res.json(), { status: "ok", created: 1, updated: 0, unchanged: 1, deleted: 2, failed: 0 });
  assert(cal.byId.has("keep") && cal.byId.has("personal") && cal.byId.has("new1"));
  assert(!cal.byId.has("orphan") && !cal.byId.has("spare"));
});

Deno.test("errors: a Google failure answers 502, anything else 500, with no detail", async () => {
  const cal = fakeCalendar();
  cal.insert = () => Promise.reject(new (class extends Error {})("boom"));
  const { store } = fakeStore([shoot()]);
  assertEquals((await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).status, 500);
  const failing = googleCalendar({ clientId: "a", clientSecret: "b", refreshToken: "c", calendarId: "d" }, () => Promise.resolve(new Response("{}", { status: 400 })));
  const res = await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: failing }));
  assertEquals(res.status, 502);
  assertEquals(await res.json(), { error: "google_error", step: "sign-in", google_status: 400 });
});

// ---------------------------------------------------------------- the Google client
Deno.test("google client: refreshes once, filters to managed events of one shoot, pages, and treats 404 as gone", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return Promise.resolve(Response.json({ access_token: "at" }));
    if (url.includes("pageToken=p2")) return Promise.resolve(Response.json({ items: [{ id: "b" }] }));
    if (url.includes("/events?")) return Promise.resolve(Response.json({ items: [{ id: "a" }], nextPageToken: "p2" }));
    if (url.endsWith("/events/missing")) return Promise.resolve(new Response("", { status: 404 }));
    return Promise.resolve(Response.json({ id: "x" }));
  };
  const g = googleCalendar({ clientId: "cid", clientSecret: "cs", refreshToken: "rt", calendarId: "cal@group.calendar.google.com" }, fetchFn);
  const listed = await g.listOwned({ shootId: SHOOT_ID });
  assertEquals(listed.map((e) => e.id), ["a", "b"]);
  assertEquals(await g.get("missing"), null);
  assertEquals(calls.filter((c) => c.url.includes("oauth2")).length, 1);
  const body = String(calls[0].init?.body);
  assert(body.includes("grant_type=refresh_token") && body.includes("refresh_token=rt"));
  const list = new URL(calls[1].url);
  assertEquals(list.pathname, "/calendar/v3/calendars/cal%40group.calendar.google.com/events");
  assertEquals(list.searchParams.getAll("privateExtendedProperty"), ["goodo_managed=shoot", `goodo_shoot_id=${SHOOT_ID}`]);
  assertEquals((calls[1].init?.headers as Record<string, string>).Authorization, "Bearer at");
  await g.remove("missing");
});

// ---------------------------------------------------------------- US-053: the schedule is the one source
const blocks = [
  { start_time: "13:00:00", end_time: "15:00:00", label: "Kitchen scenes", talent: ["Bo Kim"], crew: ["Ricky"] },
  { start_time: "08:00:00", end_time: "09:30:00", label: "Hair and makeup", talent: ["Bo Kim", "Ana Lee"], crew: [] },
  { start_time: "10:00:00", end_time: null, label: "Unfinished" },
];

Deno.test("US-053: the event lists the time blocks with their people, earliest first", async () => {
  assertEquals(scheduleLines(blocks), [
    "8:00 AM to 9:30 AM Hair and makeup (Ana Lee, Bo Kim)",
    "1:00 PM to 3:00 PM Kitchen scenes (Bo Kim; crew: Ricky)",
  ]);
  const b = await buildEventBody(shoot({ blocks }));
  assert(b.description.includes("Schedule:\n8:00 AM to 9:30 AM Hair and makeup (Ana Lee, Bo Kim)\n1:00 PM to 3:00 PM Kitchen scenes (Bo Kim; crew: Ricky)"));
  assertEquals(shootTimes(shoot({ blocks }), shoot({ blocks }).call_sheets[0]), { start: 450, end: 900 });
  assert(!(await buildEventBody(shoot())).description.includes("Schedule:"));
});

Deno.test("US-053: moving or deleting a block changes the event on the next sync", async () => {
  const before = shoot({ blocks, google_calendar_event_id: "ev1" });
  const cal = fakeCalendar([asEvent("ev1", await buildEventBody(before))]);
  const { store, rows, overwrites, synced } = fakeStore([before]);
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "unchanged");
  rows.get(SHOOT_ID)!.blocks = [{ ...blocks[0], start_time: "14:00:00", end_time: "17:30:00" }];
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "updated");
  assertEquals(cal.byId.get("ev1")!.end?.dateTime, "2026-12-20T17:30:00");
  assertEquals(overwrites, [], "our own change is not an overwrite");
  assertEquals(synced.length, 2);
});

Deno.test("US-053: a direct edit in Google Calendar is put back on the next sync and logged on the shoot", async () => {
  const s = shoot({ blocks, google_calendar_event_id: "ev1" });
  const body = await buildEventBody(s);
  const edited = asEvent("ev1", body);
  edited.summary = "Bearaby shoot (moved?)";
  edited.start = { dateTime: "2026-12-20T09:00:00-08:00" };
  const cal = fakeCalendar([edited]);
  const { store, overwrites } = fakeStore([s]);
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "updated");
  assertEquals(cal.byId.get("ev1")!.summary, "Bearaby shoot");
  assertEquals(cal.byId.get("ev1")!.start?.dateTime, "2026-12-20T07:30:00");
  assertEquals(overwrites, [[SHOOT_ID, ["title", "start"]]]);
  // Back in step: the next sync leaves it alone and logs nothing more.
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "unchanged");
  assertEquals(overwrites.length, 1);
});

Deno.test("US-053: the sweep also puts back direct edits", async () => {
  const s = shoot({ google_calendar_event_id: "ev1" });
  const edited = asEvent("ev1", await buildEventBody(s));
  edited.description = "Someone rewrote this";
  const cal = fakeCalendar([edited]);
  const { store, overwrites } = fakeStore([s]);
  const res = await (await handler(post({ sweep: true }), deps({ who: "service", store, calendar: cal }))).json();
  assertEquals(res.updated, 1);
  assertEquals(overwrites, [[SHOOT_ID, ["description"]]]);
});

Deno.test("US-053: Google's offset on a time is not a direct edit", async () => {
  const body = await buildEventBody(shoot());
  const e = asEvent("ev1", body);
  e.start = { dateTime: "2026-12-20T07:30:00-08:00" };
  e.end = { dateTime: "2026-12-20T17:00:00-08:00" };
  e.description = `${body.description}\n`;
  assertEquals(eventDrift(e, body), []);
  const allDay = await buildEventBody(shoot({ call_sheets: [] }));
  assertEquals(eventDrift(asEvent("x", allDay), allDay), []);
  assertEquals(eventDrift({ id: "x" }, allDay).sort(), ["description", "end", "location", "start", "title"].sort());
});

Deno.test("US-053: a failed calendar call is recorded on the shoot, and a later sync clears it", async () => {
  const s = shoot();
  const { store, failed, synced } = fakeStore([s]);
  const failing = googleCalendar({ clientId: "a", clientSecret: "b", refreshToken: "c", calendarId: "d" }, () => Promise.resolve(new Response("{}", { status: 503 })));
  assertEquals((await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: failing }))).status, 502);
  assertEquals(failed, [[SHOOT_ID, "Google Calendar sign-in failed (503)"]]);
  assertEquals(synced, []);
  // The sweep retries, and the next try works.
  const ok = await handler(post({ sweep: true }), deps({ who: "service", store, calendar: fakeCalendar() }));
  assertEquals((await ok.json()).created, 1);
  assertEquals(synced, [SHOOT_ID]);
});

Deno.test("US-053: in a sweep one failing shoot is recorded and the rest still sync", async () => {
  const bad = shoot({ id: OTHER_ID });
  const good = shoot();
  const cal = fakeCalendar();
  const realInsert = cal.insert;
  cal.insert = (body) => (body.extendedProperties.private[SHOOT_ID_KEY] === OTHER_ID ? Promise.reject(new GoogleCalendarError("create", 500)) : realInsert(body));
  const { store, failed, synced } = fakeStore([bad, good]);
  const res = await (await handler(post({ sweep: true }), deps({ who: "service", store, calendar: cal }))).json();
  assertEquals([res.created, res.failed], [1, 1]);
  assertEquals(failed, [[OTHER_ID, "Google Calendar create failed (500)"]]);
  assertEquals(synced, [SHOOT_ID]);
});

Deno.test("US-053: a deleted shoot's event is removed (the log and state go with the shoot)", async () => {
  const s = shoot({ google_calendar_event_id: "ev1" });
  const cal = fakeCalendar([asEvent("ev1", await buildEventBody(s))]);
  const { store, rows, failed, synced } = fakeStore([s]);
  rows.delete(SHOOT_ID);
  assertEquals((await (await handler(post({ shoot_id: SHOOT_ID }), deps({ store, calendar: cal }))).json()).result, "deleted");
  assert(!cal.byId.has("ev1"));
  assertEquals([failed, synced], [[], []]);
});

Deno.test("ownership is the fingerprint key only", () => {
  assert(weOwn({ id: "a", extendedProperties: { private: { [FINGERPRINT_KEY]: "x" } } }));
  assert(!weOwn({ id: "a", extendedProperties: { private: { [MANAGED_KEY]: "shoot" } } }));
  assert(!weOwn({ id: "a" }));
});
