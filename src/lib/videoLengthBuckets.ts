/**
 * Creative DNA: which video length range most winners fall in, by REAL video length
 * (creatives.video_length_seconds), not average watch time (feature review item C09).
 * Static ads and ads whose length is not known are left out, never counted as 0 seconds.
 */

export interface LengthBucket {
  range: string;
  min: number;
  max: number;
  count: number;
}

const BUCKET_DEFS: ReadonlyArray<Omit<LengthBucket, "count">> = [
  { range: "0-15s", min: 0, max: 15 },
  { range: "15-30s", min: 15, max: 30 },
  { range: "30-45s", min: 30, max: 45 },
  { range: "45-60s", min: 45, max: 60 },
  { range: "60s+", min: 60, max: Infinity },
];

/** Real length in seconds, or null when unknown (missing, zero, negative or not a number). */
export function knownVideoLength(c: { video_length_seconds?: unknown }): number | null {
  const raw = c.video_length_seconds;
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Winners per length range, in range order, over ads with a known length only. */
export function lengthBuckets(ads: Array<{ video_length_seconds?: unknown }>): { buckets: LengthBucket[]; known: number } {
  const buckets = BUCKET_DEFS.map((b) => ({ ...b, count: 0 }));
  let known = 0;
  for (const c of ads) {
    const len = knownVideoLength(c);
    if (len === null) continue;
    known++;
    const bucket = buckets.find((b) => len >= b.min && len < b.max);
    if (bucket) bucket.count++;
  }
  return { buckets, known };
}

/** The range holding the most winners, or null with fewer than 3 ads of known length. */
export function analyzeVideoLength(
  winners: Array<{ video_length_seconds?: unknown }>,
): { range: string; pct: number; known: number } | null {
  const { buckets, known } = lengthBuckets(winners);
  if (known < 3) return null;
  const best = [...buckets].sort((a, b) => b.count - a.count)[0];
  return best.count > 0 ? { range: best.range, pct: (best.count / known) * 100, known } : null;
}
