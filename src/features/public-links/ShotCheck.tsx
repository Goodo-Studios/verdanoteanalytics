// US-058: "Check with strategist" under one shot of the public call sheet. A short question and an
// optional photo go to the strategist in Slack; the answer shows here and lands in the call sheet
// notes. Plain wording for every state, including the ones a weak signal causes.
import { useState } from "react";
import { MAX_QUESTION, downscalePhoto, type CheckOutcome } from "./shotCheckApi";
import type { CheckView } from "./useShotChecks";

const STATE_COPY: Record<Exclude<CheckView["state"], "answered">, string> = {
  sending: "Sending...",
  waiting_signal: "No signal. Saved on this phone, it will send when you are back online.",
  not_sent: "Saved, but it has not reached Slack yet. It will keep trying.",
  not_configured: "Saved on the call sheet, but Slack is not set up yet, so nobody has been asked. Ask the strategist directly.",
  rejected: "That could not be sent.",
  open: "Sent to the strategist. Waiting for an answer.",
};

export function ShotCheck({
  shotId,
  checks,
  ask,
  prepare = downscalePhoto,
}: {
  shotId: string;
  checks: CheckView[];
  ask: (shotId: string, question: string, photo: string | null) => Promise<CheckOutcome | null>;
  /** Shrinks a photo. Replaceable so tests need no camera. */
  prepare?: (file: Blob) => Promise<string>;
}) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = checks.filter((c) => c.shotId === shotId);

  const send = async () => {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setProblem(null);
    let photo: string | null = null;
    if (file) {
      try {
        photo = await prepare(file);
      } catch {
        setProblem("The photo could not be read, so it was left out. Your question is still going.");
      }
    }
    const out = await ask(shotId, text, photo);
    setBusy(false);
    if (out && out.kind === "rejected") {
      setProblem(out.reason === "revoked" ? "This call sheet link was turned off." : "That could not be sent. Check the question and try again.");
      return;
    }
    setQuestion("");
    setFile(null);
    setOpen(false);
  };

  return (
    <div className="mt-1" data-testid={`shot-check-${shotId}`}>
      {mine.map((c) => (
        <div key={c.id} className="mt-1 rounded-md border bg-muted/40 p-2 text-xs" data-testid="shot-check-item">
          <p className="font-medium">{c.question}</p>
          {c.state === "answered" ? (
            <p className="mt-0.5 whitespace-pre-wrap break-words"><span className="font-medium">Strategist:</span> {c.reply}</p>
          ) : (
            <p className="mt-0.5 text-muted-foreground" role="status">{STATE_COPY[c.state]}</p>
          )}
        </div>
      ))}
      {open ? (
        <form
          className="mt-1 space-y-2 rounded-md border p-2"
          onSubmit={(e) => { e.preventDefault(); void send(); }}
        >
          <label className="block text-xs font-medium" htmlFor={`sc-q-${shotId}`}>Question for the strategist</label>
          <textarea
            id={`sc-q-${shotId}`}
            className="w-full rounded-md border bg-background p-2 text-sm"
            rows={3}
            maxLength={MAX_QUESTION}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <label className="block text-xs font-medium" htmlFor={`sc-p-${shotId}`}>Photo (optional)</label>
          <input
            id={`sc-p-${shotId}`}
            type="file"
            accept="image/*"
            capture="environment"
            className="block w-full text-xs"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy || question.trim().length === 0} className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {busy ? "Sending..." : "Send"}
            </button>
            <button type="button" className="rounded-md border px-3 py-1.5 text-sm" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <button type="button" className="mt-1 text-xs font-medium text-primary underline underline-offset-2" onClick={() => setOpen(true)}>
          Check with strategist
        </button>
      )}
    </div>
  );
}
