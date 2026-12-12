/**
 * Ad Studio reference library (US-010), storage and row calls of src/lib/adStudioReferences.ts.
 *
 * - upload: a refused file never reaches storage; a good one goes to <account>/references/<uuid>
 *   with its type and gets a row labelled from the file name; when the row insert fails the
 *   uploaded file is removed again.
 * - delete removes the stored file, then the row; a storage failure keeps the row.
 * - thumbnails use one createSignedUrls call for all paths.
 * - describe and import go to their edge functions and surface the function's error message.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const calls: string[] = [];
  const state = { insertError: null as null | { message: string }, removeError: null as null | { message: string } };
  const query = (table: string, op: string, payload?: unknown) => {
    const q = {
      eq: (c: string, v: unknown) => (calls.push(`${table}.${op}.eq(${c}=${String(v)})`), q),
      order: () => q,
      select: () => q,
      then: (resolve: (r: unknown) => void) => {
        if (op === "insert" && state.insertError) return resolve({ data: null, error: state.insertError });
        const row = { id: "new-id", ...(payload as object) };
        resolve({ data: op === "delete" ? null : [row], error: null });
      },
    };
    return q;
  };
  const storage = {
    upload: vi.fn(async (path: string) => (calls.push(`storage.upload(${path})`), { data: { path }, error: null })),
    remove: vi.fn(async (paths: string[]) => (calls.push(`storage.remove(${paths.join(",")})`), { data: [], error: state.removeError })),
    createSignedUrls: vi.fn(async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://signed.test/${p}`, error: null })), error: null })),
  };
  const invoke = vi.fn();
  const supabase = {
    from: (table: string) => ({
      select: () => query(table, "select"),
      insert: (v: unknown) => (calls.push(`${table}.insert`), query(table, "insert", v)),
      update: (v: unknown) => query(table, "update", v),
      delete: () => (calls.push(`${table}.delete`), query(table, "delete")),
    }),
    storage: { from: vi.fn(() => storage) },
    functions: { invoke },
  };
  return { calls, state, storage, invoke, supabase };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: h.supabase }));

import {
  deleteReference,
  describeReference,
  importStoreReferences,
  signedReferenceUrls,
  uploadReference,
} from "@/lib/adStudioReferences";

const ACCOUNT = "act_staging_bearaby";

beforeEach(() => {
  h.calls.length = 0;
  h.state.insertError = null;
  h.state.removeError = null;
  vi.clearAllMocks();
});

describe("uploadReference", () => {
  it("refuses a wrong file before touching storage", async () => {
    await expect(uploadReference(ACCOUNT, new File(["x"], "a.gif", { type: "image/gif" }))).rejects.toThrow("a.gif is not a png, jpeg or webp image.");
    expect(h.storage.upload).not.toHaveBeenCalled();
  });

  it("stores the file under the account's references folder and adds a labelled row", async () => {
    const file = new File([new Uint8Array([1, 2])], "cloud_blanket.jpeg", { type: "image/jpeg" });
    const saved = await uploadReference(ACCOUNT, file);
    const [path, body, opts] = h.storage.upload.mock.calls[0] as unknown as [string, File, { contentType: string; upsert: boolean }];
    expect(path).toMatch(new RegExp(`^${ACCOUNT}/references/[0-9a-f-]{36}\\.jpg$`));
    expect(body).toBe(file);
    expect(opts).toEqual({ contentType: "image/jpeg", upsert: false });
    expect(saved).toMatchObject({ account_id: ACCOUNT, storage_path: path, label: "cloud blanket", kind: "other" });
  });

  it("removes the uploaded file when the row cannot be added", async () => {
    h.state.insertError = { message: "permission denied" };
    await expect(uploadReference(ACCOUNT, new File(["x"], "a.png", { type: "image/png" }))).rejects.toThrow("permission denied");
    const uploaded = h.storage.upload.mock.calls[0][0];
    expect(h.storage.remove).toHaveBeenCalledWith([uploaded]);
  });
});

describe("deleteReference", () => {
  it("removes the stored file, then the row", async () => {
    await deleteReference({ id: "r1", storage_path: `${ACCOUNT}/references/r1.png` });
    expect(h.calls).toEqual([`storage.remove(${ACCOUNT}/references/r1.png)`, "ad_studio_references.delete", "ad_studio_references.delete.eq(id=r1)"]);
  });

  it("keeps the row when the file cannot be removed", async () => {
    h.state.removeError = { message: "storage down" };
    await expect(deleteReference({ id: "r1", storage_path: `${ACCOUNT}/references/r1.png` })).rejects.toThrow("storage down");
    expect(h.calls).not.toContain("ad_studio_references.delete");
  });
});

describe("thumbnails and server calls", () => {
  it("signs every thumbnail in one call", async () => {
    const urls = await signedReferenceUrls(["a/references/1.png", "a/references/2.png"]);
    expect(h.storage.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(h.storage.createSignedUrls).toHaveBeenCalledWith(["a/references/1.png", "a/references/2.png"], 3600);
    expect(urls["a/references/2.png"]).toBe("https://signed.test/a/references/2.png");
    expect(await signedReferenceUrls([])).toEqual({});
    expect(h.storage.createSignedUrls).toHaveBeenCalledTimes(1);
  });

  it("describe and import call their functions and pass the server's error on", async () => {
    h.invoke.mockResolvedValueOnce({ data: { description: "A mug.", tags: ["mug"] }, error: null });
    expect(await describeReference("r1")).toEqual({ description: "A mug.", tags: ["mug"] });
    expect(h.invoke).toHaveBeenCalledWith("ad-studio-reference-describe", { body: { reference_id: "r1" } });

    const context = new Response(JSON.stringify({ error: "The store address must be a public domain name." }), { status: 400 });
    h.invoke.mockResolvedValueOnce({ data: null, error: { message: "Edge Function returned a non-2xx status code", context } });
    await expect(importStoreReferences(ACCOUNT, "localhost")).rejects.toThrow("The store address must be a public domain name.");
    expect(h.invoke).toHaveBeenLastCalledWith("ad-studio-reference-import", { body: { account_id: ACCOUNT, store_url: "localhost" } });
  });
});
