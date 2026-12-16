import { describe, expect, it } from "vitest";
import { analyzeVideoLength, lengthBuckets, knownVideoLength } from "@/lib/videoLengthBuckets";

const ad = (video_length_seconds: unknown, extra: Record<string, unknown> = {}) => ({ video_length_seconds, ...extra });

describe("analyzeVideoLength (Creative DNA)", () => {
  it("groups winners by real length, not by average watch time", () => {
    // Watch time is long here (40s) but the real length is 20s: it must land in 15-30s.
    const winners = [
      ad(20, { video_avg_play_time: 40 }),
      ad(22, { video_avg_play_time: 41 }),
      ad(25, { video_avg_play_time: 42 }),
      ad(70, { video_avg_play_time: 5 }),
    ];
    expect(analyzeVideoLength(winners)).toMatchObject({ range: "15-30s", known: 4, pct: 75 });
  });

  it("leaves static ads and unknown lengths out instead of counting them as zero", () => {
    const winners = [ad(null), ad(undefined), ad(0), ad(""), ad(62), ad(65), ad(90)];
    const out = analyzeVideoLength(winners);
    expect(out).toMatchObject({ range: "60s+", known: 3 });
    expect(out?.pct).toBe(100);
    const { buckets } = lengthBuckets(winners);
    expect(buckets.find((b) => b.range === "0-15s")?.count).toBe(0);
  });

  it("needs at least three ads with a known length", () => {
    expect(analyzeVideoLength([ad(20), ad(30), ad(null), ad(null)])).toBeNull();
  });

  it("puts a boundary length in the upper range", () => {
    expect(lengthBuckets([ad(30)]).buckets.find((b) => b.count === 1)?.range).toBe("30-45s");
    expect(lengthBuckets([ad(60)]).buckets.find((b) => b.count === 1)?.range).toBe("60s+");
  });

  it("knownVideoLength accepts numeric strings only when positive", () => {
    expect(knownVideoLength({ video_length_seconds: "83.5" })).toBe(83.5);
    expect(knownVideoLength({ video_length_seconds: "x" })).toBeNull();
    expect(knownVideoLength({})).toBeNull();
  });
});
