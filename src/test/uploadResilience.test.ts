/**
 * US-032: the resumable upload wrapper and the screen wake lock used by the public forms.
 * tus-js-client is replaced by a recording double; the real network path is checked against
 * production by hand (see the build log).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

interface TusOptions {
  endpoint: string;
  headers: Record<string, string>;
  chunkSize: number;
  metadata: Record<string, string>;
  onProgress: (sent: number, total: number) => void;
  onError: (e: Error) => void;
  onSuccess: () => void;
}
const instances: { opts: TusOptions; start: ReturnType<typeof vi.fn>; abort: ReturnType<typeof vi.fn> }[] = [];
vi.mock("tus-js-client", () => ({
  Upload: class {
    opts: TusOptions;
    start = vi.fn();
    abort = vi.fn(() => Promise.resolve());
    constructor(_body: Blob, opts: TusOptions) {
      this.opts = opts;
      instances.push(this);
    }
  },
}));

import { RESUMABLE_CHUNK_BYTES, ResumableUploadError, createResumableUpload, isResumableRouteUnavailable } from "@/lib/resumableUpload";
import { holdUploadWakeLock, wakeLockHolders } from "@/lib/uploadWakeLock";

const make = (onProgress?: (f: number) => void) =>
  createResumableUpload({ bucket: "b", path: "applications/d/video/x.mp4", token: "tok", body: new Blob(["x"]), contentType: "video/mp4", onProgress, supabaseUrl: "https://p.supabase.co/", apiKey: "pk" });

describe("resumable upload", () => {
  afterEach(() => { instances.length = 0; });

  it("sends 6 MB chunks to the signed TUS route with the token as the signature", async () => {
    const progress = vi.fn();
    const up = make(progress);
    const done = up.start();
    const t = instances[0];
    expect(t.opts.endpoint).toBe("https://p.supabase.co/storage/v1/upload/resumable/sign");
    expect(t.opts.headers).toEqual({ apikey: "pk", "x-signature": "tok", "x-upsert": "false" });
    expect(t.opts.chunkSize).toBe(RESUMABLE_CHUNK_BYTES);
    expect(RESUMABLE_CHUNK_BYTES).toBe(6 * 1024 * 1024);
    expect(t.opts.metadata).toMatchObject({ bucketName: "b", objectName: "applications/d/video/x.mp4", contentType: "video/mp4" });
    t.opts.onProgress(3, 4);
    expect(progress).toHaveBeenLastCalledWith(0.75);
    t.opts.onSuccess();
    await expect(done).resolves.toBeUndefined();
  });

  it("after a failure, start() again continues the same tus upload instead of making a new one", async () => {
    const up = make();
    const first = up.start();
    instances[0].opts.onError(new Error("network"));
    await expect(first).rejects.toBeInstanceOf(ResumableUploadError);
    const second = up.start();
    expect(instances).toHaveLength(1);
    expect(instances[0].start).toHaveBeenCalledTimes(2);
    instances[0].opts.onSuccess();
    await expect(second).resolves.toBeUndefined();
    await expect(up.start()).resolves.toBeUndefined();
    expect(instances[0].start).toHaveBeenCalledTimes(2);
  });

  it("treats only a missing route as a reason to fall back to a plain upload", () => {
    expect(isResumableRouteUnavailable(new ResumableUploadError("x", 404, "Not Found"))).toBe(true);
    expect(isResumableRouteUnavailable(new ResumableUploadError("x", 404, "invalid signature"))).toBe(false);
    expect(isResumableRouteUnavailable(new ResumableUploadError("x", null, ""))).toBe(false);
    expect(isResumableRouteUnavailable(new ResumableUploadError("x", 413, ""))).toBe(false);
    expect(isResumableRouteUnavailable(new Error("x"))).toBe(false);
  });
});

describe("screen wake lock", () => {
  afterEach(() => { delete (navigator as unknown as { wakeLock?: unknown }).wakeLock; });

  it("asks once for overlapping uploads and releases after the last one", async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release }));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    const a = holdUploadWakeLock();
    const b = holdUploadWakeLock();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(wakeLockHolders()).toBe(2);
    a();
    a();
    expect(release).not.toHaveBeenCalled();
    b();
    expect(release).toHaveBeenCalledTimes(1);
    expect(wakeLockHolders()).toBe(0);
  });

  it("does nothing where the browser has no wake lock, and a refusal does not throw", async () => {
    const off = holdUploadWakeLock();
    expect(wakeLockHolders()).toBe(0);
    off();
    const request = vi.fn(() => Promise.reject(new Error("battery saver")));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const release = holdUploadWakeLock();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    release();
    warn.mockRestore();
  });
});
