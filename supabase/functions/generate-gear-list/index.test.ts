// Tests for generate-gear-list (US-016) and _shared/gear-list.ts. The model is a stubbed fetch and
// the database an in-memory store; nothing reaches the network. Covered:
//   * gate: staff for one sheet; the service role only for the daily run; 401 passthrough
//   * fail closed 503 without GEMINI_API_KEY (no request, no read)
//   * the shot list, shot count, day length and notes go to the model
//   * the battery line comes from the day's length, whatever the model says
//   * a reviewed or edited list is not replaced unless replace; no shots is a 422
//   * the daily run drafts only sheets two days out with shots and no gear, and never replaces
//   * a refusal, bad output or provider error changes nothing
//
//   deno test -A supabase/functions/generate-gear-list/index.test.ts
import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { BATTERY_ITEM, batteriesForDay, dayLengthMinutes, type DraftGear, type GearInput, validateGear } from "../_shared/gear-list.ts";
import { CHECKLIST_MODEL, CHECKLIST_MODEL_URL } from "../_shared/checklist-model.ts";
import type { Caller } from "../_shared/internal-auth.ts";

Deno.env.set("GENERATE_GEAR_LIST_NO_SERVE", "1");
const { handler, twoDaysOut } = await import("./index.ts");

const STAFF: Caller = { kind: "user", isStaff: true, userId: "00000000-0000-4000-8000-0000000000e1", roles: ["employee"] };
const SERVICE: Caller = { kind: "service", isStaff: true, userId: null };
const SHEET_ID = "11111111-1111-4111-8111-111111111111";

const INPUT: GearInput = {
  shots: [
    { description: "Slow slider push-in on the blanket on the bed", est_minutes: 20, asset: "Asset 1" },
    { description: "Walking handheld follow from kitchen to sofa", est_minutes: 15, asset: "Asset 1" },
    { description: "Macro close-up of the label stitching", est_minutes: 10, asset: "Asset 2" },
  ],
  dayMinutes: 9 * 60,
  notes: "Camera/gear: bring the 85mm",
};

interface SheetState {
  revoked?: boolean;
  input?: GearInput;
  editedCount?: number;
  reviewed?: boolean;
  itemCount?: number;
}

function store(sheets: Record<string, SheetState | null> = { [SHEET_ID]: {} }, due: string[] = []) {
  const saved: { id: string; gear: DraftGear[] }[] = [];
  const asked: string[] = [];
  let loads = 0;
  return {
    saved,
    asked,
    get loads() {
      return loads;
    },
    load(id: string) {
      loads++;
      const s = sheets[id];
      if (!s) return Promise.resolve(null);
      return Promise.resolve({ revoked: s.revoked ?? false, input: s.input ?? INPUT, revision: "first", shootId: SHEET_ID, itemCount: s.itemCount ?? 0, editedCount: s.editedCount ?? 0, reviewed: s.reviewed ?? false });
    },
    replace(id: string, gear: DraftGear[]) {
      saved.push({ id, gear });
      return Promise.resolve("saved" as const);
    },
    dueSheets(date: string) {
      asked.push(date);
      return Promise.resolve(due);
    },
  };
}

const reply = (gear: unknown, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify({ gear }) }] }],
    ...extra,
  }), { status: 200 });

function stubFetch(r: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  return { calls, fn: (url: string, init: RequestInit) => (calls.push({ url, init }), Promise.resolve(r())) };
}

