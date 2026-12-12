// Tests for public-apply (creator and actor application forms), with a fake database.
//   deno test -A supabase/functions/public-apply/index.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.env.set("PUBLIC_APPLY_NO_SERVE", "1");
Deno.env.set("SUPABASE_URL", "https://example.supabase.co");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fake-service-role");

const mod = await import("./index.ts");

const DRAFT = "11111111-1111-4111-8111-111111111111";

interface Opts {
  limited?: string[];
  beginResult?: string | null;
  reserve?: Record<string, unknown>;
  submitResult?: string;
  files?: string[];
}

function fakeDb(o: Opts = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const listed: string[] = [];
  const db = {
    calls,
    listed,
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      if (name === "public_link_rate_hit") {
        const blocked = (o.limited ?? []).some((p) => String(args.p_key).startsWith(p));
        return Promise.resolve({ data: !blocked, error: null });
      }
      if (name === "public_application_begin") return Promise.resolve({ data: o.beginResult === undefined ? DRAFT : o.beginResult, error: null });
      if (name === "public_application_reserve_file") return Promise.resolve({ data: o.reserve ?? { status: "ok", bucket: "creator-application-videos" }, error: null });
      if (name === "public_application_submit") return Promise.resolve({ data: o.submitResult ?? "ok", error: null });
      if (name === "public_crew_application_submit") return Promise.resolve({ data: o.submitResult ?? "ok", error: null });
      if (name === "public_crew_application_reserve_resume") return Promise.resolve({ data: o.reserve ?? { status: "ok", bucket: "crew-application-resumes" }, error: null });
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
    storage: {
      from(bucket: string) {
        return {
          createSignedUploadUrl(path: string) {
            return Promise.resolve({ data: { signedUrl: `https://signed.example/${bucket}/${path}`, token: "t", path }, error: null });
          },
          list(folder: string) {
            listed.push(`${bucket}/${folder}`);
            return Promise.resolve({ data: (o.files ?? []).filter((f) => f.startsWith(folder + "/")).map((f) => ({ name: f.slice(folder.length + 1) })), error: null });
          },
        };
      },
    },
  };
  return db;
}

const req = (body: unknown, raw = false) =>
  new Request("https://example.test/functions/v1/public-apply", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
    body: raw ? (body as string) : JSON.stringify(body),
  });

Deno.test("begin returns a draft id", async () => {
  const res = await mod.handler(req({ kind: "creator", action: "begin" }), fakeDb());
  assertEquals(res.status, 200);
  assertEquals((await res.json()).draft_id, DRAFT);
});

Deno.test("begin is refused when the address has started too many", async () => {
  assertEquals((await mod.handler(req({ kind: "creator", action: "begin" }), fakeDb({ beginResult: null }))).status, 429);
  assertEquals((await mod.handler(req({ kind: "creator", action: "begin" }), fakeDb({ limited: ["apply-begin:"] }))).status, 429);
});

Deno.test("bad kind, bad action, bad json, GET", async () => {
  assertEquals((await mod.handler(req({ kind: "x", action: "begin" }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "creator", action: "delete" }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req("{no", true), fakeDb())).status, 400);
  assertEquals((await mod.handler(new Request("https://example.test/", { method: "GET" }), fakeDb())).status, 405);
});

Deno.test("an oversized payload is 413", async () => {
  const res = await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, pad: "x".repeat(40000) }), fakeDb());
  assertEquals(res.status, 413);
});

Deno.test("upload_url: a path inside the draft's own folder, extension from the type", async () => {
  const res = await mod.handler(req({ kind: "creator", action: "upload_url", draft_id: DRAFT, file_kind: "video", size: 1000, mime: "video/mp4" }), fakeDb());
  assertEquals(res.status, 200);
  const body = await res.json();
  assert(new RegExp(`^applications/${DRAFT}/video/[0-9a-f]{24}\\.mp4$`).test(body.path), body.path);
  assertEquals(body.bucket, "creator-application-videos");
});

