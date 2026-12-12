// Production > Overview (US-039): every active client's production status on one page. For each
// client: the next shoot date, the assets linked to upcoming shoots (US-008), the open call sheets
// on upcoming shoots, and the tracking rows this month that are not green (US-001). Every number
// links to the page it counts, filtered to that client. Pure helpers only.
import { isNotGreen, type TrackingRow } from "./creatorTrackingModel";

export interface OverviewShoot {
  id: string;
  client_slug: string;
  shoot_date: string;
  call_sheets: { id: string; revoked: boolean }[] | null;
  shoot_assets?: { clickup_task_id: string; client_slug: string }[] | null;
}

export interface OverviewClient {
  slug: string;
  name: string;
  active: boolean;
}

export interface ClientProductionRow {
  slug: string;
  name: string;
  /** Soonest shoot on or after today that is this client's or shoots one of its assets. */
  nextShoot: string | null;
  /** This client's assets linked to upcoming shoots (any client's shoot), counted once each. */
  assets: number;
  /** Month (YYYY-MM) of the first upcoming shoot with one of its assets, for the link. */
  assetsMonth: string | null;
  /** Call sheets not turned off on this client's upcoming shoots. */
  openCallSheets: number;
  /** Tracking rows this month with at least one status that is not done. */
  notGreen: number;
}

/**
 * A shoot counts for a client when it is that client's shoot or it shoots one of that client's
 * assets (a shoot can carry several clients' assets on one day, US-008).
 */
export function shootInvolvesClient(s: Pick<OverviewShoot, "client_slug" | "shoot_assets">, slug: string): boolean {
  return s.client_slug === slug || (s.shoot_assets ?? []).some((a) => a.client_slug === slug);
}

/** One row per active client, soonest next shoot first, then clients with no shoot by name. */
export function overviewRows(clients: readonly OverviewClient[], shoots: readonly OverviewShoot[], tracking: readonly TrackingRow[], today: string): ClientProductionRow[] {
  const upcoming = shoots.filter((s) => s.shoot_date >= today).sort((a, b) => a.shoot_date.localeCompare(b.shoot_date));
  const rows = clients.filter((c) => c.active).map((c): ClientProductionRow => {
    const mine = upcoming.filter((s) => shootInvolvesClient(s, c.slug));
    const assetIds = new Set<string>();
    let assetsMonth: string | null = null;
    for (const s of upcoming) {
      for (const a of s.shoot_assets ?? []) {
        if (a.client_slug !== c.slug) continue;
        assetIds.add(a.clickup_task_id);
        assetsMonth ??= s.shoot_date.slice(0, 7);
      }
    }
    const openCallSheets = upcoming.filter((s) => s.client_slug === c.slug).reduce((n, s) => n + (s.call_sheets ?? []).filter((cs) => !cs.revoked).length, 0);
    const notGreen = tracking.filter((r) => r.client_slug === c.slug && isNotGreen(r, today)).length;
    return { slug: c.slug, name: c.name, nextShoot: mine[0]?.shoot_date ?? null, assets: assetIds.size, assetsMonth, openCallSheets, notGreen };
  });
  return rows.sort((a, b) =>
    (a.nextShoot ? 0 : 1) - (b.nextShoot ? 0 : 1)
    || (a.nextShoot ?? "").localeCompare(b.nextShoot ?? "")
    || a.name.localeCompare(b.name));
}

/** Where each number leads, filtered to the client. `month` is the tracking month counted. */
export function overviewLinks(r: ClientProductionRow, prefix: string, month: string) {
  const only = encodeURIComponent(r.slug);
  return {
    nextShoot: r.nextShoot ? `${prefix}/production/calendar?view=day&day=${r.nextShoot}&only=${only}` : null,
    assets: `${prefix}/production/calendar?view=list&month=${r.assetsMonth ?? month}&only=${only}`,
    callSheets: `${prefix}/production/call-sheets?only=${only}`,
    notGreen: `${prefix}/talent/tracking?month=${month}&client=${only}&notgreen=1`,
  };
}
