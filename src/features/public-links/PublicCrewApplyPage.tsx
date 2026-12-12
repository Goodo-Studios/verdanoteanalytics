// The crew application form at /crewapply, opened by anyone. No login, no staff menu. One optional
// file: a resume (PDF or Word, up to 10 MB), sent as a resumable upload to a signed address in this
// application's own folder (US-027).
// It asks public-apply for a draft on load and submits with that draft id, the same way the
// creator and actor forms do. A hidden field catches simple bots. The form only sends: it never
// reads anything back, and it says the same thing whether or not that email applied before.
// Staff read the answers under Production > Crew applications. Nothing is emailed.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  CREW_POSITIONS,
  EMPTY_CREW_APPLY_FORM,
  crewApplyPayload,
  crewApplyProblem,
  crewFieldProblem,
  type CrewApplyForm,
} from "@/features/dashboard/crewApplicationsModel";
import { FAILURE_COPY } from "./publicLinkApi";
import { HONEYPOT_FIELD, LIMITS, callApply, checkFile } from "./applyApi";
import { PublicShell } from "./PublicShell";
import { UploadList, useUploadQueue } from "./UploadQueue";

const INPUT = "mt-1 block h-11 w-full rounded-md border bg-background px-3";
const AREA = "mt-1 block w-full rounded-md border bg-background p-3";

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="mt-4 block text-sm font-medium">
      {label}
      {children}
      {hint && <span className="mt-1 block text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

export default function PublicCrewApplyPage() {
  const [draft, setDraft] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [f, setF] = useState<CrewApplyForm>(EMPTY_CREW_APPLY_FORM);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [resumeProblem, setResumeProblem] = useState<string | null>(null);
  const trap = useRef<HTMLInputElement>(null);
  const uploads = useUploadQueue("crew", draft);
  const resume = uploads.done("resume")[0] ?? null;

  const pickResume = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setResumeProblem(null);
    const problem = checkFile(file, "resume");
    if (problem) return setResumeProblem(problem);
    uploads.items.forEach((i) => uploads.remove(i.id));
    const refused = await uploads.add("resume", file);
    if (refused) setResumeProblem(refused);
  };

  const begin = async () => {
    setStartError(null);
    const r = await callApply<{ draft_id: string }>({ kind: "crew", action: "begin" });
    if (r.ok) setDraft(r.data.draft_id);
    else setStartError(FAILURE_COPY[r.reason === "too_many_files" || r.reason === "bad_type" ? "error" : r.reason].body);
  };
  useEffect(() => {
    void begin();
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  const set = (k: "name" | "email" | "phone" | "city" | "other" | "rates" | "gear" | "experience" | "experienceLink" | "notes") =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const toggle = (position: string, on: boolean) =>
    setF((p) => ({ ...p, positions: on ? [...p.positions, position] : p.positions.filter((x) => x !== position) }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setMessage(null);
    const problem = crewApplyProblem(f);
    if (problem) return setMessage(problem);
    if (uploads.sending) return setMessage("Please wait for your resume to finish uploading.");
    if (uploads.failed) return setMessage("Your resume did not finish uploading. Press Retry on it, or remove it.");
    const payload = { ...crewApplyPayload(f), resume_path: resume?.path ?? null, resume_name: resume ? resume.name.slice(0, 200) : null };
    setBusy(true);
    const r = await callApply<{ ok: true }>({ kind: "crew", action: "submit", draft_id: draft, payload, [HONEYPOT_FIELD]: trap.current?.value ?? "" });
    setBusy(false);
    if (r.ok) return setDone(true);
    if (r.reason === "invalid") return setMessage(crewFieldProblem(r.field));
    if (r.reason === "expired") return setMessage("This page has been open a long time. Please reload it and start again.");
    const copy = FAILURE_COPY[r.reason === "too_many_files" || r.reason === "bad_type" ? "error" : r.reason];
    setMessage(`${copy.title}. ${copy.body}`);
  };

  if (done) {
    return (
      <PublicShell title="Thank you">
        <p role="status" className="text-muted-foreground">We got your application. When a shoot needs your skills, someone from our production team will be in touch.</p>
      </PublicShell>
    );
  }
  if (startError) {
    return (
      <PublicShell title="We could not open the form">
        <p role="alert" className="text-muted-foreground">{startError}</p>
        <Button type="button" className="mt-4" onClick={() => void begin()}>Try again</Button>
      </PublicShell>
    );
  }
  return (
    <PublicShell title="Join the Goodo Studios crew list">
      <form onSubmit={(e) => void submit(e)} noValidate aria-label="Crew application">
        <p className="text-muted-foreground">Freelance crew: tell us what you do and what you charge. It takes about two minutes.</p>
        {/* Hidden from people. A bot that fills every field fills this one and is dropped. */}
        <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
          <label>Leave this empty<input ref={trap} name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" /></label>
        </div>
        <Field label="Your name"><input className={INPUT} value={f.name} onChange={set("name")} maxLength={200} autoComplete="name" /></Field>
        <Field label="Email"><input className={INPUT} type="email" value={f.email} onChange={set("email")} maxLength={254} autoComplete="email" /></Field>
        <Field label="Phone"><input className={INPUT} type="tel" value={f.phone} onChange={set("phone")} maxLength={40} autoComplete="tel" /></Field>
        <Field label="City" hint="Where you are based, for example Austin, TX."><input className={INPUT} value={f.city} onChange={set("city")} maxLength={200} autoComplete="address-level2" /></Field>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Positions</legend>
          <span className="block text-xs text-muted-foreground">Choose every one you work as.</span>
          <div className="mt-1 grid gap-1 sm:grid-cols-2">
            {CREW_POSITIONS.map((p) => (
              <label key={p} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.positions.includes(p)} onChange={(e) => toggle(p, e.target.checked)} /> {p}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Other positions (optional)" hint="Separate with commas."><input className={INPUT} value={f.other} onChange={set("other")} maxLength={300} /></Field>
        <Field label="Rates" hint="Day rate, half day, kit fees, overtime. Whatever applies to you."><textarea className={AREA} rows={3} value={f.rates} onChange={set("rates")} maxLength={1000} /></Field>
        <Field label="Any gear you own (optional)">
          <textarea className={AREA} rows={3} value={f.gear} onChange={set("gear")} maxLength={2000} placeholder="Camera bodies, lenses, lights, audio, grip" />
        </Field>
        <Field label="Previous experience / résumé (optional)" hint="Recent jobs, clients or productions you have worked on.">
          <textarea className={AREA} rows={4} value={f.experience} onChange={set("experience")} maxLength={4000} />
        </Field>
        <Field label="Portfolio, résumé, IMDb or reel link (optional)">
          <input className={INPUT} type="url" inputMode="url" value={f.experienceLink} onChange={set("experienceLink")} maxLength={500} placeholder="https://" autoComplete="url" />
        </Field>
        <Field label={resume ? `Resume: ${resume.name}` : "Resume (optional)"} hint="PDF or Word, up to 10 MB.">
          <input type="file" accept={[...LIMITS.resumeTypes, ".pdf", ".doc", ".docx"].join(",")} className="mt-1 block text-sm" disabled={!draft || uploads.sending} onChange={(e) => void pickResume(e.currentTarget)} />
        </Field>
        {resumeProblem && <p role="alert" className="mt-1 text-sm text-destructive">{resumeProblem}</p>}
        <UploadList items={uploads.items} label="Resume upload" onRetry={(id) => void uploads.retry(id)} onRemove={uploads.remove} />
        <Field label="Anything else? (optional)" hint="Union status, availability, anything we should know."><textarea className={AREA} rows={3} value={f.notes} onChange={set("notes")} maxLength={2000} /></Field>
        <div aria-live="polite" className="mt-4 min-h-5 text-sm">{message && <span role="alert" className="text-destructive">{message}</span>}</div>
        <Button type="submit" size="lg" className="mt-2 h-12 w-full" disabled={busy || !draft}>{busy ? "Sending" : "Send my application"}</Button>
      </form>
    </PublicShell>
  );
}