const req = (body: unknown) => new Request("https://fn.test", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const env = (key: string | undefined) => (name: string) => (name === "GEMINI_API_KEY" ? key : undefined);

const MODEL_GEAR = [
  { item: "Cinema camera body", quantity: 1, category: "camera" },
  { item: "Slider", quantity: 1, category: "support" },
  { item: "Gimbal", quantity: 1, category: "support" },
  { item: "100mm macro lens", quantity: 1, category: "lens" },
  { item: "Camera batteries", quantity: 2, category: "power" },
  { item: "V-mount battery charger", quantity: 1, category: "power" },
  { item: "Sticks", quantity: 1, category: "teleport" },
];

Deno.test("drafts gear from the shot list, with batteries for the day's length", async () => {
  const s = store();
  const f = stubFetch(() => reply(MODEL_GEAR));
  const res = await handler(req({ call_sheet_id: SHEET_ID }), { resolveCaller: () => Promise.resolve(STAFF), env: env("sk"), fetch: f.fn, store: s });
  assertEquals(res.status, 200);
  assertEquals(f.calls[0].url, CHECKLIST_MODEL_URL);
  const sent = JSON.parse(String(f.calls[0].init.body));
  assertEquals(sent.model, CHECKLIST_MODEL);
  assertEquals(sent.store, false);
  const content: string = sent.input;
  assertStringIncludes(content, "\"shot_count\":3");
  assertStringIncludes(content, "\"day_length_minutes\":540");
  assertStringIncludes(content, "Macro close-up of the label stitching");
  assertStringIncludes(content, "bring the 85mm");
  assert(!content.includes("already_included"));
  const gear = s.saved[0].gear;
  // The model's "Camera batteries: 2" is replaced: 9 hours is 6 x 90 minutes, plus a spare.
  assertEquals(gear.filter((g) => /batter/i.test(g.item) && !/charger/i.test(g.item)), [{ item: BATTERY_ITEM, quantity: 7, category: "power" }]);
  assert(gear.some((g) => g.item === "V-mount battery charger"));
  assertEquals(gear.find((g) => g.item === "Sticks")?.category, "other");
  assertEquals((await res.json()).items, gear.length);
});

Deno.test("authored camera settings reach the model and keep required gear even when it omits them", async () => {
  const shot = { ...INPUT.shots[0], lens: "25mm", support: "dolly", camera_motion: "push in" };
  const s = store({ [SHEET_ID]: { input: { ...INPUT, shots: [shot, shot, INPUT.shots[1]] } } });
  const f = stubFetch(() => reply([{ item: "Cinema camera body", quantity: 1, category: "camera" }]));
  const res = await handler(req({ call_sheet_id: SHEET_ID }), {
    resolveCaller: () => Promise.resolve(STAFF), env: env("sk"), fetch: f.fn, store: s,
  });
  assertEquals(res.status, 200);
  const sent = JSON.parse(String(f.calls[0].init.body));
  const content = JSON.parse(sent.input.split("\n")[1]);
  assertEquals([content.shots[0].lens, content.shots[0].support, content.shots[0].camera_motion], ["25mm", "dolly", "push in"]);
  assertEquals(content.shots[2].lens, undefined);
  assertEquals(content.already_included, ["25mm lens", "Dolly"]);
  assertEquals(s.saved[0].gear.filter((item) => ["lens", "support"].includes(item.category ?? "")), [
    { item: "25mm lens", quantity: 1, category: "lens" },
    { item: "Dolly", quantity: 1, category: "support" },
  ]);
});

Deno.test("battery count follows the day's length", () => {
  assertEquals(dayLengthMinutes([{ start_time: "09:00:00", end_time: "11:00:00" }, { start_time: "13:00", end_time: "18:30" }]), 570);
  assertEquals(dayLengthMinutes([]), null);
  assertEquals(batteriesForDay(60), 2);
  assertEquals(batteriesForDay(570), 8);
  assertEquals(batteriesForDay(null), 7);
  assertEquals(validateGear([], 180).at(-1), { item: BATTERY_ITEM, quantity: 3, category: "power" });
});

Deno.test("asks before replacing a reviewed or edited list", async () => {
  for (const state of [{ reviewed: true }, { editedCount: 2 }]) {
    const s = store({ [SHEET_ID]: state });
    const f = stubFetch(() => reply(MODEL_GEAR));
    const deps = { resolveCaller: () => Promise.resolve(STAFF), env: env("sk"), fetch: f.fn, store: s };
    const first = await handler(req({ call_sheet_id: SHEET_ID }), deps);
    assertEquals(first.status, 409);
    assertEquals((await first.json()).error, "has_edits");
    assertEquals(f.calls.length, 0);
    assertEquals((await handler(req({ call_sheet_id: SHEET_ID, replace: true }), deps)).status, 200);
    assertEquals(s.saved.length, 1);
  }
});

Deno.test("gate: staff for one sheet, service role only for the daily run", async () => {
  const f = stubFetch(() => reply(MODEL_GEAR));
  const client = { kind: "user", isStaff: false, userId: "c", roles: ["client"] } as Caller;
  assertEquals((await handler(req({ call_sheet_id: SHEET_ID }), { resolveCaller: () => Promise.resolve(client), env: env("sk"), fetch: f.fn, store: store() })).status, 403);
  assertEquals((await handler(req({ call_sheet_id: SHEET_ID }), { resolveCaller: () => Promise.resolve(SERVICE), env: env("sk"), fetch: f.fn, store: store() })).status, 403);
  assertEquals((await handler(req({ auto: true }), { resolveCaller: () => Promise.resolve(STAFF), env: env("sk"), fetch: f.fn, store: store() })).status, 403);
  assertEquals((await handler(req({ auto: true }), { resolveCaller: () => Promise.resolve(new Response("no", { status: 401 })) })).status, 401);
  assertEquals(f.calls.length, 0);
});

Deno.test("fails closed without a key; no shots, missing or revoked sheets draft nothing", async () => {
  const s = store();
  assertEquals((await handler(req({ call_sheet_id: SHEET_ID }), { resolveCaller: () => Promise.resolve(STAFF), env: env(undefined), store: s })).status, 503);
  assertEquals(s.loads, 0);
  const cases: [Record<string, SheetState | null>, number][] = [
    [{ [SHEET_ID]: { input: { ...INPUT, shots: [] } } }, 422],
    [{ [SHEET_ID]: null }, 404],
    [{ [SHEET_ID]: { revoked: true } }, 409],
  ];
  for (const [sheets, status] of cases) {
    const st = store(sheets);
    const f = stubFetch(() => reply(MODEL_GEAR));
    assertEquals((await handler(req({ call_sheet_id: SHEET_ID }), { resolveCaller: () => Promise.resolve(STAFF), env: env("sk"), fetch: f.fn, store: st })).status, status);
    assertEquals(f.calls.length, 0);
  }
});

Deno.test("the daily run drafts sheets two days out that have shots and no gear, never replacing a list", async () => {
  const A = "22222222-2222-4222-8222-222222222221";
  const B = "22222222-2222-4222-8222-222222222222";
  const C = "22222222-2222-4222-8222-222222222223";
  const D = "22222222-2222-4222-8222-222222222224";
  const s = store({ [A]: {}, [B]: { reviewed: true }, [C]: { input: { ...INPUT, shots: [] } }, [D]: { itemCount: 1 } }, [A, B, C, D]);
  const f = stubFetch(() => reply(MODEL_GEAR));
  const res = await handler(req({ auto: true }), {
    resolveCaller: () => Promise.resolve(SERVICE), env: env("sk"), fetch: f.fn, store: s, now: () => new Date("2026-12-12T14:00:00Z"),
  });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { due: 4, drafted: 1, failed: 0 });
  assertEquals(s.asked, ["2026-12-14"]);
  assertEquals(s.saved.map((x) => x.id), [A]);
  assertEquals(twoDaysOut(new Date("2026-12-31T23:59:00Z")), "2027-01-02");
});

