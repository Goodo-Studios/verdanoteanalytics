// Tests for public-link (approval boards and casting links), with a fake database.
//   deno test -A supabase/functions/public-link/index.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.env.set("PUBLIC_LINK_NO_SERVE", "1");
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fake-service-role");

const mod = await import("./index.ts");
const { sha256Hex } = await import("../_shared/public-link.ts");

const TOKEN = "A".repeat(48);
const UUID = "11111111-1111-4111-8111-111111111111";
const SECOND_SHOT_ID = "22222222-2222-4222-8222-222222222222";

const LOCATIONS = {
  status: "ok", label: "Spring", client_name: "Glow Co", cost: 900, contact_email: "host@example.test",
  locations: [{ location_id: UUID, name: "Loft", neighborhood: "Mission", rental_type: "house", rooms: ["Kitchen"], attributes: ["Bright"], listing_url: "https://www.airbnb.com/rooms/1",
    photos: [{ id: UUID, caption: "Front", path: "loc/1.jpg", storage_path: "loc/1.jpg" }] }],
};
// What the database function returns for a talent page, plus fields that must never get out even
// if the function ever added them by mistake.
const TALENT = {
  status: "ok", first_name: "Ada", person_number: 2, client_name: "Glow Co", shoot_date: "2026-12-01", call_time: "09:00:00",
  wrap_time_estimate: "5 pm", wardrobe: "Blue denim", talent_notes: "Bring sneakers", updated_at: "2026-12-01T10:42:00Z",
  rate_note: "RATE-800", internal_note: "INTERNAL-NOTE", phone: "555-0100", email: "ada@example.test",
  crew: [{ name: "CREWPERSON", phone: "555-0111" }], other_talent: [{ name: "OTHERACTOR" }],
  location: { name: "Loft", address: "1 Main St", entry_instructions: "Ring twice", parking_instructions: "Street", nearest_hospital: "General", wifi: "WIFIPASS", contact: "HOSTCONTACT" },
  assets: [{ name: "Asset One", script: "Say hi", brief_token: "b".repeat(48), clickup_task_id: "private-task" }],
  schedule: [{ label: "Hair", start_time: "08:00:00", end_time: "09:00:00", location: "Trailer", notes: "Wash first", talent: [{ name: "OTHERACTOR" }], crew: [{ name: "CREWPERSON" }] }],
};
const SHEET = {
  status: "ok", call_time: "08:00:00", wrap_time_estimate: "5 pm", general_notes: "Bring ID", shoot_date: "2026-12-01", shoot_location: "Loft", client_name: "Glow Co",
  talent: [{ name: "Ada", phone: "555-0100", email: "ada@example.test", notes: "private", rate_note: "RATE-800", internal_note: "INTERNAL-NOTE",
    person_number: 1, call_time: "09:00:00", wardrobe: "Blue denim", talent_notes: "Bring sneakers", asset_ids: [UUID] }],
  updated_at: "2026-12-01T10:42:00Z",
  assets: [{ id: UUID, name: "December Asset 1", brief_token: "b".repeat(48), clickup_task_id: "private-task" }, { id: UUID, name: null, brief_token: "../x" }],
  shots: [
    { id: UUID, asset_id: UUID, description: "Wide of kitchen", est_minutes: 10, got_it: true, got_it_at: "2026-12-01T10:00:00Z", got_it_by: "private-person" },
    { id: SECOND_SHOT_ID, asset_id: UUID, description: "Dolly reveal", lens: "25mm", support: "dolly", camera_motion: "push in", got_it_by: "private-person" },
  ],
  scripts: [{ asset_id: UUID, body: "Line one" }],
  notes: [{ id: UUID, kind: "change", body: "Wi-Fi is now net2", created_at: "2026-12-01T09:00:00Z", author: "private-person" }],
  roles: { director: "Slow push-ins", production: null, camera: null },
  location: { name: "Loft", wifi_password: "pw", cost: 900, notes: "private" },
  schedule: [{ id: UUID, label: "Setup", start_time: "08:00", end_time: "09:00", talent: [{ name: "Ada", phone: "x" }], crew: [{ id: UUID, name: "Bo", rate_notes: "private" }] }],
  crew: [{ id: UUID, name: "Bo", role: "DP", phone: "555-0101", email: "bo@example.test", rate_notes: "private" }],
};

// What the database function answers for a brief link, plus fields it must never pass on.
const BRIEF = {
  status: "ok", title: "December Asset 1", client_name: "Glow Co", brief: "## Goal / Angle\nMorning routine\n\n## Examples\nhttps://example.test/ref",
  strategist_id: "private-person", hooks: ["private hook"], qa_checklist: [{ item: "private qa" }], stuck_reason: "private stuck",
  comments: [{ body: "private comment" }], clickup_fields: { budget: "private field" }, due_date: "2026-12-20",
};

interface FakeOpts {
  /** Status the board functions answer for the token. */
  status?: string;
  voteAnswer?: string;
  /** Rate limit keys (prefix) that answer false. */
  limited?: string[];
  people?: unknown[];
  /** Answer of public_board_media (default: a photo on the board). */
  media?: Record<string, unknown>;
  /** Answer of the null-argument token probe on public_board_vote. */
  probe?: string;
  /** Extra keys on the public_shipment_get answer. */
  shipment?: Record<string, unknown>;
  /** Answer of public_creator_needs_set. */
  needsSet?: string;
  /** Answer of public_shipment_set. */
  shipmentSet?: string;
  /** What the strategist board says about whether the client approves creators. */
  clientApproves?: boolean;
  /** Extra keys on the public_asset_brief_get answer. */
  brief?: Record<string, unknown>;
  /** Answer of public_call_sheet_shot_tick (default ok; invalid when the shot id is null). */
  tick?: string;
  /** Answer of public_call_sheet_run_of_show (default: nothing published). */
  runOfShow?: Record<string, unknown>;
}

