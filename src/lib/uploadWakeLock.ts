// Keeps the screen on while public form uploads run (US-032).
//
// A phone that dims and locks mid-upload suspends the tab, and iOS often kills the request. A
// creator sending several videos over a slow connection easily outlasts a 30 second auto-lock.
//
// Counted, because uploads overlap: the lock is asked for by the first holder and released after
// the last. The browser drops a wake lock whenever the page is hidden, so it is asked for again
// when the page is visible and something still holds it.
//
// Best effort throughout: navigator.wakeLock is missing on older Safari and on insecure pages, and
// request() is refused when the page is hidden or a battery saver says no. None of that may affect
// the upload. Ported from goodo-studios-dashboard src/lib/uploadWakeLock.ts.

type Sentinel = { release(): Promise<void>; addEventListener?: (type: string, fn: () => void) => void };
type WakeLockApi = { request(type: "screen"): Promise<Sentinel> };

let holders = 0;
let sentinel: Sentinel | null = null;
// True while a request is in flight, so two uploads starting together ask only once.
let requesting = false;
let listening = false;

function api(): WakeLockApi | null {
  if (typeof navigator === "undefined") return null;
  const candidate = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
  return candidate && typeof candidate.request === "function" ? candidate : null;
}

async function requestLock(): Promise<void> {
  const wakeLock = api();
  if (!wakeLock || sentinel || requesting || holders === 0) return;
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  requesting = true;
  try {
    const next = await wakeLock.request("screen");
    // Everyone released while the request was in flight.
    if (holders === 0) {
      void next.release().catch(() => undefined);
      return;
    }
    sentinel = next;
    next.addEventListener?.("release", () => {
      if (sentinel === next) sentinel = null;
    });
  } catch (error) {
    console.warn("[apply] the screen wake lock was refused", error);
  } finally {
    requesting = false;
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === "visible" && holders > 0) void requestLock();
}

/** Holds the screen wake lock until the returned function is called. Releasing twice is fine. */
export function holdUploadWakeLock(): () => void {
  if (!api()) return () => undefined;
  holders += 1;
  if (!listening && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
    listening = true;
  }
  void requestLock();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    if (holders > 0) return;
    const current = sentinel;
    sentinel = null;
    if (current) void current.release().catch(() => undefined);
  };
}

/** For tests: how many uploads hold the lock now. */
export function wakeLockHolders(): number {
  return holders;
}