Deno.test("upload_url: refuses a bad draft id, bad file kind, and a draft the database does not know", async () => {
  assertEquals((await mod.handler(req({ kind: "creator", action: "upload_url", draft_id: "nope", file_kind: "video", size: 1, mime: "video/mp4" }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "creator", action: "upload_url", draft_id: DRAFT, file_kind: "script", size: 1, mime: "video/mp4" }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "creator", action: "upload_url", draft_id: DRAFT, file_kind: "video", size: 1, mime: "video/mp4" }), fakeDb({ reserve: { status: "not_found" } }))).status, 404);
});

Deno.test("upload_url: expired, used, too large, wrong type, too many files", async () => {
  const cases: [string, number][] = [["expired", 410], ["used", 410], ["too_large", 413], ["bad_type", 400], ["too_many", 400]];
  for (const [status, code] of cases) {
    const res = await mod.handler(req({ kind: "actor", action: "upload_url", draft_id: DRAFT, file_kind: "video", size: 1, mime: "video/mp4" }), fakeDb({ reserve: { status } }));
    assertEquals(res.status, code, status);
  }
});

Deno.test("upload_url: limits per address and per draft", async () => {
  for (const p of ["apply-upload:", "apply-upload-draft:"]) {
    const db = fakeDb({ limited: [p] });
    assertEquals((await mod.handler(req({ kind: "creator", action: "upload_url", draft_id: DRAFT, file_kind: "video", size: 1, mime: "video/mp4" }), db)).status, 429, p);
    assert(!db.calls.some((c) => c.name === "public_application_reserve_file"));
  }
});

const PAYLOAD = {
  name: "Sam", email: "sam@example.test",
  headshot_path: `applications/${DRAFT}/headshot/a.jpg`,
  videos: [{ storage_path: `applications/${DRAFT}/video/a.mp4` }, { storage_path: `applications/${DRAFT}/video/b.mp4` }, { storage_path: `applications/${DRAFT}/video/c.mp4` }],
};
const FILES = [`applications/${DRAFT}/headshot/a.jpg`, `applications/${DRAFT}/video/a.mp4`, `applications/${DRAFT}/video/b.mp4`, `applications/${DRAFT}/video/c.mp4`];

Deno.test("submit succeeds when every named file exists in the draft folder", async () => {
  const db = fakeDb({ files: FILES });
  const res = await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: PAYLOAD }), db);
  assertEquals(res.status, 200);
  const call = db.calls.find((c) => c.name === "public_application_submit")!;
  assertEquals(call.args.p_draft_id, DRAFT);
  assertEquals(call.args.p_kind, "creator");
  assert(db.listed.every((l) => l.includes(`applications/${DRAFT}/`)));
});

Deno.test("submit: the creator YouTube field takes only a youtube.com or youtu.be address", async () => {
  for (const ok of ["https://www.youtube.com/@casey", "https://youtu.be/abc123", "http://m.youtube.com/channel/x", "https://youtube.com/watch?v=1"]) {
    const res = await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: { ...PAYLOAD, socials: { youtube: ok } } }), fakeDb({ files: FILES }));
    assertEquals(res.status, 200, ok);
  }
  for (const bad of ["https://vimeo.com/x", "youtube", "javascript:alert(1)", "https://youtube.com.evil.example/x", "https://notyoutube.com/x"]) {
    const db = fakeDb({ files: FILES });
    const res = await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: { ...PAYLOAD, socials: { youtube: bad } } }), db);
    assertEquals(res.status, 400, bad);
    assertEquals((await res.json()).field, "youtube");
    assert(!db.calls.some((c) => c.name === "public_application_submit"));
  }
});

Deno.test("submit: a file that was never uploaded, or another application's file, is refused before any write", async () => {
  const db = fakeDb({ files: FILES.slice(0, 3) });
  assertEquals((await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: PAYLOAD }), db)).status, 400);
  assert(!db.calls.some((c) => c.name === "public_application_submit"));
  const other = { ...PAYLOAD, headshot_path: "applications/22222222-2222-4222-8222-222222222222/headshot/a.jpg" };
  assertEquals((await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: other }), fakeDb({ files: FILES }))).status, 400);
});

Deno.test("submit: the hidden field gets a thank you and writes nothing", async () => {
  const db = fakeDb({ files: FILES });
  const res = await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: PAYLOAD, company_website: "http://spam.example" }), db);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).ok, true);
  assert(!db.calls.some((c) => c.name === "public_application_submit"));
});