function fakeDb(opts: FakeOpts = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const signed: string[] = [];
  const db = {
    calls,
    signed,
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      if (name === "public_link_rate_hit") {
        const key = String(args.p_key);
        const blocked = (opts.limited ?? []).some((p) => key.startsWith(p));
        return Promise.resolve({ data: !blocked, error: null });
      }
      if (name === "public_board_get") {
        const status = opts.status ?? "ok";
        if (status !== "ok") return Promise.resolve({ data: { status }, error: null });
        return Promise.resolve({
          data: { status: "ok", client_name: "Glow Co", expires_at: "2030-01-01T00:00:00Z", people: opts.people ?? [] },
          error: null,
        });
      }
      if (name === "public_location_board_get" || name === "public_call_sheet_get") {
        const status = opts.status ?? "ok";
        if (status !== "ok") return Promise.resolve({ data: { status }, error: null });
        return Promise.resolve({ data: name === "public_call_sheet_get" ? SHEET : LOCATIONS, error: null });
      }
      if (name === "public_talent_page_get") {
        const status = opts.status ?? "ok";
        if (status !== "ok") return Promise.resolve({ data: { status }, error: null });
        return Promise.resolve({ data: TALENT, error: null });
      }
      if (name === "public_asset_brief_get") {
        const status = opts.status ?? "ok";
        if (status !== "ok") return Promise.resolve({ data: { status }, error: null });
        return Promise.resolve({ data: { ...BRIEF, ...(opts.brief ?? {}) }, error: null });
      }
      if (name === "public_board_vote") {
        const answer = args.p_assignment_id === null && opts.probe ? opts.probe : opts.voteAnswer ?? "ok";
        return Promise.resolve({ data: answer, error: null });
      }
      if (name === "public_call_sheet_props") {
        return Promise.resolve({ data: { status: "ok", props: [
          { id: UUID, item: "Notepad", quantity: 2, asset_id: UUID, sourcing: "buy_in_person", have_it: true, prop_id: "private-prop", updated_by: "private-person" },
          { id: UUID, item: "Mug", quantity: 1, asset_id: null, sourcing: "teleport", have_it: false },
        ] }, error: null });
      }
      if (name === "public_call_sheet_run_of_show") {
        return Promise.resolve({ data: opts.runOfShow ?? { status: "ok", published: false, items: [] }, error: null });
      }
      if (name === "public_call_sheet_gear") {
        return Promise.resolve({ data: { status: "ok", reviewed: true, reviewed_by: "Ricky", gear: [
          { id: UUID, item: "Slider", quantity: 1, category: "support", packed: true, updated_by: "private-person" },
          { id: UUID, item: "Camera batteries (charged)", quantity: 7, category: "power", packed: false },
        ] }, error: null });
      }
      if (name === "public_call_sheet_shot_tick") {
        return Promise.resolve({ data: opts.tick ?? (args.p_shot_id === null ? "invalid" : "ok"), error: null });
      }
      if (name === "public_strategist_board_get") {
        const status = opts.status ?? "ok";
        if (status !== "ok") return Promise.resolve({ data: { status }, error: null });
        return Promise.resolve({
          data: { status: "ok", client_name: "Glow Co", client_approves_creators: opts.clientApproves ?? true, expires_at: null, people: opts.people ?? [] },
          error: null,
        });
      }
      if (name === "public_strategist_board_vote") {
        const answer = args.p_assignment_id === null && opts.probe ? opts.probe : opts.voteAnswer ?? "ok";
        return Promise.resolve({ data: answer, error: null });
      }
      if (name === "public_strategist_board_media") {
        return Promise.resolve({ data: opts.media ?? { status: "ok", bucket: "creator-family-pet-photos", path: "c1/p1.jpg" }, error: null });
      }
      if (name === "public_shipment_get") {
        const status = opts.status ?? "ok";
        if (status !== "ok") return Promise.resolve({ data: { status }, error: null });
        return Promise.resolve({ data: { status: "ok", client_name: "Glow Co", item: "product", tracking_number: null, carrier: null, shipment_status: "No tracking yet", delivered: false,
          creator_name: "LEAK", shipping_address: "LEAK", client_token: "LEAK", ...(opts.shipment ?? {}) }, error: null });
      }
      if (name === "public_creator_needs_get") {
        const status = opts.status ?? "ok";
        if (status !== "ok") return Promise.resolve({ data: { status }, error: null });
        return Promise.resolve({ data: { status: "ok", client_name: "Glow Co", answered: true, creators_count: 3, creator_type: "moms", must_haves: null, kids_on_camera: true, alcohol: false, other_disclosures: null,
          client_slug: "LEAK", token: "LEAK" }, error: null });
      }
      if (name === "public_creator_needs_set") {
        return Promise.resolve({ data: opts.needsSet ?? "ok", error: null });
      }
      if (name === "public_shipment_set") {
        return Promise.resolve({ data: opts.shipmentSet ?? "ok", error: null });
      }
      if (name === "public_board_media") {
        return Promise.resolve({ data: opts.media ?? { status: "ok", bucket: "creator-family-pet-photos", path: "c1/p1.jpg" }, error: null });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
    storage: {
      from(bucket: string) {
        return {
          createSignedUrls(paths: string[]) {
            signed.push(...paths.map((p) => `${bucket}/${p}`));
            return Promise.resolve({ data: paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${bucket}/${p}`, error: null })), error: null });
          },
        };
      },
    },
  };
  return db;
}

function req(body: unknown, init: RequestInit = {}): Request {
  return new Request("https://example.test/functions/v1/public-link", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  });
}

Deno.test("no token is 404 and counted as a miss", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "approval", action: "get" }), db);
  assertEquals(res.status, 404);
  assertEquals((await res.json()).error, "not_found");
  assert(!db.calls.some((c) => c.name === "public_board_get"));
});

Deno.test("a malformed token never reaches the database lookup", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "approval", action: "get", token: "short" }), db);
  assertEquals(res.status, 404);
  assert(!db.calls.some((c) => c.name === "public_board_get"));
});

Deno.test("the database is asked for the hash, never the token", async () => {
  const db = fakeDb();
  await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), db);
  const call = db.calls.find((c) => c.name === "public_board_get")!;
  assertEquals(call.args.p_token_hash, await sha256Hex(TOKEN));
  assert(!JSON.stringify(db.calls).includes(TOKEN));
  assertEquals(call.args.p_board_type, "creators");
});

Deno.test("wrong token (unknown to the database) is 404", async () => {
  const res = await mod.handler(req({ type: "casting", action: "get", token: TOKEN }), fakeDb({ status: "not_found" }));
  assertEquals(res.status, 404);
});

Deno.test("expired and revoked answer 410 with no board data", async () => {
  for (const status of ["expired", "revoked"]) {
    const res = await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), fakeDb({ status }));
    assertEquals(res.status, 410);
    assertEquals(await res.json(), { error: status });
  }
});

Deno.test("an unknown type or action is 400", async () => {
  assertEquals((await mod.handler(req({ type: "nope", action: "get", token: TOKEN }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ type: "approval", action: "delete", token: TOKEN }), fakeDb())).status, 400);
});

Deno.test("get returns only the allowed keys and signs media, hiding storage paths", async () => {
  const db = fakeDb({
    people: [{
      assignment_id: UUID, name: "Avery", email: "leak@example.test", vote: "up",
      videos: [{ id: UUID, title: "Hello", format: "skit", video_path: "c1/v.mp4", thumbnail_path: "c1/t.jpg", storage_path: "x" }],
      family_pet_photos: [{ id: UUID, category: "pet", caption: null, storage_path: "secret/path.jpg" }],
      filming_location_photos: [],
    }],
  });
  const res = await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 200);
  const text = await res.text();
  assert(!text.includes("leak@example.test"));
  assert(!text.includes("secret/path.jpg"));
  assert(!text.includes("storage_path"));
  assert(!text.includes("video_path"));
  const body = JSON.parse(text);
  assertEquals(body.people[0].videos[0].url, "https://signed.example/creator-videos/c1/v.mp4");
  assertEquals(res.headers.get("cache-control"), "no-store");
});

Deno.test("vote: success, cross-link refused, bad value refused", async () => {
  const ok = await mod.handler(req({ type: "approval", action: "vote", token: TOKEN, assignment_id: UUID, vote: "up", voted_by: "Sam" }), fakeDb());
  assertEquals(ok.status, 200);
  const cross = await mod.handler(req({ type: "approval", action: "vote", token: TOKEN, assignment_id: UUID, vote: "up" }), fakeDb({ voteAnswer: "invalid" }));
  assertEquals(cross.status, 400);
  const db = fakeDb();
  const bad = await mod.handler(req({ type: "approval", action: "vote", token: TOKEN, assignment_id: "not-a-uuid", vote: "up" }), db);
  assertEquals(bad.status, 400);
  const noWrite = db.calls.find((c) => c.name === "public_board_vote");
  assertEquals(noWrite?.args.p_assignment_id, null);
});

Deno.test("vote on a revoked link is 410 and an unknown one 404", async () => {
  assertEquals((await mod.handler(req({ type: "casting", action: "vote", token: TOKEN, assignment_id: UUID, vote: "down" }), fakeDb({ voteAnswer: "revoked" }))).status, 410);
  assertEquals((await mod.handler(req({ type: "casting", action: "vote", token: TOKEN, assignment_id: UUID, vote: "down" }), fakeDb({ voteAnswer: "not_found" }))).status, 404);
});

Deno.test("photo returns a signed address for a photo on the board", async () => {
  const res = await mod.handler(req({ type: "approval", action: "photo", token: TOKEN, kind: "photo", id: UUID }), fakeDb());
  assertEquals(res.status, 200);
  assertEquals((await res.json()).url, "https://signed.example/creator-family-pet-photos/c1/p1.jpg");
});

const missCount = (db: ReturnType<typeof fakeDb>) =>
  db.calls.filter((c) => c.name === "public_link_rate_hit" && String(c.args.p_key).startsWith("miss:") && c.args.p_cost === 1).length;
const photoReq = () => req({ type: "approval", action: "photo", token: TOKEN, kind: "photo", id: UUID });

Deno.test("a missing photo on a valid token is 404 but not counted as a miss", async () => {
  const db = fakeDb({ media: { status: "not_found" }, probe: "invalid" });
  const res = await mod.handler(photoReq(), db);
  assertEquals(res.status, 404);
  assertEquals((await res.json()).error, "not_found");
  assertEquals(missCount(db), 0);
});

Deno.test("a photo whose storage object cannot be signed is 404 and not a miss", async () => {
  const db = fakeDb();
  db.storage.from = () => ({ createSignedUrls: () => Promise.resolve({ data: [], error: null }) });
  const res = await mod.handler(photoReq(), db);
  assertEquals(res.status, 404);
  assertEquals(missCount(db), 0);
});

Deno.test("a photo request with an unknown token is the same 404 and is counted as a miss", async () => {
  const db = fakeDb({ media: { status: "not_found" }, probe: "not_found" });
  const res = await mod.handler(photoReq(), db);
  assertEquals(res.status, 404);
  assertEquals((await res.json()).error, "not_found");
  assertEquals(missCount(db), 1);
});

Deno.test("photo signing for a real token skips the per-address limit but keeps the per-token limit", async () => {
  const ipBlocked = fakeDb({ limited: ["ip:"] });
  assertEquals((await mod.handler(photoReq(), ipBlocked)).status, 200);
  assert(!ipBlocked.calls.some((c) => String(c.args.p_key ?? "").startsWith("ip:")));
  assertEquals((await mod.handler(photoReq(), fakeDb({ limited: ["tok:"] }))).status, 429);
  // Other actions still count against the address.
  assertEquals((await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), fakeDb({ limited: ["ip:"] }))).status, 429);
});

Deno.test("an oversized payload is 413", async () => {
  const big = JSON.stringify({ type: "approval", action: "vote", token: TOKEN, voted_by: "x".repeat(20000) });
  const res = await mod.handler(req(big), fakeDb());
  assertEquals(res.status, 413);
});

Deno.test("bad json is 400 and GET is 405", async () => {
  assertEquals((await mod.handler(req("{nope"), fakeDb())).status, 400);
  assertEquals((await mod.handler(new Request("https://example.test/", { method: "GET" }), fakeDb())).status, 405);
});

Deno.test("rate limited by address, by token and for writes: 429 before any lookup", async () => {
  for (const prefix of ["ip:", "tok:", "write:"]) {
    const db = fakeDb({ limited: [prefix] });
    const res = await mod.handler(req({ type: "approval", action: "vote", token: TOKEN, assignment_id: UUID, vote: "up" }), db);
    assertEquals(res.status, 429, prefix);
    assert(res.headers.get("retry-after"));
    assert(!db.calls.some((c) => c.name === "public_board_vote"));
  }
});

Deno.test("an address that keeps missing is blocked", async () => {
  const db = fakeDb({ limited: ["miss:"] });
  const res = await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 429);
});

Deno.test("a rate limit database error fails closed", async () => {
  const db = fakeDb();
  db.rpc = () => Promise.resolve({ data: null, error: { message: "down" } });
  const res = await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 429);
});

Deno.test("location board: allowed keys only, listing link, photos signed, no storage path or cost", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "location", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 200);
  const text = await res.text();
  for (const bad of ["cost", "host@example.test", "storage_path", "\"path\""]) assert(!text.includes(bad), bad);
  assertEquals(JSON.parse(text).locations[0].listing_url, "https://www.airbnb.com/rooms/1");
  assertEquals(JSON.parse(text).locations[0].photos[0].url, "https://signed.example/location-photos/loc/1.jpg");
  assertEquals(db.calls.find((c) => c.name === "public_location_board_get")!.args.p_token_hash, await sha256Hex(TOKEN));
});

Deno.test("call sheet (US-059): the run of show shows only once published, with explicit keys", async () => {
  const unpublished = await (await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), fakeDb())).json();
  assertEquals(unpublished.run_of_show, { published: false, items: [] });
  const items = [
    { block: "talent", text: "Kitchen wide", minutes: 15, location: "Kitchen", kind: "talking", setup: "dolly", shot_id: "private-shot", asset: "private-asset", updated_by: "private-person" },
    { block: "optional", text: "Product B-roll", minutes: null, location: null, kind: "broll" },
    { block: "nonsense", text: "Odd", minutes: "10" },
  ];
  const res = await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), fakeDb({ runOfShow: { status: "ok", published: true, items, updated_at: "2026-12-18T00:00:00Z" } }));
  const text = await res.text();
  for (const bad of ["private-shot", "private-asset"]) assert(!text.includes(bad), bad);
  assert(!JSON.stringify(JSON.parse(text).run_of_show).includes("dolly"), "setup stays staff only");
  assertEquals(JSON.parse(text).run_of_show, {
    published: true,
    items: [
      { block: "talent", text: "Kitchen wide", minutes: 15, location: "Kitchen", kind: "talking" },
      { block: "optional", text: "Product B-roll", minutes: null, location: null, kind: "broll" },
      { block: "talent", text: "Odd", minutes: null, location: null, kind: "broll" },
    ],
  });
});

Deno.test("call sheet (US-059): a failed run of show read still shows the sheet", async () => {
  const db = fakeDb();
  const rpc = db.rpc.bind(db);
  db.rpc = (name: string, args: Record<string, unknown>) => (name === "public_call_sheet_run_of_show" ? Promise.resolve({ data: null, error: { message: "down" } }) : rpc(name, args));
  const res = await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).run_of_show, { published: false, items: [] });
});

Deno.test("talent page (US-055): only the person's own details, nothing about crew, others, rates or contacts", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "talent", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 200);
  const text = await res.text();
  for (const bad of ["RATE-800", "INTERNAL-NOTE", "555-0100", "ada@example.test", "CREWPERSON", "OTHERACTOR", "WIFIPASS", "HOSTCONTACT", "private-task", "555-0111"]) {
    assert(!text.includes(bad), bad);
  }
  const body = JSON.parse(text);
  assertEquals(body.first_name, "Ada");
  assertEquals(body.call_time, "09:00:00");
  assertEquals(body.wardrobe, "Blue denim");
  assertEquals(body.location.parking_instructions, "Street");
  assertEquals(body.assets, [{ name: "Asset One", script: "Say hi", brief_token: "b".repeat(48) }]);
  assertEquals(body.schedule, [{ label: "Hair", start_time: "08:00:00", end_time: "09:00:00", location: "Trailer", notes: "Wash first" }]);
  assertEquals(Object.keys(body).sort(), ["assets", "call_time", "client_name", "first_name", "location", "person_number", "schedule", "shoot_date", "talent_notes", "updated_at", "wardrobe", "wrap_time_estimate"]);
  assertEquals(db.calls.find((c) => c.name === "public_talent_page_get")!.args.p_token_hash, await sha256Hex(TOKEN));
});

Deno.test("talent page: unknown, revoked and bad tokens answer like every other link", async () => {
  assertEquals((await mod.handler(req({ type: "talent", action: "get", token: TOKEN }), fakeDb({ status: "not_found" }))).status, 404);
  assertEquals((await mod.handler(req({ type: "talent", action: "get", token: TOKEN }), fakeDb({ status: "revoked" }))).status, 410);
  assertEquals((await mod.handler(req({ type: "talent", action: "get", token: "short" }), fakeDb())).status, 404);
  assertEquals((await mod.handler(req({ type: "talent", action: "tick", token: TOKEN }), fakeDb())).status, 400);
});

Deno.test("call sheet: explicit keys only, no private notes or rates", async () => {
  const res = await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), fakeDb());
  assertEquals(res.status, 200);
  const text = await res.text();
  for (const bad of ["private", "cost", "\"notes\":\"private"]) assert(!text.includes(bad), bad);
  const body = JSON.parse(text);
  assertEquals(body.crew[0].phone, "555-0101");
  assertEquals(body.schedule[0].talent[0], { name: "Ada" });
  // The location is typed on the sheet (20261218060001): exactly these seven keys pass through.
  assertEquals(Object.keys(body.location).sort(), ["address", "contact", "entry_instructions", "name", "nearest_hospital", "parking_instructions", "wifi"]);
  assertEquals(body.location.name, "Loft");
});

Deno.test("call sheet talent sections: name, email, phone, wardrobe; never rate_note or internal_note (US-013)", async () => {
  const res = await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), fakeDb());
  assertEquals(res.status, 200);
  const text = await res.text();
  for (const bad of ["rate_note", "internal_note", "RATE-800", "INTERNAL-NOTE"]) assert(!text.includes(bad), bad);
  const t = JSON.parse(text).talent[0];
  assertEquals(Object.keys(t).sort(), ["asset_ids", "call_time", "email", "name", "person_number", "phone", "talent_notes", "wardrobe"]);
  assertEquals([t.name, t.email, t.phone, t.wardrobe, t.person_number], ["Ada", "ada@example.test", "555-0100", "Blue denim", 1]);
  assertEquals(t.asset_ids, [UUID]);
});

Deno.test("call sheet live keys: shots, scripts, notes, roles, assets and updated_at pass with their own keys only", async () => {
  const body = await (await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), fakeDb())).json();
  assertEquals(body.shots, [
    { id: UUID, asset_id: UUID, description: "Wide of kitchen", est_minutes: 10, got_it: true, got_it_at: "2026-12-01T10:00:00Z" },
    { id: SECOND_SHOT_ID, asset_id: UUID, description: "Dolly reveal", est_minutes: null, got_it: false, got_it_at: null, lens: "25mm", support: "dolly", camera_motion: "push in" },
  ]);
  assertEquals(body.scripts, [{ asset_id: UUID, body: "Line one" }]);
  assertEquals(body.notes, [{ id: UUID, kind: "change", body: "Wi-Fi is now net2", created_at: "2026-12-01T09:00:00Z" }]);
  assertEquals(body.roles, { director: "Slow push-ins", production: null, camera: null });
  // A brief token that is not a real token shape is dropped.
  assertEquals(body.assets, [{ id: UUID, name: "December Asset 1", brief_token: "b".repeat(48) }, { id: UUID, name: "Asset", brief_token: null }]);
  assertEquals(body.updated_at, "2026-12-01T10:42:00Z");
  assert(!JSON.stringify(body).includes("got_it_by"));
});

Deno.test("call sheet prop checklist (US-015): read only, its own keys, unknown sourcing dropped", async () => {
  const db = fakeDb();
  const body = await (await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), db)).json();
  assertEquals(body.props, {
    generated: true,
    items: [
      { id: UUID, item: "Notepad", quantity: 2, asset_id: UUID, sourcing: "buy_in_person", have_it: true },
      { id: UUID, item: "Mug", quantity: 1, asset_id: null, sourcing: null, have_it: false },
    ],
  });
  assertEquals(db.calls.find((c) => c.name === "public_call_sheet_props")!.args, { p_token_hash: await sha256Hex(TOKEN) });
  assert(!JSON.stringify(body).includes("private"));
});

Deno.test("call sheet without a prop list says not generated, and a failed prop read still shows the sheet", async () => {
  const db = fakeDb();
  const orig = db.rpc.bind(db);
  db.rpc = (name: string, args: Record<string, unknown>) => (name === "public_call_sheet_props" ? Promise.resolve({ data: { status: "ok", props: [] }, error: null }) : orig(name, args));
  assertEquals((await (await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), db)).json()).props, { generated: false, items: [] });
  const broken = fakeDb();
  const o2 = broken.rpc.bind(broken);
  broken.rpc = (name: string, args: Record<string, unknown>) => (name === "public_call_sheet_props" ? Promise.resolve({ data: null, error: { message: "secret" } }) : o2(name, args));
  const res = await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), broken);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).props, { generated: false, items: [] });
});

Deno.test("call sheet gear checklist (US-016): read only, reviewer's first name, its own keys", async () => {
  const body = await (await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), fakeDb())).json();
  assertEquals(body.gear, {
    generated: true,
    reviewed: true,
    reviewed_by: "Ricky",
    items: [
      { id: UUID, item: "Slider", quantity: 1, category: "support", packed: true },
      { id: UUID, item: "Camera batteries (charged)", quantity: 7, category: "power", packed: false },
    ],
  });
  assert(!JSON.stringify(body.gear).includes("private"));
});

Deno.test("call sheet tick: records through the token-checked function as a write", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "call-sheet", action: "tick", token: TOKEN, shot_id: UUID, got_it: true }), db);
  assertEquals(res.status, 200);
  const call = db.calls.find((c) => c.name === "public_call_sheet_shot_tick")!;
  assertEquals(call.args, { p_token_hash: await sha256Hex(TOKEN), p_shot_id: UUID, p_got_it: true });
  // Writes count against the write limit.
  assertEquals((await mod.handler(req({ type: "call-sheet", action: "tick", token: TOKEN, shot_id: UUID, got_it: false }), fakeDb({ limited: ["write:"] }))).status, 429);
});

Deno.test("call sheet tick: bad body, shot from another sheet, revoked and unknown token", async () => {
  const bad = fakeDb();
  assertEquals((await mod.handler(req({ type: "call-sheet", action: "tick", token: TOKEN, shot_id: "nope", got_it: true }), bad)).status, 400);
  assertEquals(bad.calls.find((c) => c.name === "public_call_sheet_shot_tick")!.args.p_shot_id, null);
  assertEquals((await mod.handler(req({ type: "call-sheet", action: "tick", token: TOKEN, shot_id: UUID, got_it: "yes" }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ type: "call-sheet", action: "tick", token: TOKEN, shot_id: UUID, got_it: true }), fakeDb({ tick: "invalid" }))).status, 400);
  assertEquals((await mod.handler(req({ type: "call-sheet", action: "tick", token: TOKEN, shot_id: UUID, got_it: true }), fakeDb({ tick: "revoked" }))).status, 410);
  assertEquals((await mod.handler(req({ type: "call-sheet", action: "tick", token: TOKEN, shot_id: UUID, got_it: true }), fakeDb({ tick: "not_found" }))).status, 404);
  assertEquals((await mod.handler(req({ type: "location", action: "tick", token: TOKEN, shot_id: UUID, got_it: true }), fakeDb())).status, 400);
});

Deno.test("location and call sheet: unknown, revoked, expired, wrong token shape", async () => {
  for (const type of ["location", "call-sheet"]) {
    assertEquals((await mod.handler(req({ type, action: "get", token: TOKEN }), fakeDb({ status: "not_found" }))).status, 404);
    assertEquals((await mod.handler(req({ type, action: "get", token: TOKEN }), fakeDb({ status: "revoked" }))).status, 410);
    assertEquals((await mod.handler(req({ type, action: "get", token: TOKEN }), fakeDb({ status: "expired" }))).status, 410);
    assertEquals((await mod.handler(req({ type, action: "get" }), fakeDb())).status, 404);
    assertEquals((await mod.handler(req({ type, action: "get", token: "x".repeat(200) }), fakeDb())).status, 404);
  }
});

Deno.test("location and call sheet are read only: vote and photo are 400", async () => {
  for (const type of ["location", "call-sheet"]) {
    for (const action of ["vote", "photo"]) {
      const db = fakeDb();
      assertEquals((await mod.handler(req({ type, action, token: TOKEN, assignment_id: UUID, vote: "up" }), db)).status, 400);
      assert(!db.calls.some((c) => c.name.startsWith("public_board_")));
    }
  }
});

Deno.test("location and call sheet are rate limited and capped", async () => {
  for (const type of ["location", "call-sheet"]) {
    assertEquals((await mod.handler(req({ type, action: "get", token: TOKEN }), fakeDb({ limited: ["ip:"] }))).status, 429);
    assertEquals((await mod.handler(req({ type, action: "get", token: TOKEN }), fakeDb({ limited: ["tok:"] }))).status, 429);
    assertEquals((await mod.handler(req(JSON.stringify({ type, action: "get", token: TOKEN, pad: "x".repeat(20000) })), fakeDb())).status, 413);
  }
});

Deno.test("a database error is a 500 with no detail", async () => {
  const db = fakeDb();
  const orig = db.rpc.bind(db);
  db.rpc = (name: string, args: Record<string, unknown>) => (name === "public_call_sheet_get" ? Promise.resolve({ data: null, error: { message: "secret detail" } }) : orig(name, args));
  const res = await mod.handler(req({ type: "call-sheet", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 500);
  assert(!(await res.text()).includes("secret detail"));
});

Deno.test("brief link: title, client, brief and upload link only, nothing internal", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "brief", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 200);
  const text = await res.text();
  for (const bad of ["private", "strategist", "hooks", "qa_checklist", "stuck", "comments", "clickup_fields", "due_date", "2026-12-20"]) assert(!text.includes(bad), bad);
  const body = JSON.parse(text);
  assertEquals(Object.keys(body).sort(), ["brief", "client_name", "title", "upload_link"]);
  assertEquals(body.upload_link, null);
  assertEquals(body.title, "December Asset 1");
  assert(body.brief.includes("Goal / Angle"));
  const call = db.calls.find((c) => c.name === "public_asset_brief_get")!;
  assertEquals(call.args.p_token_hash, await sha256Hex(TOKEN));
  assertEquals(call.args.p_count_open, true);
});

Deno.test("brief link: the Rolka upload link is passed on (US-017)", async () => {
  const res = await mod.handler(req({ type: "brief", action: "get", token: TOKEN }), fakeDb({ brief: { upload_link: "https://rolka.example/u/abc123" } }));
  assertEquals((await res.json()).upload_link, "https://rolka.example/u/abc123");
});

Deno.test("brief link: an upload link that is not a web address is dropped", async () => {
  for (const bad of ["javascript:alert(1)", "rolka.example/u/abc", "https://x.example/a b", 42, `https://x.example/${"a".repeat(2000)}`]) {
    const res = await mod.handler(req({ type: "brief", action: "get", token: TOKEN }), fakeDb({ brief: { upload_link: bad } }));
    assertEquals((await res.json()).upload_link, null, String(bad).slice(0, 30));
  }
});

Deno.test("brief link: a refresh does not count an open", async () => {
  const db = fakeDb();
  await mod.handler(req({ type: "brief", action: "get", token: TOKEN, refresh: true }), db);
  assertEquals(db.calls.find((c) => c.name === "public_asset_brief_get")!.args.p_count_open, false);
});

Deno.test("brief link: unknown is 404, revoked is 410, and it is read only", async () => {
  assertEquals((await mod.handler(req({ type: "brief", action: "get", token: TOKEN }), fakeDb({ status: "not_found" }))).status, 404);
  const revoked = await mod.handler(req({ type: "brief", action: "get", token: TOKEN }), fakeDb({ status: "revoked" }));
  assertEquals(revoked.status, 410);
  assertEquals((await revoked.json()).error, "revoked");
  assertEquals((await mod.handler(req({ type: "brief", action: "get" }), fakeDb())).status, 404);
  for (const action of ["vote", "photo"]) {
    const db = fakeDb();
    assertEquals((await mod.handler(req({ type: "brief", action, token: TOKEN }), db)).status, 400);
    assert(!db.calls.some((c) => c.name === "public_asset_brief_get"));
  }
});

Deno.test("brief link: rate limited, and a database error says nothing", async () => {
  assertEquals((await mod.handler(req({ type: "brief", action: "get", token: TOKEN }), fakeDb({ limited: ["ip:"] }))).status, 429);
  const db = fakeDb();
  const orig = db.rpc.bind(db);
  db.rpc = (name: string, args: Record<string, unknown>) => (name === "public_asset_brief_get" ? Promise.resolve({ data: null, error: { message: "secret detail" } }) : orig(name, args));
  const res = await mod.handler(req({ type: "brief", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 500);
  assert(!(await res.text()).includes("secret detail"));
});

// US-046: the strategist link has its own database functions and never touches the client ones.
const STRATEGIST_FNS = ["public_strategist_board_get", "public_strategist_board_vote", "public_strategist_board_media"];
const CLIENT_FNS = ["public_board_get", "public_board_vote", "public_board_media"];

Deno.test("strategist get uses only the strategist function, hashes the token and reports the client setting", async () => {
  const db = fakeDb({ clientApproves: false });
  const res = await mod.handler(req({ type: "strategist", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.kind, "strategist");
  assertEquals(body.client_approves_creators, false);
  assert(db.calls.some((c) => c.name === "public_strategist_board_get"));
  assert(!db.calls.some((c) => CLIENT_FNS.includes(c.name)));
  const call = db.calls.find((c) => c.name === "public_strategist_board_get")!;
  assertEquals(call.args.p_token_hash, await sha256Hex(TOKEN));
  assert(!JSON.stringify(db.calls).includes(TOKEN));
});

Deno.test("a client approval link never calls the strategist functions", async () => {
  const db = fakeDb();
  await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), db);
  await mod.handler(req({ type: "approval", action: "vote", token: TOKEN, assignment_id: UUID, vote: "up" }), db);
  await mod.handler(req({ type: "approval", action: "photo", token: TOKEN, kind: "photo", id: UUID }), db);
  assert(!db.calls.some((c) => STRATEGIST_FNS.includes(c.name)));
  const res = await mod.handler(req({ type: "approval", action: "get", token: TOKEN }), fakeDb());
  assert(!("client_approves_creators" in (await res.json())));
});

Deno.test("strategist vote goes to the strategist function with the typed name, never the client vote", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "strategist", action: "vote", token: TOKEN, assignment_id: UUID, vote: "down", voted_by: "Sam" }), db);
  assertEquals(res.status, 200);
  const call = db.calls.find((c) => c.name === "public_strategist_board_vote")!;
  assertEquals(call.args.p_vote, "down");
  assertEquals(call.args.p_voted_by, "Sam");
  assert(!db.calls.some((c) => c.name === "public_board_vote"));
});

Deno.test("strategist vote: bad value is 400, revoked 410, unknown 404, refused creator 400", async () => {
  const db = fakeDb();
  assertEquals((await mod.handler(req({ type: "strategist", action: "vote", token: TOKEN, assignment_id: UUID, vote: "maybe" }), db)).status, 400);
  assertEquals(db.calls.find((c) => c.name === "public_strategist_board_vote")?.args.p_assignment_id, null);
  assertEquals((await mod.handler(req({ type: "strategist", action: "vote", token: TOKEN, assignment_id: UUID, vote: "up" }), fakeDb({ voteAnswer: "revoked" }))).status, 410);
  assertEquals((await mod.handler(req({ type: "strategist", action: "vote", token: TOKEN, assignment_id: UUID, vote: "up" }), fakeDb({ voteAnswer: "not_found" }))).status, 404);
  assertEquals((await mod.handler(req({ type: "strategist", action: "vote", token: TOKEN, assignment_id: UUID, vote: "up" }), fakeDb({ voteAnswer: "invalid" }))).status, 400);
});

Deno.test("strategist photo uses the strategist media function and a missing photo on a real token is not a miss", async () => {
  const ok = fakeDb();
  const res = await mod.handler(req({ type: "strategist", action: "photo", token: TOKEN, kind: "photo", id: UUID }), ok);
  assertEquals(res.status, 200);
  assert(ok.calls.some((c) => c.name === "public_strategist_board_media"));
  assert(!ok.calls.some((c) => c.name === "public_board_media"));
  const db = fakeDb({ media: { status: "not_found" }, probe: "invalid" });
  const missing = await mod.handler(req({ type: "strategist", action: "photo", token: TOKEN, kind: "photo", id: UUID }), db);
  assertEquals(missing.status, 404);
  assertEquals(missCount(db), 0);
});

Deno.test("a revoked strategist link is 410 and a wrong one 404 with no board data", async () => {
  assertEquals((await mod.handler(req({ type: "strategist", action: "get", token: TOKEN }), fakeDb({ status: "revoked" }))).status, 410);
  assertEquals((await mod.handler(req({ type: "strategist", action: "get", token: TOKEN }), fakeDb({ status: "not_found" }))).status, 404);
});

// US-047: the client adds the tracking number through a no-login link.
Deno.test("shipment get: only the client name, item, number, carrier and status pass on", async () => {
  const db = fakeDb({ shipment: { tracking_number: "1Z999AA10123456784", carrier: "UPS", shipment_status: "In transit" } });
  const res = await mod.handler(req({ type: "shipment", action: "get", token: TOKEN }), db);
  assertEquals(res.status, 200);
  const text = await res.text();
  assert(!text.includes("LEAK"));
  assertEquals(JSON.parse(text), { client_name: "Glow Co", item: "product", tracking_number: "1Z999AA10123456784", carrier: "UPS", shipment_status: "In transit", delivered: false });
  const call = db.calls.find((c) => c.name === "public_shipment_get")!;
  assertEquals(call.args.p_token_hash, await sha256Hex(TOKEN));
  assert(!JSON.stringify(db.calls).includes(TOKEN));
});

Deno.test("shipment set: sends the number and a known carrier, counts as a write", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "shipment", action: "set", token: TOKEN, tracking_number: "1Z999AA10123456784", carrier: "UPS" }), db);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true });
  const call = db.calls.find((c) => c.name === "public_shipment_set")!;
  assertEquals(call.args.p_tracking_number, "1Z999AA10123456784");
  assertEquals(call.args.p_carrier, "UPS");
  const limited = await mod.handler(req({ type: "shipment", action: "set", token: TOKEN, tracking_number: "ABC12345" }), fakeDb({ limited: ["write:"] }));
  assertEquals(limited.status, 429);
});

