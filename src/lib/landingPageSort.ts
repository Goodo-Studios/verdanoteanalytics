// Sort order for the Landing Pages report (src/pages/LandingPagesPage.tsx).
import type { LandingPageRow } from "@/lib/api";

export type LandingPageSortKey = "spend" | "roas" | "cpa" | "cvr" | "purchases";

/**
 * CPA sorts ascending (lower is better); every other key sorts descending.
 * The RPC returns cpa 0 for a page with no purchases, which an ascending sort would put first as
 * if it were the cheapest page. Those pages have no CPA at all, so they go to the bottom.
 */
export function sortLandingPages<T extends Pick<LandingPageRow, LandingPageSortKey>>(rows: T[], sortKey: LandingPageSortKey): T[] {
  if (sortKey === "cpa") {
    return [...rows].sort((a, b) => {
      const aNone = !(a.purchases > 0);
      const bNone = !(b.purchases > 0);
      if (aNone !== bNone) return aNone ? 1 : -1;
      return Number(a.cpa) - Number(b.cpa);
    });
  }
  return [...rows].sort((a, b) => Number(b[sortKey]) - Number(a[sortKey]));
}