Deno.test("submit: too fast looks like success but the database decides", async () => {
  const res = await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: PAYLOAD }), fakeDb({ files: FILES, submitResult: "too_fast" }));
  assertEquals(res.status, 200);
});

Deno.test("submit: database answers map to plain statuses", async () => {
  const cases: [string, number][] = [["not_found", 404], ["expired", 410], ["used", 410], ["too_many", 429], ["invalid:email", 400]];
  for (const [r, code] of cases) {
    const res = await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: PAYLOAD }), fakeDb({ files: FILES, submitResult: r }));
    assertEquals(res.status, code, r);
  }
});

Deno.test("submit: limits, bad draft id, missing payload", async () => {
  assertEquals((await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: PAYLOAD }), fakeDb({ files: FILES, limited: ["apply-submit:"] }))).status, 429);
  assertEquals((await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT, payload: PAYLOAD }), fakeDb({ files: FILES, limited: ["ip:"] }))).status, 429);
  assertEquals((await mod.handler(req({ kind: "creator", action: "submit", draft_id: "x", payload: PAYLOAD }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "creator", action: "submit", draft_id: DRAFT }), fakeDb())).status, 400);
});

Deno.test("a rate limit database error fails closed", async () => {
  const db = fakeDb();
  db.rpc = () => Promise.resolve({ data: null, error: { message: "down" } });
  assertEquals((await mod.handler(req({ kind: "creator", action: "begin" }), db)).status, 429);
});

// The crew form: no files.
const CREW = { name: "Casey", email: "casey@example.test", phone: "555 010 2000", city: "Austin", positions: ["Gaffer"], rates: "$650/day" };

Deno.test("crew: begin makes a crew draft", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ kind: "crew", action: "begin" }), db);
  assertEquals(res.status, 200);
  assertEquals(db.calls.find((c) => c.name === "public_application_begin")!.args.p_kind, "crew");
});

Deno.test("crew: upload_url is refused before any database call", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ kind: "crew", action: "upload_url", draft_id: DRAFT, file_kind: "video", size: 1, mime: "video/mp4" }), db);
  assertEquals(res.status, 400);
  assertEquals(db.calls.length, 0);
});

Deno.test("crew: upload_url for a resume reserves a slot and signs a path in the draft's resume folder", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ kind: "crew", action: "upload_url", draft_id: DRAFT, file_kind: "resume", size: 2048, mime: "application/pdf" }), db);
  assertEquals(res.status, 200);
  const out = await res.json();
  assertEquals(out.bucket, "crew-application-resumes");
  assert(new RegExp(`^applications/${DRAFT}/resume/[0-9a-f]{24}\\.pdf$`).test(out.path), out.path);
  const call = db.calls.find((c) => c.name === "public_crew_application_reserve_resume")!;
  assertEquals(call.args, { p_draft_id: DRAFT, p_size: 2048, p_mime: "application/pdf" });
  const docx = await mod.handler(req({ kind: "crew", action: "upload_url", draft_id: DRAFT, file_kind: "resume", size: 10, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), fakeDb());
  assert((await docx.json()).path.endsWith(".docx"));
});

Deno.test("crew: resume upload_url maps the database's refusals", async () => {
  const cases: [string, number][] = [["bad_type", 400], ["too_large", 413], ["too_many", 400], ["expired", 410], ["not_found", 404], ["quota", 429]];
  for (const [status, code] of cases) {
    const res = await mod.handler(req({ kind: "crew", action: "upload_url", draft_id: DRAFT, file_kind: "resume", size: 1, mime: "application/pdf" }), fakeDb({ reserve: { status } }));
    assertEquals(res.status, code, status);
  }
  assertEquals((await mod.handler(req({ kind: "crew", action: "upload_url", draft_id: "x", file_kind: "resume", size: 1, mime: "application/pdf" }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "creator", action: "upload_url", draft_id: DRAFT, file_kind: "resume", size: 1, mime: "application/pdf" }), fakeDb())).status, 400);
});