Deno.test("shipment set: an unknown carrier is 400 before the database, an invalid number 400, delivered 409", async () => {
  const db = fakeDb();
  assertEquals((await mod.handler(req({ type: "shipment", action: "set", token: TOKEN, tracking_number: "ABC12345", carrier: "Pigeon" }), db)).status, 400);
  assert(!db.calls.some((c) => c.name === "public_shipment_set"));
  assertEquals((await mod.handler(req({ type: "shipment", action: "set", token: TOKEN, tracking_number: "x" }), fakeDb({ shipmentSet: "invalid" }))).status, 400);
  assertEquals((await mod.handler(req({ type: "shipment", action: "set", token: TOKEN, tracking_number: "ABC12345" }), fakeDb({ shipmentSet: "delivered" }))).status, 409);
});

Deno.test("shipment: a wrong link is 404, a bad action 400, and the board actions are not open on it", async () => {
  assertEquals((await mod.handler(req({ type: "shipment", action: "get", token: TOKEN }), fakeDb({ status: "not_found" }))).status, 404);
  assertEquals((await mod.handler(req({ type: "shipment", action: "vote", token: TOKEN }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ type: "shipment", action: "photo", token: TOKEN }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ type: "shipment", action: "get", token: "short" }), fakeDb())).status, 404);
});

