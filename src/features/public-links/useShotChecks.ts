// US-058: the state behind the "Check with strategist" buttons on the public call sheet.
//
// What it keeps: the checks the server knows (it also reads the Slack thread for answers each time
// it is asked), plus anything still on this phone: a check that is sending, one that found no signal
// and one that reached the server but not Slack. Those wait in a small queue in localStorage and are
// sent again, with the same check id, when the phone is back online and every few seconds after.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadChecks,
  newCheckId,
  readQueue,
  sendCheck,
  writeQueue,
  type CheckOutcome,
  type PendingCheck,
  type ShotCheck,
} from "./shotCheckApi";

export const POLL_MS = 20_000;

export type LocalState = "sending" | CheckOutcome["kind"];

export interface CheckView {
  id: string;
  shotId: string;
  question: string;
  /** What the phone knows right now. Server answers win once the server has the check. */
  state: "sending" | "waiting_signal" | "not_sent" | "not_configured" | "rejected" | "open" | "answered";
  reply: string | null;
}

export interface ShotChecksApi {
  load: typeof loadChecks;
  send: typeof sendCheck;
}

const realApi: ShotChecksApi = { load: loadChecks, send: sendCheck };

export function useShotChecks(token: string, api: ShotChecksApi = realApi) {
  const [server, setServer] = useState<ShotCheck[]>([]);
  const [queue, setQueue] = useState<PendingCheck[]>(() => readQueue(token));
  const [local, setLocal] = useState<Record<string, LocalState>>({});
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const busy = useRef(new Set<string>());

  const setQ = useCallback((next: PendingCheck[]) => {
    queueRef.current = next;
    setQueue(next);
    writeQueue(token, next);
  }, [token]);

  const refresh = useCallback(async () => {
    const list = await api.load(token);
    if (list) setServer(list);
  }, [api, token]);

  const deliver = useCallback(async (p: PendingCheck): Promise<CheckOutcome | null> => {
    if (busy.current.has(p.checkId)) return null;
    busy.current.add(p.checkId);
    setLocal((s) => ({ ...s, [p.checkId]: "sending" }));
    try {
      const out = await api.send(token, p);
      setLocal((s) => ({ ...s, [p.checkId]: out.kind }));
      // Not delivered yet: keep it on the phone and try again later. Delivered or refused: let it go.
      const keep = out.kind === "offline" || out.kind === "not_sent";
      const rest = queueRef.current.filter((q) => q.checkId !== p.checkId);
      setQ(keep ? [...rest, p] : rest);
      if (!keep) await refresh();
      return out;
    } finally {
      busy.current.delete(p.checkId);
    }
  }, [api, refresh, setQ, token]);

  const ask = useCallback(async (shotId: string, question: string, photo: string | null): Promise<CheckOutcome | null> => {
    const p: PendingCheck = { checkId: newCheckId(), shotId, question: question.trim(), photo };
    setQ([...queueRef.current, p]);
    return await deliver(p);
  }, [deliver, setQ]);

  const flush = useCallback(() => {
    for (const p of queueRef.current) void deliver(p);
  }, [deliver]);

  // First read, then poll while something waits for an answer or for a signal.
  useEffect(() => {
    void refresh();
    flush();
    const onOnline = () => { flush(); void refresh(); };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const waiting = server.some((c) => c.status === "open") || queue.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => { flush(); void refresh(); }, POLL_MS);
    return () => window.clearInterval(t);
  }, [waiting, flush, refresh]);

  const views: CheckView[] = [];
  const seen = new Set<string>();
  for (const p of queue) {
    const l = local[p.checkId];
    seen.add(p.checkId);
    views.push({
      id: p.checkId,
      shotId: p.shotId,
      question: p.question,
      state: l === "sending" || l === undefined ? "sending" : l === "not_sent" ? "not_sent" : "waiting_signal",
      reply: null,
    });
  }
  for (const c of server) {
    if (seen.has(c.id)) continue;
    views.push({
      id: c.id,
      shotId: c.shot_id,
      question: c.question,
      state: c.status === "answered" ? "answered" : c.slack === "not_configured" ? "not_configured" : c.slack === "failed" ? "not_sent" : "open",
      reply: c.reply,
    });
  }
  return { checks: views, ask, refresh };
}