Deno.test("crew: a named resume must exist in the draft's resume folder", async () => {
  const path = `applications/${DRAFT}/resume/abc.pdf`;
  const missing = fakeDb();
  assertEquals((await mod.handler(req({ kind: "crew", action: "submit", draft_id: DRAFT, payload: { ...CREW, resume_path: path } }), missing)).status, 400);
  assert(!missing.calls.some((c) => c.name === "public_crew_application_submit"));
  const present = fakeDb({ files: [path] });
  const res = await mod.handler(req({ kind: "crew", action: "submit", draft_id: DRAFT, payload: { ...CREW, resume_path: path, resume_name: "Casey CV.pdf" } }), present);
  assertEquals(res.status, 200);
  assertEquals(present.listed, [`crew-application-resumes/applications/${DRAFT}/resume`]);
});

Deno.test("crew: submit calls the crew function and lists no storage", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ kind: "crew", action: "submit", draft_id: DRAFT, payload: CREW }), db);
  assertEquals(res.status, 200);
  const call = db.calls.find((c) => c.name === "public_crew_application_submit")!;
  assertEquals(call.args.p_draft_id, DRAFT);
  assertEquals((call.args.p_payload as Record<string, unknown>).city, "Austin");
  assert(!db.calls.some((c) => c.name === "public_application_submit"));
  assertEquals(db.listed, []);
});

Deno.test("crew: the hidden field gets a thank you and writes nothing", async () => {
  const db = fakeDb();
  const res = await mod.handler(req({ kind: "crew", action: "submit", draft_id: DRAFT, payload: CREW, company_website: "spam" }), db);
  assertEquals(res.status, 200);
  assert(!db.calls.some((c) => c.name === "public_crew_application_submit"));
});

Deno.test("crew: database answers map to plain statuses", async () => {
  const cases: [string, number][] = [["too_fast", 200], ["not_found", 404], ["expired", 410], ["used", 410], ["too_many", 429], ["invalid:phone", 400]];
  for (const [r, code] of cases) {
    const res = await mod.handler(req({ kind: "crew", action: "submit", draft_id: DRAFT, payload: CREW }), fakeDb({ submitResult: r }));
    assertEquals(res.status, code, r);
    if (r === "invalid:phone") assertEquals((await res.json()).field, "phone");
  }
});

Deno.test("crew: limits, bad draft id, missing payload", async () => {
  const db = fakeDb({ limited: ["apply-submit:"] });
  assertEquals((await mod.handler(req({ kind: "crew", action: "submit", draft_id: DRAFT, payload: CREW }), db)).status, 429);
  assert(!db.calls.some((c) => c.name === "public_crew_application_submit"));
  assertEquals((await mod.handler(req({ kind: "crew", action: "submit", draft_id: "x", payload: CREW }), fakeDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "crew", action: "submit", draft_id: DRAFT }), fakeDb())).status, 400);
});

// ---------------------------------------------------------------- contractor invoice form (US-043)

function invoiceDb(o: { submitResult?: string; reserve?: Record<string, unknown>; files?: string[]; beginResult?: string | null } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  return {
    calls,
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      if (name === "public_link_rate_hit") return Promise.resolve({ data: true, error: null });
      if (name === "contractor_invoice_begin") return Promise.resolve({ data: o.beginResult === undefined ? DRAFT : o.beginResult, error: null });
      if (name === "contractor_invoice_reserve_file") return Promise.resolve({ data: o.reserve ?? { status: "ok", bucket: "contractor-invoices" }, error: null });
      if (name === "contractor_invoice_submit") return Promise.resolve({ data: o.submitResult ?? "ok", error: null });
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
    storage: {
      from(bucket: string) {
        return {
          createSignedUploadUrl(path: string) {
            return Promise.resolve({ data: { signedUrl: `https://signed.example/${bucket}/${path}`, token: "upload-ticket", path }, error: null });
          },
          list(folder: string) {
            return Promise.resolve({ data: (o.files ?? []).filter((f) => f.startsWith(folder + "/")).map((f) => ({ name: f.slice(folder.length + 1) })), error: null });
          },
        };
      },
    },
  };
}

