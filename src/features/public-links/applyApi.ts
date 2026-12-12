// The browser side of the public-apply function: the creator, actor and crew application forms.
// No login. A draft id from `begin` is the only thing the later calls need.
//
// Files go to storage as resumable (TUS) uploads on the signed address the function makes, so a
// dropped phone connection continues from the last chunk instead of starting over, and the screen
// wake lock is held while a file is sending (US-032). If the resumable route is not there, the
// same token is used for one plain upload.
import { supabase } from "@/integrations/supabase/client";
import { createResumableUpload, isResumableRouteUnavailable } from "@/lib/resumableUpload";
import { holdUploadWakeLock } from "@/lib/uploadWakeLock";
import { failureFromStatus, type LinkFailure } from "./publicLinkApi";

export type ApplyKind = "creator" | "actor";
export type FormKind = ApplyKind | "crew";
export type FileKind = "headshot" | "video" | "resume";
export type ApplyResult<T> = { ok: true; data: T } | { ok: false; reason: LinkFailure | "too_many_files" | "bad_type"; field?: string };

const FUNCTION_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-apply`;

/** The hidden field name. People never see it; a bot that fills every field fills it. */
export const HONEYPOT_FIELD = "company_website";

export const LIMITS = {
  headshotBytes: 5 * 1024 * 1024,
  videoBytes: 250 * 1024 * 1024,
  resumeBytes: 10 * 1024 * 1024,
  videos: { creator: { min: 3, max: 8 }, actor: { min: 1, max: 8 } },
  headshotTypes: ["image/jpeg", "image/png", "image/webp"],
  videoTypes: ["video/mp4", "video/quicktime", "video/webm"],
  resumeTypes: ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
} as const;

export async function callApply<T>(body: Record<string, unknown>, fetchImpl: typeof fetch = fetch): Promise<ApplyResult<T>> {
  try {
    const res = await fetchImpl(FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify(body),
    });
    let json: { error?: string; field?: string } | null = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (res.ok) return { ok: true, data: json as T };
    if (json?.error === "too_many_files") return { ok: false, reason: "too_many_files" };
    if (json?.error === "bad_type") return { ok: false, reason: "bad_type" };
    return { ok: false, reason: failureFromStatus(res.status, json?.error), field: json?.field };
  } catch {
    return { ok: false, reason: "error" };
  }
}

/** Some phones and older browsers give a Word file no type; the extension decides then. */
export function fileType(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  const ext = file.name.toLowerCase().split(".").pop();
  if (ext === "pdf") return "application/pdf";
  if (ext === "doc") return "application/msword";
  if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return "";
}

/** The plain sentence for a file that cannot be used, or null when it is fine. */
export function checkFile(file: { name?: string; type: string; size: number }, fileKind: FileKind): string | null {
  const type = fileType({ name: file.name ?? "", type: file.type });
  if (fileKind === "resume") {
    if (!(LIMITS.resumeTypes as readonly string[]).includes(type)) return "Please use a PDF or Word file for your resume.";
    if (file.size > LIMITS.resumeBytes) return "That resume is over 10 MB. Please use a smaller file.";
    if (file.size < 1) return "That file is empty.";
    return null;
  }
  const types: readonly string[] = fileKind === "headshot" ? LIMITS.headshotTypes : LIMITS.videoTypes;
  const max = fileKind === "headshot" ? LIMITS.headshotBytes : LIMITS.videoBytes;
  if (!types.includes(type)) return fileKind === "headshot" ? "Please use a JPG, PNG or WebP photo." : "Please use an MP4, MOV or WebM video.";
  if (file.size > max) return fileKind === "headshot" ? "That photo is over 5 MB. Please use a smaller one." : "That video is over 250 MB. Please use a smaller one.";
  if (file.size < 1) return "That file is empty.";
  return null;
}

export interface UploadedFile {
  path: string;
  name: string;
  size: number;
  mime: string;
}

/** A file with its signed address. send() uploads it; after a failure, send() again continues it. */
export interface PendingUpload {
  file: UploadedFile;
  send(onProgress?: (fraction: number) => void): Promise<boolean>;
  abort(): void;
}

/** The plain sentence for an upload address the function refused. */
export function ticketProblem(reason: string): string {
  if (reason === "too_many_files") return "That is the most files we can take.";
  if (reason === "expired") return "This page has been open a long time. Please reload it and start again.";
  if (reason === "bad_type") return "That type of file is not accepted.";
  return "That file did not upload. Please try again.";
}

/** Asks for a signed address inside this draft's folder. Sending is a separate step (send). */
export async function prepareUpload(kind: FormKind, draftId: string, fileKind: FileKind, file: File): Promise<ApplyResult<PendingUpload>> {
  const mime = fileType(file);
  const ticket = await callApply<{ path: string; bucket: string; token: string | null }>({
    kind, action: "upload_url", draft_id: draftId, file_kind: fileKind, size: file.size, mime,
  });
  if (!ticket.ok) return ticket;
  const token = ticket.data.token;
  if (!token) return { ok: false, reason: "error" };
  const { bucket, path } = ticket.data;
  let progress: ((f: number) => void) | undefined;
  const resumable = createResumableUpload({ bucket, path, token, body: file, contentType: mime, onProgress: (f) => progress?.(f) });
  return {
    ok: true,
    data: {
      file: { path, name: file.name, size: file.size, mime },
      abort: () => resumable.abort(),
      async send(onProgress) {
        progress = onProgress;
        const release = holdUploadWakeLock();
        try {
          await resumable.start();
          return true;
        } catch (e) {
          if (!isResumableRouteUnavailable(e)) {
            console.warn("[apply] upload stopped", e);
            return false;
          }
          const { error } = await supabase.storage.from(bucket).uploadToSignedUrl(path, token, file, { contentType: mime });
          if (error) return false;
          onProgress?.(1);
          return true;
        } finally {
          release();
        }
      },
    },
  };
}

/** Asks for a signed address and sends the file to it in one go. */
export async function uploadFile(kind: FormKind, draftId: string, fileKind: FileKind, file: File, onProgress?: (fraction: number) => void): Promise<ApplyResult<UploadedFile>> {
  const prepared = await prepareUpload(kind, draftId, fileKind, file);
  if (!prepared.ok) return prepared;
  if (!(await prepared.data.send(onProgress))) return { ok: false, reason: "error" };
  return { ok: true, data: prepared.data.file };
}
