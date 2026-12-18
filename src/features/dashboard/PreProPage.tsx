// Production > Pre-pro (US-056): the standard intake form the strategist fills before the pre-pro
// meeting, so the meeting covers nuance and not first-time questions. One form per shoot, built
// from intakeFormConfig.ts (Chloe's and Ricky's sections). Required answers still missing show red
// on the shoot. The page opens on the next shoot's filled form, which is the meeting view: sections
// by asker with the gaps flagged. "Prefill call sheet" copies the answers into the shoot's call
// sheet (notes, address, props, shots) and only fills what is empty.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState, PageHeader, PageShell, SelectField, TextField, TextareaField } from "@/components/page-kit";
import { isoDay } from "@/lib/homeData";
import { formatDay } from "./model";
import { INTAKE_FORM, type IntakeField } from "./intakeFormConfig";
import { applyPrefill, loadIntakeShoots, previewPrefill, saveIntake, type IntakeShoot, type PrefillPreview } from "./intakeApi";
import { intakeStatus, isFilled, linkLines, missingSummary, planIsEmpty, planSummary, sectionStatus, type IntakeAnswers } from "./intakeModel";

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

function FieldInput({ f, value, onChange }: { f: IntakeField; value: string; onChange: (v: string) => void }) {
  const missing = f.required && value.trim() === "";
  const common = { label: `${f.label}${f.required ? " *" : ""}`, hint: f.help, error: missing ? "Required" : null };
  if (f.type === "longtext" || f.type === "links") {
    return <TextareaField {...common} rows={3} value={value} onChange={(e) => onChange(e.target.value)} data-testid={`intake-${f.key}`} />;
  }
  if (f.type === "select") {
    return <SelectField {...common} value={value} placeholder="Choose one" onChange={(e) => onChange(e.target.value)} options={(f.options ?? []).map((o) => ({ value: o, label: o }))} />;
  }
  return <TextField {...common} type={f.type === "number" ? "number" : "text"} min={f.type === "number" ? 0 : undefined} value={value} onChange={(e) => onChange(e.target.value)} data-testid={`intake-${f.key}`} />;
}

/** Shown while a question list is a draft its owner has not confirmed yet. */
function DraftTag({ asker }: { asker: string }) {
  return <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs font-medium text-amber-900" title={`${asker} has not confirmed this list yet`}>Draft: {asker} to confirm</span>;
}

