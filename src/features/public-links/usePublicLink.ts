// Loads one read-only public link (location board, call sheet) and keeps the plain failure reason.
// A response for an earlier link (the address changed while it was loading) is ignored, and the
// previous link's data and failure are cleared when the link changes.
//
// With `pollMs`, the link is read again on that interval (US-011: the live call sheet shows staff
// edits within 30 seconds without a reload). A poll sends refresh: true so it does not count as an
// open, and a failed poll keeps the data already on screen.
import { useCallback, useEffect, useState } from "react";
import { useLatestRequest } from "@/hooks/useLatestRequest";
import { callPublicLink, type LinkFailure, type LinkType } from "./publicLinkApi";

export function usePublicLink<T>(type: LinkType, token: string, opts: { pollMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<LinkFailure | null>(null);
  const latest = useLatestRequest();
  const load = useCallback(async () => {
    const isCurrent = latest.begin();
    setFailure(null);
    const r = await callPublicLink<T>({ type, action: "get", token });
    if (!isCurrent()) return;
    if (r.ok) setData(r.data);
    else setFailure(r.reason);
  }, [type, token, latest]);
  const refresh = useCallback(async () => {
    const isCurrent = latest.begin();
    const r = await callPublicLink<T>({ type, action: "get", token, refresh: true });
    if (!isCurrent()) return;
    if (r.ok) {
      setData(r.data);
      setFailure(null);
    } else if (r.reason === "revoked" || r.reason === "not_found") {
      // The link was turned off while open: stop showing the sheet.
      setData(null);
      setFailure(r.reason);
    }
  }, [type, token, latest]);
  useEffect(() => {
    setData(null);
    setFailure(null);
    void load();
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, [load]);
  const pollMs = opts.pollMs;
  useEffect(() => {
    if (!pollMs) return;
    const t = window.setInterval(() => void refresh(), pollMs);
    return () => window.clearInterval(t);
  }, [pollMs, refresh]);
  return { data, failure, reload: load, refresh, setData };
}
