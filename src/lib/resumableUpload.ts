// Resumable (TUS) uploads to a signed upload address, for the public application forms (US-032).
//
// A single PUT of a big phone video has to succeed in one go: a tunnel, a cell handover or the
// screen locking throws the whole transfer away. TUS sends the file in 6 MB chunks and, after a
// drop, asks the server how much arrived (HEAD) and continues from there.
//
// Supabase Storage serves TUS at /storage/v1/upload/resumable and a signed variant at
// /storage/v1/upload/resumable/sign, which authorises each request with the x-signature header
// instead of a user login. The signature is the same token public-apply already makes with
// createSignedUploadUrl, so nothing about who may write where changes: the publishable key gets
// past the gateway and the token is the only write grant, for the one path the function chose.
// The bucket's type and size limits still apply when the upload is created.
//
// Ported from goodo-studios-dashboard src/lib/resumableUpload.ts. One change: the caller gets a
// handle whose start() can be called again after a failure, and the same tus upload continues
// from the server's offset instead of starting over.
import { Upload, type DetailedError } from "tus-js-client";

/** Supabase only accepts 6 MB chunks for TUS. */
export const RESUMABLE_CHUNK_BYTES = 6 * 1024 * 1024;

/** How long tus-js-client waits before each automatic retry of a dropped request, in ms. */
export const RESUMABLE_RETRY_DELAYS_MS = [0, 1000, 3000, 5000, 10000, 20000];

export interface ResumableUploadOptions {
  bucket: string;
  path: string;
  token: string;
  body: Blob;
  contentType: string;
  /** 0 to 1, as the server acknowledges bytes. */
  onProgress?: (fraction: number) => void;
  /** Defaults to the project's Supabase address and publishable key. */
  supabaseUrl?: string;
  apiKey?: string;
}

/** Why a resumable upload failed. status is null when no answer arrived (offline). */
export class ResumableUploadError extends Error {
  readonly status: number | null;
  readonly body: string;

  constructor(message: string, status: number | null, body: string) {
    super(message);
    this.name = "ResumableUploadError";
    this.status = status;
    this.body = body;
  }
}

/**
 * The create request was answered as if the TUS route did not exist. Nothing was written, so the
 * caller may fall back to a single PUT with the same token.
 */
export function isResumableRouteUnavailable(error: unknown): boolean {
  return (
    error instanceof ResumableUploadError &&
    error.status !== null &&
    [404, 405, 501].includes(error.status) &&
    !/signature|token|jwt/i.test(error.body)
  );
}

function toResumableError(error: Error | DetailedError): ResumableUploadError {
  const response = (error as DetailedError).originalResponse ?? null;
  const status = response ? response.getStatus() : null;
  const body = response ? (response.getBody() ?? "") : "";
  return new ResumableUploadError(`resumable upload failed${status === null ? "" : ` (http ${status})`}: ${error.message}`, status, body.slice(0, 500));
}

export interface ResumableUpload {
  /** Starts the upload, or continues it from the server's offset after a failure. */
  start(): Promise<void>;
  /** Stops sending. A later start() continues from where the server got to. */
  abort(): void;
}

export function createResumableUpload(options: ResumableUploadOptions): ResumableUpload {
  const { bucket, path, token, body, contentType, onProgress } = options;
  const base = (options.supabaseUrl ?? import.meta.env.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const apiKey = options.apiKey ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
  let settle: { resolve: () => void; reject: (e: ResumableUploadError) => void } | null = null;
  let done = false;

  const upload = new Upload(body, {
    endpoint: `${base}/storage/v1/upload/resumable/sign`,
    headers: { apikey: apiKey, "x-signature": token, "x-upsert": "false" },
    chunkSize: RESUMABLE_CHUNK_BYTES,
    retryDelays: RESUMABLE_RETRY_DELAYS_MS,
    uploadDataDuringCreation: true,
    // Every file gets a fresh path and token, so there is never an upload from an earlier page
    // load to pick up. Continuing within this handle needs no stored fingerprint: the tus upload
    // keeps its address and asks the server for the offset.
    storeFingerprintForResuming: false,
    removeFingerprintOnSuccess: true,
    metadata: { bucketName: bucket, objectName: path, contentType, cacheControl: "3600" },
    onProgress: (sent, total) => {
      if (total > 0) onProgress?.(Math.min(1, sent / total));
    },
    onError: (error) => {
      const s = settle;
      settle = null;
      s?.reject(toResumableError(error));
    },
    onSuccess: () => {
      done = true;
      const s = settle;
      settle = null;
      s?.resolve();
    },
  });

  return {
    start() {
      if (done) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        settle = { resolve, reject };
        upload.start();
      });
    },
    abort() {
      void upload.abort(false);
    },
  };
}
