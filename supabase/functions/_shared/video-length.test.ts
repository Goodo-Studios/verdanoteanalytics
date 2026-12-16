// Deno edge tests are manual (not in CI vitest). Run with:
//   deno test -A supabase/functions/_shared/video-length.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  durationFromDeepgram,
  lengthsFromMetaBatch,
  normalizeLengthSeconds,
  pickVideoLength,
} from "./video-length.ts";

Deno.test("normalizeLengthSeconds keeps positive numbers to one decimal", () => {
  assertEquals(normalizeLengthSeconds(83), 83);
  assertEquals(normalizeLengthSeconds("29.96"), 30);
  assertEquals(normalizeLengthSeconds(7.44), 7.4);
});

Deno.test("normalizeLengthSeconds never returns 0 or junk", () => {
  for (const bad of [0, -1, "", null, undefined, "abc", NaN, Infinity]) {
    assertEquals(normalizeLengthSeconds(bad), null);
  }
});

Deno.test("pickVideoLength takes the first video id with a known length", () => {
  const m = new Map([["b", 45], ["c", 12]]);
  assertEquals(pickVideoLength(["a", "b", "c"], m), 45);
  assertEquals(pickVideoLength(["a"], m), null);
  assertEquals(pickVideoLength(null, m), null);
  assertEquals(pickVideoLength([], m), null);
});

Deno.test("durationFromDeepgram reads metadata.duration", () => {
  assertEquals(durationFromDeepgram({ metadata: { duration: 83.2 } }), 83.2);
  assertEquals(durationFromDeepgram({ metadata: {} }), null);
  assertEquals(durationFromDeepgram(null), null);
});

Deno.test("lengthsFromMetaBatch skips ids Meta answered with an error", () => {
  const got = lengthsFromMetaBatch({
    "1": { id: "1", length: 83.4 },
    "2": { error: { message: "(#10) permission" } },
    "3": { id: "3" },
    "4": { id: "4", length: 0 },
  });
  assertEquals([...got.entries()], [["1", 83.4]]);
});
