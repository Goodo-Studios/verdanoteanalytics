// The creator needs form (US-048): the page a strategist opens from the monthly Slack post. No
// login, no staff menu. It shows the client's name and the month, and saves the answers to that
// client and month (answering again replaces them). It reads and writes only through the
// public-link function with the secret in the address.
import { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { EMPTY_NEEDS_FORM, monthName, needsFormProblem, needsMonth, type NeedsForm } from "@/features/dashboard/creatorNeedsModel";
import { FAILURE_COPY, callPublicLink, type LinkFailure } from "./publicLinkApi";
import { PublicShell } from "./PublicShell";

interface Answers {
  client_name: string;
  month: string;
  answered: boolean;
  creators_count: number | null;
  creator_type: string | null;
  must_haves: string | null;
  kids_on_camera: boolean;
  alcohol: boolean;
  other_disclosures: string | null;
}

const NAME_KEY = "goodo-reviewer-name";
const readName = (): string => {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export default function PublicCreatorNeedsPage() {
  const { token = "" } = useParams<{ token: string }>();
  const [params] = useSearchParams();
  const asked = params.get("month");
  const month = asked && MONTH_RE.test(asked) ? asked : needsMonth(new Date());
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [failure, setFailure] = useState<LinkFailure | null>(null);
  const [form, setForm] = useState<NeedsForm>(EMPTY_NEEDS_FORM);
  const [name, setName] = useState(readName);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setFailure(null);
    const r = await callPublicLink<Answers>({ type: "creator-needs", action: "get", token, month });
    if (!r.ok) return setFailure(r.reason);
    setAnswers(r.data);
    if (r.data.answered) {
      setForm({
        creators_count: String(r.data.creators_count ?? ""),
        creator_type: r.data.creator_type ?? "",
        must_haves: r.data.must_haves ?? "",
        kids_on_camera: r.data.kids_on_camera,
        alcohol: r.data.alcohol,
        other_disclosures: r.data.other_disclosures ?? "",
      });
    }
  }, [token, month]);
  useEffect(() => {
    setAnswers(null);
    setSaved(false);
    setProblem(null);
    void load();
  }, [load]);

  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  const set = (patch: Partial<NeedsForm>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const check = needsFormProblem(form);
    if ("error" in check) return setProblem(check.error);
    setProblem(null);
    setBusy(true);
    setSaved(false);
    const r = await callPublicLink<{ ok: true }>({
      type: "creator-needs", action: "set", token, month, creators_count: check.count, creator_type: form.creator_type.trim() || null,
      must_haves: form.must_haves.trim() || null, kids_on_camera: form.kids_on_camera, alcohol: form.alcohol,
      other_disclosures: form.other_disclosures.trim() || null, answered_by: name.trim() || null,
    });
    setBusy(false);
    if (r.ok) return setSaved(true);
    if (r.reason === "not_found" || r.reason === "revoked" || r.reason === "expired") return setFailure(r.reason);
    setProblem(r.reason === "invalid" ? "That did not go through. Check the answers and try again." : `${FAILURE_COPY[r.reason].title}. ${FAILURE_COPY[r.reason].body}`);
  };

  if (failure && !answers) {
    const copy = FAILURE_COPY[failure];
    return (
      <PublicShell title={copy.title}>
        <p role="alert" className="text-muted-foreground">{copy.body}</p>
        {(failure === "error" || failure === "rate_limited") && <Button type="button" className="mt-4" onClick={() => void load()}>Try again</Button>}
      </PublicShell>
    );
  }
  if (!answers) return <PublicShell title="Loading"><p role="status" className="text-muted-foreground">Loading your page</p></PublicShell>;

  return (
    <PublicShell title={`Creator needs · ${answers.client_name || "your client"}`}>
      <p className="text-muted-foreground">What creators does this client need for <strong>{monthName(month)}</strong>? {answers.answered ? "Your earlier answers are filled in. Change them any time." : "It takes a minute."}</p>
      <form className="mt-4 space-y-3" aria-label="Creator needs" onSubmit={(e) => void submit(e)}>
        <label className="block text-sm">
          How many creators
          <input value={form.creators_count} inputMode="numeric" onChange={(e) => set({ creators_count: e.target.value })} className="mt-1 block h-11 w-full rounded-md border bg-background px-3" />
        </label>
        <label className="block text-sm">
          Type of creator
          <input value={form.creator_type} maxLength={300} onChange={(e) => set({ creator_type: e.target.value })} className="mt-1 block h-11 w-full rounded-md border bg-background px-3" placeholder="For example moms with toddlers, fitness, outdoorsy" />
        </label>
        <label className="block text-sm">
          Must-haves
          <textarea value={form.must_haves} maxLength={2000} rows={3} onChange={(e) => set({ must_haves: e.target.value })} className="mt-1 block w-full rounded-md border bg-background px-3 py-2" />
        </label>
        <fieldset className="space-y-1 text-sm">
          <legend className="font-medium">Disclosures</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.kids_on_camera} onChange={(e) => set({ kids_on_camera: e.target.checked })} /> Kids on camera</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.alcohol} onChange={(e) => set({ alcohol: e.target.checked })} /> Alcohol</label>
          <label className="block">
            Anything else to disclose
            <input value={form.other_disclosures} maxLength={1000} onChange={(e) => set({ other_disclosures: e.target.value })} className="mt-1 block h-11 w-full rounded-md border bg-background px-3" />
          </label>
        </fieldset>
        <label className="block text-sm">
          Your first name (optional)
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="mt-1 block h-11 w-full rounded-md border bg-background px-3" autoComplete="given-name" />
        </label>
        <div aria-live="polite" className="min-h-5 text-sm">
          {saved && <span data-testid="saved" className="text-muted-foreground">Saved. Thank you!</span>}
          {problem && <span role="alert" className="text-destructive">{problem}</span>}
        </div>
        <Button type="submit" size="lg" className="h-12 w-full" disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
      </form>
    </PublicShell>
  );
}
