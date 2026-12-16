// Deno edge tests are manual (not in CI vitest). Run with:
//   deno test -A supabase/functions/_shared/creative-list-params.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseExcludeWords, parseLengthRange } from "./creative-list-params.ts";

Deno.test("exclude words are trimmed, lowercased and de-duplicated", () => {
  assertEquals(parseExcludeWords(" Sale, BFCM ,sale,,"), ["sale", "bfcm"]);
});

Deno.test("empty or missing exclude gives null", () => {
  assertEquals(parseExcludeWords(null), null);
  assertEquals(parseExcludeWords(""), null);
  assertEquals(parseExcludeWords(" , ,"), null);
});

Deno.test("exclude is capped at 20 words of 60 characters", () => {
  const many = Array.from({ length: 30 }, (_, i) => `w${i}`).join(",");
  assertEquals(parseExcludeWords(many)?.length, 20);
  assertEquals(parseExcludeWords("x".repeat(100))?.[0].length, 60);
});

Deno.test("length range accepts only the three known values", () => {
  assertEquals(parseLengthRange("lt30"), "lt30");
  assertEquals(parseLengthRange("30to60"), "30to60");
  assertEquals(parseLengthRange("gte60"), "gte60");
  assertEquals(parseLengthRange("bogus"), null);
  assertEquals(parseLengthRange(null), null);
});
