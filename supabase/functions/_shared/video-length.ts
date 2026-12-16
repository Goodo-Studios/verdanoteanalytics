// Real video length in seconds (account audit story 3).
//
// creatives.video_length_seconds holds the length of a video ad, or NULL when it is not a
// video or the length is not known. It is never 0, so length views can leave unknown
// lengths out instead of counting them as zero.

/** Seconds rounded to one decimal, or null for anything that is not a positive number. */
export function normalizeLengthSeconds(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 10) / 10;
}

/** Length of the first of an ad's Meta video ids that has a known length. */
export function pickVideoLength(
  videoIds: readonly string[] | null | undefined,
  lengthByVideoId: ReadonlyMap<string, number>,
): number | null {
  for (const id of videoIds ?? []) {
    const len = normalizeLengthSeconds(lengthByVideoId.get(id));
    if (len !== null) return len;
  }
  return null;
}

/** Audio duration (seconds) from a Deepgram prerecorded response: metadata.duration. */
export function durationFromDeepgram(response: unknown): number | null {
  const d = (response as { metadata?: { duration?: unknown } } | null)?.metadata?.duration;
  return normalizeLengthSeconds(d);
}

/**
 * Meta batch lookup: GET /?ids=a,b&fields=length returns { "<id>": { length, id } } with an
 * { error } object in place of an id Meta would not answer for. Only ids with a usable
 * length make it into the map.
 */
export function lengthsFromMetaBatch(json: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!json || typeof json !== "object") return out;
  for (const [id, v] of Object.entries(json as Record<string, unknown>)) {
    if (!v || typeof v !== "object" || "error" in (v as object)) continue;
    const len = normalizeLengthSeconds((v as { length?: unknown }).length);
    if (len !== null) out.set(id, len);
  }
  return out;
}
