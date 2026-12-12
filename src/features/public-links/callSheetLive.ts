// Pure helpers for the live call sheet page (US-009 to US-014). No network.

export interface SheetBlock {
  id: string;
  label: string;
  start_time: string;
  end_time: string;
  location: string | null;
  notes: string | null;
  talent: { name: string }[];
  crew: { id: string; name: string }[];
}

/** Script font size range (US-010): at least 16 to 40 px. */
export const FONT_MIN = 16;
export const FONT_MAX = 40;
export const FONT_STEP = 4;
export const FONT_DEFAULT = 20;

/** "8:00 AM" from "08:00" or "08:00:00". */
export function clock(t: string | null | undefined): string {
  const m = t ? /^(\d{2}):(\d{2})/.exec(t) : null;
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? "PM" : "AM"}`;
}

const toMinutes = (t: string | null | undefined): number | null => {
  const m = t ? /^(\d{2}):(\d{2})/.exec(t) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const fromMinutes = (n: number): string => {
  const h = Math.floor(n / 60) % 24;
  const m = n % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

export interface OrderedShot<S> {
  shot: S;
  /** 1-based place in the day's running order. */
  index: number;
  /** Planned start ("HH:MM"), when the day has a start time. */
  start: string | null;
  /** The schedule block that start falls in, if any. */
  blockId: string | null;
}

/**
 * The day's running order (US-009): shots in their saved order, each planned to start when the one
 * before it ends (its time estimate), from the first schedule block's start, else the call time.
 * A shot with no estimate counts as zero minutes.
 */
export function runningOrder<S extends { est_minutes: number | null }>(shots: S[], blocks: SheetBlock[], callTime: string | null): OrderedShot<S>[] {
  const starts = blocks.map((b) => toMinutes(b.start_time)).filter((n): n is number => n !== null).sort((a, b) => a - b);
  let at = starts[0] ?? toMinutes(callTime);
  return shots.map((shot, i) => {
    const start = at === null ? null : fromMinutes(at);
    const block = at === null ? null : blocks.find((b) => {
      const s = toMinutes(b.start_time);
      const e = toMinutes(b.end_time);
      return s !== null && e !== null && at! >= s && at! < e;
    }) ?? null;
    if (at !== null) at += Math.max(0, shot.est_minutes ?? 0);
    return { shot, index: i + 1, start, blockId: block?.id ?? null };
  });
}

/** "10:42" today, else "Dec 1, 10:42", in the viewer's time zone. */
export function updatedLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/** A maps search for a typed address. */
export function mapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address.trim())}`;
}

// Per-link browser memory. The token itself is not stored: a short hash of it keys the entry.
function linkKey(prefix: string, token: string): string {
  let h = 0;
  for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) | 0;
  return `verdanote:${prefix}:${(h >>> 0).toString(36)}`;
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or storage full: the page still works, it just forgets.
  }
}

export function readFontSize(token: string): number {
  const n = Number(read(linkKey("call-sheet-font", token)));
  return Number.isFinite(n) && n >= FONT_MIN && n <= FONT_MAX ? n : FONT_DEFAULT;
}
export function writeFontSize(token: string, size: number) {
  write(linkKey("call-sheet-font", token), String(size));
}

export function readOpenState(token: string): Record<string, boolean> {
  try {
    const v = JSON.parse(read(linkKey("call-sheet-open", token)) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, b]) => typeof b === "boolean")) as Record<string, boolean> : {};
  } catch {
    return {};
  }
}
export function writeOpenState(token: string, state: Record<string, boolean>) {
  write(linkKey("call-sheet-open", token), JSON.stringify(state));
}
