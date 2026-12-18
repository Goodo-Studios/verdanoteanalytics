// Reads and calls for the Gmail draft engine (US-054). Drafts only: the gmail-drafts function has no
// send, and nothing here offers one. Templates are read and written directly under the staff row rules.
import { DashboardError, db, unwrap } from "./api";
import { supabase } from "@/integrations/supabase/client";
import { edgeFunctionError } from "@/lib/edgeFunctionError";

export type DraftKind = "availability" | "talent_call_sheet";

export interface EmailTemplate {
  id: string;
  kind: string;
  name: string;
  subject: string;
  body: string;
}

export interface RenderedDraft {
  personId: string;
  personName: string;
  to: string | null;
  subject: string;
  body: string;
  gaps: string[];
}

export interface DraftPreview {
  drafts: RenderedDraft[];
  blocked_by_gaps: boolean;
  can_accept_gaps: boolean;
  connected: boolean;
  email: string | null;
}

export interface DraftRequest {
  kind: DraftKind;
  template_id: string;
  /** The one edit before creating. */
  template?: { subject: string; body: string };
  shared?: Record<string, string>;
  actor_ids?: string[];
  call_sheet_id?: string;
  shoot_id?: string | null;
  client_slug?: string | null;
  accept_gaps?: boolean;
}

export interface GmailStatus {
  configured: boolean;
  missing?: string[];
  connected: boolean;
  email: string | null;
}

export interface CreateResult {
  created: { person_id: string; draft_id: string; thread_id: string | null }[];
  email: string;
}

async function call<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke("gmail-drafts", { body });
  if (error) {
    const ctx = (error as { context?: unknown }).context;
    if (ctx instanceof Response) {
      const j = await ctx.clone().json().catch(() => null) as { error?: string; created?: unknown[]; step?: string; google_status?: number } | null;
      if (j?.error === "not_connected") throw new DashboardError({ message: "Connect your Gmail first." });
      if (j?.error === "gaps") throw new DashboardError({ message: "Some details are missing. Fill them in or accept the gaps." });
      if (j?.error === "reconnect_needed") throw new DashboardError({ message: "Gmail needs to be connected again." });
      if (j?.error === "google_error") {
        const made = Array.isArray(j.created) ? j.created.length : 0;
        throw new DashboardError({ message: `Gmail refused (${j.step ?? "request"}, ${j.google_status ?? "error"}).${made ? ` ${made} draft${made === 1 ? " was" : "s were"} already made; check Gmail before trying again.` : ""}` });
      }
    }
    throw new DashboardError({ message: await edgeFunctionError(error, fallback) });
  }
  return data as T;
}

export const gmailStatus = () => call<GmailStatus>({ action: "status" }, "Gmail status could not be loaded.");

export async function gmailConnectUrl(returnPath: string): Promise<string> {
  const r = await call<{ url: string }>({ action: "auth_url", return_path: returnPath }, "Gmail could not be connected.");
  return r.url;
}

export const gmailDisconnect = () => call<{ ok: boolean }>({ action: "disconnect" }, "Gmail could not be disconnected.");
export const previewDrafts = (req: DraftRequest) => call<DraftPreview>({ action: "preview", ...req }, "The preview could not be built.");
export const createDrafts = (req: DraftRequest) => call<CreateResult>({ action: "create", ...req }, "The drafts could not be created.");

export function loadEmailTemplates(kind: DraftKind): Promise<EmailTemplate[]> {
  return unwrap(db.from("email_templates").select<EmailTemplate[]>("id, kind, name, subject, body").eq("kind", kind).order("name"));
}