// US-048: the monthly creator needs form.
Deno.test("creator needs get: only the client name, month and saved answers pass on", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "creator-needs", action: "get", token: TOKEN, month: "2027-01" }), db);
  assertEquals(res.status, 200);
  const text = await res.text();
  assert(!text.includes("LEAK"));
  assertEquals(JSON.parse(text), { client_name: "Glow Co", month: "2027-01", answered: true, creators_count: 3, creator_type: "moms", must_haves: null, kids_on_camera: true, alcohol: false, other_disclosures: null });
  const call = db.calls.find((c) => c.name === "public_creator_needs_get")!;
  assertEquals(call.args.p_token_hash, await sha256Hex(TOKEN));
  assert(!JSON.stringify(db.calls).includes(TOKEN));
});

Deno.test("creator needs: a bad month is 400 before the database, a wrong link 404", async () => {
  const db = fakeDb();
  assertEquals((await mod.handler(req({ type: "creator-needs", action: "get", token: TOKEN, month: "January" }), db)).status, 400);
  assertEquals((await mod.handler(req({ type: "creator-needs", action: "get", token: TOKEN }), db)).status, 400);
  assert(!db.calls.some((c) => c.name === "public_creator_needs_get"));
  assertEquals((await mod.handler(req({ type: "creator-needs", action: "get", token: TOKEN, month: "2027-01" }), fakeDb({ status: "not_found" }))).status, 404);
  assertEquals((await mod.handler(req({ type: "creator-needs", action: "vote", token: TOKEN, month: "2027-01" }), fakeDb())).status, 400);
});

