// Small helpers for the public creator form's YouTube field (US-036). The server checks the same
// thing in supabase/functions/_shared/public-apply.ts (isYouTubeUrl).

const YOUTUBE_HOST = /^(?:[a-z0-9-]+\.)*youtube\.com$|^youtu\.be$/i;

/**
 * The YouTube link to send: null when the field is empty, false when it is not a youtube.com or
 * youtu.be address. A link typed without https:// gets it added.
 */
export function normalizeYouTube(raw: string): string | null | false {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (!YOUTUBE_HOST.test(url.hostname)) return false;
  return withScheme;
}
