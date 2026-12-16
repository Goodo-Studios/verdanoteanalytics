// Account audit analysis, stories 3 and 4: pain point, promise and video length in the analysis.
//   deno test -A supabase/functions/_shared/audit-analysis.test.ts
// Deno edge tests are manual (not in CI vitest).

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { painPromiseColumns, shortPhrase } from "./analyze-creative-logic.ts";
import { analyzeVideo, type VideoStepDeps } from "./analyze-video-steps.ts";
import { FRAMEWORK_PROMPT, IMAGE_ANALYSIS_PROMPT, PAIN_PROMISE_BACKFILL_PROMPT } from "./creative-analysis-prompts.ts";

Deno.test("pain point and promise are kept as short free text", () => {
  assertEquals(painPromiseColumns({ pain_point: "  sore knees  ", promise: "walk pain-free again" }), {
    pain_point: "sore knees",
    promise: "walk pain-free again",
  });
});

Deno.test("an ad with no clear pain point or promise stores empty, not a guess", () => {
  for (const v of [null, undefined, "", "   ", "null", "None", "N/A", "unclear", "No clear promise."]) {
    assertEquals(shortPhrase(v), null);
  }
  assertEquals(painPromiseColumns({}), { pain_point: null, promise: null });
  assertEquals(painPromiseColumns({ pain_point: 42, promise: { a: 1 } }), { pain_point: null, promise: null });
});

Deno.test("a phrase longer than 20 words is cut to 20", () => {
  const long = Array.from({ length: 35 }, (_, i) => `w${i}`).join(" ");
  assertEquals(shortPhrase(long)?.split(" ").length, 20);
  assertEquals(shortPhrase("a\n b\t c"), "a b c");
});

Deno.test("all three analysis prompts ask for the two fields, free text, no fixed list", () => {
  for (const p of [FRAMEWORK_PROMPT, IMAGE_ANALYSIS_PROMPT, PAIN_PROMISE_BACKFILL_PROMPT]) {
    assertEquals(p.includes('"pain_point"'), true);
    assertEquals(p.includes('"promise"'), true);
    assertEquals(p.includes("at most 20 words"), true);
  }
});

function deps(over: Partial<VideoStepDeps> = {}): VideoStepDeps {
  return {
    transcribe: () => Promise.resolve({ text: "raw words", costUsd: 0.01, durationSeconds: 83.2 }),
    chat: (_m, system) =>
      Promise.resolve({
        text: system === "FRAMEWORK" ? '{"pain_point":"sore knees","promise":"walk pain-free again"}' : "{}",
        costUsd: 0,
      }),
    fetchImageAsDataUrl: () => Promise.resolve(null),
    frameAnalysis: () => Promise.resolve({ notes: "", costUsd: 0, hadFrames: false }),
    onSpend: () => Promise.resolve(),
    saveTranscript: () => Promise.resolve(),
    ...over,
  };
}

const MODELS = { text: "t", vision: "v" };
const PROMPTS = { clean: "CLEAN", framework: "FRAMEWORK", brand: "BRAND", script: "SCRIPT", visual: "VISUAL" };
const creative = { transcript: null, transcript_status: "none", video_url: "https://cdn/v.mp4" };

Deno.test("video analysis writes pain point and promise and keeps the hook fields", async () => {
  const out = await analyzeVideo(creative, null, MODELS, PROMPTS, deps());
  assertEquals(out.update.pain_point, "sore knees");
  assertEquals(out.update.promise, "walk pain-free again");
  assertEquals(out.update.analysis_status, "done");
});

Deno.test("transcription duration is saved as the video length right after transcribing", async () => {
  const saved: number[] = [];
  await analyzeVideo(creative, null, MODELS, PROMPTS, deps({ saveVideoLength: (s) => (saved.push(s), Promise.resolve()) }));
  assertEquals(saved, [83.2]);
});

Deno.test("no length is saved when the provider gave none or the transcript was reused", async () => {
  const saved: number[] = [];
  const save = (s: number) => (saved.push(s), Promise.resolve());
  await analyzeVideo(creative, null, MODELS, PROMPTS, deps({
    transcribe: () => Promise.resolve({ text: "raw", costUsd: 0.01, durationSeconds: null }),
    saveVideoLength: save,
  }));
  await analyzeVideo({ ...creative, transcript: "already have it" }, null, MODELS, PROMPTS, deps({ saveVideoLength: save }));
  assertEquals(saved, []);
});