function MeetingView({ answers }: { answers: IntakeAnswers }) {
  return (
    <div className="grid gap-4 md:grid-cols-2" data-testid="meeting-view">
      {INTAKE_FORM.map((section) => {
        const s = sectionStatus(answers, section.id);
        return (
          <section key={section.id} aria-label={section.title} className="rounded-lg border p-3">
            <h3 className="font-semibold">{section.title}{section.draft && <DraftTag asker={section.asker} />}{s.missing > 0 && <span className="ml-2 rounded bg-red-100 px-1.5 text-xs font-medium text-red-800">{s.missing} missing</span>}</h3>
            <dl className="mt-2 space-y-2 text-sm">
              {section.fields.map((f) => (
                <div key={f.key}>
                  <dt className="text-xs text-muted-foreground">{f.label}</dt>
                  <dd className={isFilled(answers, f.key) ? "whitespace-pre-wrap" : f.required ? "font-medium text-red-700" : "text-muted-foreground"}>
                    {isFilled(answers, f.key) ? answers[f.key] : f.required ? "Missing" : "Not answered"}
                    {f.type === "links" && linkLines(answers[f.key]).length > 0 && (
                      <span className="block">{linkLines(answers[f.key]).map((l) => <a key={l} className="mr-2 underline" href={l} target="_blank" rel="noopener noreferrer">Open</a>)}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </div>
  );
}

export default function PreProPage() {
  const [params, setParams] = useSearchParams();
  const [today] = useState(() => isoDay(new Date()));
  const [shoots, setShoots] = useState<IntakeShoot[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [edits, setEdits] = useState<{ shootId: string; answers: IntakeAnswers } | null>(null);
  const [mode, setMode] = useState<"meeting" | "edit">("meeting");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PrefillPreview | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setShoots(await loadIntakeShoots(today));
    } catch (e) {
      setLoadError(messageOf(e, "Could not load shoots."));
    }
  }, [today]);
  useEffect(() => void load(), [load]);

  const selected = useMemo(() => {
    if (!shoots?.length) return null;
    return shoots.find((s) => s.id === params.get("shoot")) ?? shoots[0];
  }, [shoots, params]);

  // The form opens on the saved answers of whichever shoot is selected; edits live beside them
  // until saved, and belong to one shoot.
  const draft: IntakeAnswers = edits && selected && edits.shootId === selected.id ? edits.answers : selected?.answers ?? {};
  const setDraft = (fn: (d: IntakeAnswers) => IntakeAnswers) => selected && setEdits({ shootId: selected.id, answers: fn(draft) });
  useEffect(() => {
    setPreview(null);
    setNotice(null);
    setError(null);
  }, [selected?.id]);

  const status = intakeStatus(draft);
  const dirty = !!selected && JSON.stringify(draft) !== JSON.stringify(selected.answers);

  const save = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await saveIntake(selected.id, draft);
      setShoots((all) => all?.map((s) => (s.id === selected.id ? { ...s, answers: draft } : s)) ?? all);
      setNotice("Answers saved.");
    } catch (e) {
      setError(messageOf(e, "The form was not saved."));
    } finally {
      setBusy(false);
    }
  };

  const showPreview = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      setPreview(await previewPrefill(selected.id, draft));
    } catch (e) {
      setError(messageOf(e, "Could not check the call sheet."));
    } finally {
      setBusy(false);
    }
  };

  const prefill = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      if (dirty) await saveIntake(selected.id, draft);
      const changed = await applyPrefill(selected.id, draft);
      setNotice(changed ? "Call sheet filled from the form." : "Nothing new to fill: the call sheet already has these.");
      setPreview(null);
      await load();
    } catch (e) {
      setError(messageOf(e, "The call sheet was not filled."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageShell wide data-testid="prepro-page">
      <PageHeader title="Pre-pro" description="The questions Chloe and Ricky ask, answered by the strategist before the pre-pro meeting. Required answers still missing show red." />
      {loadError ? <ErrorState message={loadError} onRetry={() => void load()} /> : !shoots ? <LoadingState label="Loading shoots" /> : !selected ? (
        <EmptyState title="No upcoming shoots." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
          <nav aria-label="Shoots" className="space-y-1">
            {shoots.map((s) => {
              const st = intakeStatus(s.answers);
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-current={s.id === selected.id ? "true" : undefined}
                  data-testid={`prepro-shoot-${s.id}`}
                  onClick={() => setParams({ shoot: s.id }, { replace: true })}
                  className={`w-full rounded-md border p-2 text-left text-sm ${s.id === selected.id ? "bg-muted" : "bg-card"}`}
                >
                  <span className="block font-medium">{s.client_name}</span>
                  <span className="block text-xs text-muted-foreground">{formatDay(s.shoot_date)}</span>
                  <span className={`mt-1 inline-block rounded px-1.5 text-xs font-medium ${st.complete ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{missingSummary(st)}</span>
                </button>
              );
            })}
          </nav>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{selected.client_name}, {formatDay(selected.shoot_date)}</h2>
              <span className={`rounded px-1.5 text-xs font-medium ${status.complete ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`} data-testid="prepro-status">{missingSummary(status)}</span>
              <div role="group" aria-label="View" className="ml-auto flex gap-1">
                {(["meeting", "edit"] as const).map((m) => (
                  <Button key={m} type="button" size="sm" variant={mode === m ? "secondary" : "outline"} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "meeting" ? "Meeting view" : "Edit form"}</Button>
                ))}
              </div>
            </div>
            {!status.complete && status.missing.length > 0 && !status.empty && (
              <p role="status" className="text-sm text-red-700" data-testid="prepro-missing">Still missing: {status.missing.map((f) => f.label).join(", ")}.</p>
            )}
            {notice && <p role="status" className="text-sm">{notice}</p>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

            {mode === "meeting" ? <MeetingView answers={draft} /> : (
              <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                {INTAKE_FORM.map((section) => (
                  <fieldset key={section.id} className="space-y-3 rounded-lg border p-3">
                    <legend className="px-1 font-semibold">{section.title}{section.draft && <DraftTag asker={section.asker} />}</legend>
                    <div className="grid gap-3 md:grid-cols-2">
                      {section.fields.map((f) => (
                        <div key={f.key} className={f.type === "longtext" || f.type === "links" ? "md:col-span-2" : ""}>
                          <FieldInput f={f} value={draft[f.key] ?? ""} onChange={(v) => setDraft((d) => ({ ...d, [f.key]: v }))} />
                        </div>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <Button type="submit" disabled={busy || !dirty}>Save answers</Button>
              </form>
            )}

            <section aria-label="Prefill" className="rounded-lg border p-3 text-sm">
              <h3 className="font-semibold">Call sheet</h3>
              <p className="text-muted-foreground">Copies the hours, wardrobe, special requests and schedule notes into the call sheet notes, the location address, the props and the shot list. It only fills what is empty.</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void showPreview()}>See what it would fill</Button>
                <Button type="button" size="sm" disabled={busy || (!!preview && (!preview.sheetId || (!!preview.plan && planIsEmpty(preview.plan))))} onClick={() => void prefill()}>Prefill call sheet</Button>
                {preview && <span role="status" data-testid="prefill-preview">{!preview.sheetId ? "This shoot has no call sheet yet." : preview.plan ? planSummary(preview.plan) : ""}</span>}
              </div>
            </section>
          </div>
        </div>
      )}
    </PageShell>
  );
}
