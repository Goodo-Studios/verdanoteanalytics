// Query-string helpers for the Creatives list (account audit story 5 and story 3).

const MAX_EXCLUDE_WORDS = 20;
const MAX_WORD_CHARS = 60;

/**
 * ?exclude=sale,BFCM -> ["sale","bfcm"]. Words are trimmed, lowercased, de-duplicated and
 * capped. Returns null when nothing usable is left, so the SQL function skips the filter.
 */
export function parseExcludeWords(raw: string | null): string[] | null {
  if (!raw) return null;
  const words = new Set<string>();
  for (const part of raw.split(",")) {
    const w = part.trim().toLowerCase().slice(0, MAX_WORD_CHARS);
    if (w) words.add(w);
    if (words.size >= MAX_EXCLUDE_WORDS) break;
  }
  return words.size > 0 ? [...words] : null;
}

export const LENGTH_RANGES = ["lt30", "30to60", "gte60"] as const;
export type LengthRange = (typeof LENGTH_RANGES)[number];

/** ?length=lt30|30to60|gte60 -> the same value, or null for anything else. */
export function parseLengthRange(raw: string | null): LengthRange | null {
  return (LENGTH_RANGES as readonly string[]).includes(raw ?? "") ? (raw as LengthRange) : null;
}
