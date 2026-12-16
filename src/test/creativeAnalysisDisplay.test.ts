import { describe, expect, it } from "vitest";
import { analysisStatusInfo, formatVideoLength } from "@/lib/creativeAnalysisDisplay";

describe("analysisStatusInfo", () => {
  it("labels each status", () => {
    expect(analysisStatusInfo("pending")?.label).toBe("Pending");
    expect(analysisStatusInfo("analyzing")?.label).toBe("Analyzing");
    expect(analysisStatusInfo("done")?.label).toBe("Analyzed");
    expect(analysisStatusInfo("analyzed")?.label).toBe("Analyzed");
    expect(analysisStatusInfo("skipped")?.label).toBe("Skipped");
  });

  it("shows the reason for a failed ad", () => {
    const info = analysisStatusInfo("failed", "OpenRouter 500");
    expect(info).toMatchObject({ label: "Failed", tone: "bad" });
    expect(info?.title).toContain("OpenRouter 500");
  });

  it("says plain failed when no reason was stored", () => {
    expect(analysisStatusInfo("failed", null)?.title).toBe("Analysis failed");
  });

  it("shows nothing for an unknown or missing status", () => {
    expect(analysisStatusInfo(null)).toBeNull();
    expect(analysisStatusInfo(undefined)).toBeNull();
    expect(analysisStatusInfo("weird")).toBeNull();
  });
});

describe("formatVideoLength", () => {
  it("formats seconds as m:ss", () => {
    expect(formatVideoLength(83)).toBe("1:23");
    expect(formatVideoLength(7.4)).toBe("0:07");
    expect(formatVideoLength("60")).toBe("1:00");
    expect(formatVideoLength(3725)).toBe("62:05");
  });

  it("leaves unknown lengths empty, never 0:00", () => {
    expect(formatVideoLength(null)).toBe("");
    expect(formatVideoLength(undefined)).toBe("");
    expect(formatVideoLength(0)).toBe("");
    expect(formatVideoLength(-3)).toBe("");
    expect(formatVideoLength("abc")).toBe("");
  });
});
