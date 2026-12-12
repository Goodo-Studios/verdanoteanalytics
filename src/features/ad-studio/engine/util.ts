/** Small shared helpers for the ad-studio engine (ported from app.js utilities). */

/** Unique layer id: `<prefix>-<uuid>`. Falls back to time + counter where randomUUID is missing. */
let idCounter = 0;
export function uid(prefix = "layer"): string {
  const c: Crypto | undefined = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return `${prefix}-${c.randomUUID()}`;
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function escapeXml(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** `#RRGGBB` (uppercased) or the fallback. Accepts a bare 6-digit hex too. */
export function normalizeHex(val: unknown, fallback = "#0F172A"): string {
  const clean = String(val ?? "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  return fallback;
}