Deno.test("invoice: begin uses the invoice draft function", async () => {
  const db = invoiceDb();
  const res = await mod.handler(req({ kind: "invoice", action: "begin" }), db);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).draft_id, DRAFT);
  assert(db.calls.some((c) => c.name === "contractor_invoice_begin"));
  assert(!db.calls.some((c) => c.name === "public_application_begin"));
});

Deno.test("invoice: upload addresses stay inside the draft folder of the private bucket", async () => {
  const db = invoiceDb();
  const res = await mod.handler(req({ kind: "invoice", action: "upload_url", draft_id: DRAFT, file_kind: "invoice", size: 2000, mime: "application/pdf" }), db);
  assertEquals(res.status, 200);
  const json = await res.json();
  assertEquals(json.bucket, "contractor-invoices");
  assert(String(json.path).startsWith(`invoices/${DRAFT}/invoice/`));
  assert(String(json.path).endsWith(".pdf"));
});

Deno.test("invoice: bad file kinds, types and sizes are refused", async () => {
  assertEquals((await mod.handler(req({ kind: "invoice", action: "upload_url", draft_id: DRAFT, file_kind: "video", size: 10, mime: "application/pdf" }), invoiceDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "invoice", action: "upload_url", draft_id: DRAFT, file_kind: "invoice", size: 10, mime: "video/mp4" }), invoiceDb())).status, 400);
  assertEquals((await mod.handler(req({ kind: "invoice", action: "upload_url", draft_id: DRAFT, file_kind: "receipt", size: 10, mime: "image/png" }), invoiceDb({ reserve: { status: "too_large" } }))).status, 413);
  assertEquals((await mod.handler(req({ kind: "invoice", action: "upload_url", draft_id: "nope", file_kind: "invoice", size: 10, mime: "application/pdf" }), invoiceDb())).status, 400);
});

Deno.test("invoice: submit passes the answers and checked file paths, and returns only ok", async () => {
  const invoicePath = `invoices/${DRAFT}/invoice/abc.pdf`;
  const db = invoiceDb({ files: [invoicePath] });
  const res = await mod.handler(req({ kind: "invoice", action: "submit", draft_id: DRAFT, payload: { legal_name: "Casey", tax_status: "SSN", invoice_path: invoicePath } }), db);
  assertEquals(res.status, 200);
  const json = await res.json();
  assertEquals(json, { ok: true });
  const call = db.calls.find((c) => c.name === "contractor_invoice_submit");
  assertEquals(call?.args.p_invoice_path, invoicePath);
  assertEquals(call?.args.p_receipt_path, null);
});

Deno.test("invoice: a file that is not in the draft folder is refused before the database", async () => {
  const db = invoiceDb({ files: [] });
  const res = await mod.handler(req({ kind: "invoice", action: "submit", draft_id: DRAFT, payload: { invoice_path: `invoices/${DRAFT}/invoice/missing.pdf` } }), db);
  assertEquals(res.status, 400);
  assertEquals((await res.json()).field, "files");
  assert(!db.calls.some((c) => c.name === "contractor_invoice_submit"));
  const other = await mod.handler(req({ kind: "invoice", action: "submit", draft_id: DRAFT, payload: { receipt_path: "invoices/11111111-2222-4111-8111-111111111111/receipt/x.pdf" } }), invoiceDb({ files: ["invoices/11111111-2222-4111-8111-111111111111/receipt/x.pdf"] }));
  assertEquals(other.status, 400);
});

Deno.test("invoice: field problems come back as the field name", async () => {
  const res = await mod.handler(req({ kind: "invoice", action: "submit", draft_id: DRAFT, payload: {} }), invoiceDb({ submitResult: "invalid:amount_due" }));
  assertEquals(res.status, 400);
  assertEquals(await res.json(), { error: "invalid", field: "amount_due" });
});

Deno.test("invoice: the hidden field drops a bot without writing", async () => {
  const db = invoiceDb();
  const res = await mod.handler(req({ kind: "invoice", action: "submit", draft_id: DRAFT, payload: {}, company_website: "spam" }), db);
  assertEquals(res.status, 200);
  assert(!db.calls.some((c) => c.name === "contractor_invoice_submit"));
});
