// "Availability check" and "Draft talent emails" (US-054): pick a template, fill the shared details,
// preview every draft with its gaps, edit once, then create one Gmail draft per person in the
// signed-in person's own Gmail. There is no send button anywhere: Verdanote only makes drafts.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LoadingState, SelectField, TextField, TextareaField } from "@/components/page-kit";
import {
  createDrafts,
  gmailConnectUrl,
  gmailStatus,
  loadEmailTemplates,
  previewDrafts,
  type DraftKind,
  type DraftPreview,
  type DraftRequest,
  type EmailTemplate,
  type GmailStatus,
} from "./emailDraftsApi";
import { draftSummary, sharedFieldsFor, type SharedFieldDef } from "./emailDraftsModel";

export interface DraftEmailsDialogProps {
  open: boolean;
  onClose: () => void;
  kind: DraftKind;
  title: string;
  actorIds?: string[];
  callSheetId?: string;
  shootId?: string | null;
  clientSlug?: string | null;
  /** Starting values for the shared fields (client name, shoot date, ...). */
  initialShared?: Record<string, string>;
  /** Where Google sends the browser back to after connecting. */
  returnPath: string;
  /** Called with the number of drafts made. */
  onCreated?: (count: number) => void;
}

export function DraftEmailsDialog({ open, onClose, kind, title, actorIds, callSheetId, shootId, clientSlug, initialShared, returnPath, onCreated }: DraftEmailsDialogProps) {
  const fields: SharedFieldDef[] = sharedFieldsFor(kind);
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [templates, setTemplates] = useState<EmailTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [shared, setShared] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<DraftPreview | null>(null);
  const [acceptGaps, setAcceptGaps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const seq = useRef(0);

  // Load once per opening.
  useEffect(() => {
    if (!open) return;
    setResult(null);
    setError(null);
    setPreview(null);
    setAcceptGaps(false);
    setShared({ ...initialShared });
    let cancelled = false;
    void Promise.all([gmailStatus(), loadEmailTemplates(kind)])
      .then(([s, t]) => {
        if (cancelled) return;
        setStatus(s);
        setTemplates(t);
        const first = t[0];
        if (first) {
          setTemplateId(first.id);
          setSubject(first.subject);
          setBody(first.body);
        }
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Could not load."));
    return () => {
      cancelled = true;
    };
    // initialShared is read once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind]);

  const request = (extra: Partial<DraftRequest> = {}): DraftRequest => ({
    kind,
    template_id: templateId,
    template: { subject, body },
    shared: Object.fromEntries(Object.entries(shared).filter(([, v]) => v.trim() !== "")),
    actor_ids: actorIds,
    call_sheet_id: callSheetId,
    shoot_id: shootId ?? null,
    client_slug: clientSlug ?? null,
    ...extra,
  });

  // Rebuild the preview when the text or the shared details change.
  useEffect(() => {
    if (!open || !templateId || !status?.configured) return;
    const mine = ++seq.current;
    const t = setTimeout(() => {
      previewDrafts(request())
        .then((p) => {
          if (seq.current !== mine) return;
          setPreview(p);
          setError(null);
        })
        .catch((e: unknown) => seq.current === mine && setError(e instanceof Error ? e.message : "The preview could not be built."));
    }, 350);
    return () => clearTimeout(t);
    // request() reads the state listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, templateId, subject, body, shared, status?.configured]);

  function pickTemplate(id: string) {
    const t = templates?.find((x) => x.id === id);
    setTemplateId(id);
    if (t) {
      setSubject(t.subject);
      setBody(t.body);
    }
  }

  async function connect() {
    setBusy(true);
    try {
      window.location.assign(await gmailConnectUrl(returnPath));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gmail could not be connected.");
      setBusy(false);
    }
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await createDrafts(request({ accept_gaps: acceptGaps }));
      setResult(`${r.created.length} draft${r.created.length === 1 ? "" : "s"} created in ${r.email}. Open Gmail to review and send them yourself.`);
      onCreated?.(r.created.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The drafts could not be created.");
    } finally {
      setBusy(false);
    }
  }

  const gapCount = preview?.drafts.filter((d) => d.gaps.length).length ?? 0;
  const canCreate = !!preview && status?.connected && !busy && (!preview.blocked_by_gaps || (acceptGaps && preview.can_accept_gaps)) && preview.drafts.every((d) => d.to);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent data-testid="draft-emails-dialog" className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Verdanote makes one Gmail draft per person in your own Gmail. Nothing is sent: you review and send each one in Gmail.</DialogDescription>

        {!status || !templates ? (
          error ? <p role="alert" className="text-sm text-destructive">{error}</p> : <LoadingState label="Loading" />
        ) : !status.configured ? (
          <p role="status" className="text-sm" data-testid="gmail-not-configured">Gmail drafts are not set up yet. Ask an admin to add the Gmail connection ({status.missing?.join(", ")}).</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="gmail-connection">
              {status.connected ? (
                <span>Drafts go to <strong>{status.email}</strong>.</span>
              ) : (
                <>
                  <span>Connect your Gmail so drafts land in your own account.</span>
                  <Button type="button" size="sm" disabled={busy} onClick={() => void connect()}>Connect Gmail</Button>
                </>
              )}
            </div>

            <SelectField
              label="Template"
              value={templateId}
              onChange={(e) => pickTemplate(e.target.value)}
              options={templates.map((t) => ({ value: t.id, label: t.name }))}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map((f) => (
                <TextField
                  key={f.key}
                  label={f.label}
                  value={shared[f.key] ?? ""}
                  placeholder={f.placeholder}
                  type={f.type ?? "text"}
                  onChange={(e) => setShared((s) => ({ ...s, [f.key]: e.target.value }))}
                />
              ))}
            </div>
            <TextField label="Subject (edit once for everyone)" value={subject} onChange={(e) => setSubject(e.target.value)} />
            <TextareaField label="Message (edit once for everyone)" rows={8} value={body} onChange={(e) => setBody(e.target.value)} />

            <section aria-label="Preview" className="space-y-2" data-testid="draft-preview">
              <h3 className="text-sm font-medium">Preview{preview ? `: ${draftSummary(preview.drafts)}` : ""}</h3>
              {!preview ? <LoadingState label="Building preview" /> : (
                <ul className="max-h-64 space-y-2 overflow-y-auto">
                  {preview.drafts.map((d) => (
                    <li key={d.personId} className="rounded-md border p-2 text-sm" data-testid={`draft-${d.personId}`}>
                      <p className="font-medium">{d.personName} <span className="font-normal text-muted-foreground">{d.to ?? "no email address"}</span></p>
                      <p className="text-muted-foreground">{d.subject}</p>
                      <p className="whitespace-pre-wrap">{d.body.split(/(\[\[MISSING: [a-z0-9_]+\]\])/gi).map((part, i) => /^\[\[MISSING:/.test(part) ? <mark key={i} className="rounded bg-destructive/15 px-1 text-destructive">{part}</mark> : <span key={i}>{part}</span>)}</p>
                      {d.gaps.length > 0 && <p role="alert" className="text-xs text-destructive">Missing: {d.gaps.join(", ")}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {preview?.blocked_by_gaps && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={acceptGaps} disabled={!preview.can_accept_gaps} onChange={(e) => setAcceptGaps(e.target.checked)} />
                Create the drafts anyway ({gapCount} with gaps; the gap text stays in the draft)
              </label>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {result && <p role="status" className="text-sm" data-testid="draft-result">{result}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
              <Button type="button" disabled={!canCreate || !!result} onClick={() => void create()}>Create Gmail drafts</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
