/**
 * Landing Pages sort (audit 2026-12). CPA sorts ascending, and the RPC returns cpa 0 for a page
 * with no purchases, so pages that never converted showed first as if they were the cheapest.
 * They now go to the bottom of a CPA sort. All numbers are made up.
 */
import { describe, expect, it } from "vitest";
import { sortLandingPages } from "@/lib/landingPageSort";

const page = (key: string, spend: number, purchases: number, cpa: number, roas = 0, cvr = 0) => ({ key, spend, purchases, cpa, roas, cvr });
const ROWS = [
  page("no-sales-big", 900, 0, 0),
  page("pricey", 400, 2, 200, 1.1, 0.5),
  page("cheap", 300, 10, 30, 3, 2),
  page("no-sales-small", 50, 0, 0),
  page("mid", 200, 4, 50, 2, 1),
];

describe("Landing Pages sort", () => {
  it("CPA: cheapest converting page first, pages with no purchases last", () => {
    expect(sortLandingPages(ROWS, "cpa").map((r) => r.key)).toEqual(["cheap", "mid", "pricey", "no-sales-big", "no-sales-small"]);
  });

  it("other keys sort high to low, unchanged", () => {
    expect(sortLandingPages(ROWS, "spend").map((r) => r.key)).toEqual(["no-sales-big", "pricey", "cheap", "mid", "no-sales-small"]);
    expect(sortLandingPages(ROWS, "purchases").map((r) => r.key)[0]).toBe("cheap");
    expect(sortLandingPages(ROWS, "roas").map((r) => r.key)[0]).toBe("cheap");
  });

  it("does not change the rows it was given", () => {
    const before = ROWS.map((r) => r.key);
    sortLandingPages(ROWS, "cpa");
    expect(ROWS.map((r) => r.key)).toEqual(before);
  });
});