Deno.test("creator needs set: sends the answers, counts as a write, refuses a bad count", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ type: "creator-needs", action: "set", token: TOKEN, month: "2027-01", creators_count: 3, creator_type: "moms", kids_on_camera: true, answered_by: "Sam" }), db);
  assertEquals(res.status, 200);
  const call = db.calls.find((c) => c.name === "public_creator_needs_set")!;
  assertEquals(call.args.p_creators_count, 3);
  assertEquals(call.args.p_kids, true);
  assertEquals(call.args.p_alcohol, false);
  assertEquals(call.args.p_answered_by, "Sam");
  const bad = fakeDb();
  assertEquals((await mod.handler(req({ type: "creator-needs", action: "set", token: TOKEN, month: "2027-01", creators_count: 99 }), bad)).status, 400);
  assertEquals((await mod.handler(req({ type: "creator-needs", action: "set", token: TOKEN, month: "2027-01", creators_count: "3" }), bad)).status, 400);
  assert(!bad.calls.some((c) => c.name === "public_creator_needs_set"));
  assertEquals((await mod.handler(req({ type: "creator-needs", action: "set", token: TOKEN, month: "2027-01", creators_count: 2 }), fakeDb({ needsSet: "not_found" }))).status, 404);
  const limited = await mod.handler(req({ type: "creator-needs", action: "set", token: TOKEN, month: "2027-01", creators_count: 1 }), fakeDb({ limited: ["write:"] }));
  assertEquals(limited.status, 429);
});