Deno.test("a refusal, bad output or provider error changes nothing", async () => {
  const replies = [
    () => reply(MODEL_GEAR, { status: "failed" }),
    () => new Response(JSON.stringify({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "nope" }] }] }), { status: 200 }),
    () => new Response("boom", { status: 500 }),
    () => new Response("no", { status: 403 }),
  ];
  const statuses: number[] = [];
  for (const r of replies) {
    const s = store();
    statuses.push((await handler(req({ call_sheet_id: SHEET_ID }), { resolveCaller: () => Promise.resolve(STAFF), env: env("sk"), fetch: stubFetch(r).fn, store: s })).status);
    assertEquals(s.saved.length, 0);
  }
  assertEquals(statuses, [502, 502, 502, 503]);
});

Deno.test("does not overwrite a checklist changed while the model was drafting", async () => {
  const s = store();
  const f = stubFetch(() => reply(MODEL_GEAR));
  const res = await handler(req({ call_sheet_id: SHEET_ID, replace: true }), {
    resolveCaller: () => Promise.resolve(STAFF),
    env: env("sk"),
    fetch: f.fn,
    store: {
      ...s,
      replace(_id, _draft, snapshot, actor) {
        assertEquals(snapshot.revision, "first");
        assertEquals(snapshot.shootId, SHEET_ID);
        assertEquals(actor, STAFF.userId);
        return Promise.resolve("stale");
      },
    },
  });
  assertEquals(res.status, 409);
  assertEquals(s.saved.length, 0);
});

Deno.test("returns 403 when persisted staff authority is revoked before saving", async () => {
  const s = store();
  const f = stubFetch(() => reply(MODEL_GEAR));
  const res = await handler(req({ call_sheet_id: SHEET_ID }), {
    resolveCaller: () => Promise.resolve(STAFF),
    env: env("sk"),
    fetch: f.fn,
    store: {
      ...s,
      replace(_id, _draft, _snapshot, actor) {
        assertEquals(actor, STAFF.userId);
        return Promise.resolve("forbidden");
      },
    },
  });
  assertEquals(res.status, 403);
  assertEquals(s.saved.length, 0);
});
