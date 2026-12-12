// Production > Overview (US-039): all clients' production status on one page, the landing tab of
// the Production section (the old dashboard's /production overview, now counting shoots, linked
// assets, call sheets and creator tracking). One row per active client: next shoot date, assets
// linked to upcoming shoots, open call sheets and creators not green in this month's tracking.
// Each number opens the page it counts, filtered to that client.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState, PageHeader, PageShell } from "@/components/page-kit";
import { useRolePrefix } from "@/hooks/useRolePath";
import { loadBrandsAndTeam, type BrandOption } from "./api";
import { currentMonth, isoDay, monthLabel } from "./creatorTrackingModel";
import { formatDay } from "./model";
import { loadProductionOverview, type ProductionOverviewData } from "./productionOverviewApi";
import { overviewLinks, overviewRows } from "./productionOverviewModel";

function Count({ n, to, label, warn }: { n: number; to: string; label: string; warn?: boolean }) {
  return (
    <Link to={to} aria-label={label} className={`font-medium tabular-nums underline ${warn && n > 0 ? "text-red-700" : ""}`}>{n}</Link>
  );
}

export default function ProductionOverviewPage() {
  const prefix = useRolePrefix();
  const [today] = useState(() => isoDay(new Date()));
  const month = currentMonth(new Date());
  const [data, setData] = useState<ProductionOverviewData | null>(null);
  const [brands, setBrands] = useState<BrandOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [d, b] = await Promise.all([loadProductionOverview(today, month), loadBrandsAndTeam()]);
      setData(d);
      setBrands(b.brands);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load the production overview.");
    }
  }, [today, month]);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => (data && brands ? overviewRows(brands, data.shoots, data.tracking, today) : []), [data, brands, today]);

  return (
    <PageShell data-testid="production-overview-page">
      <PageHeader title="Production overview" description={`Every active client's production on one page: the next shoot, assets on upcoming shoots, open call sheets, and creators not green in ${monthLabel(month)} tracking. Each number opens that page for the client.`} />
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data || !brands ? (
        <LoadingState label="Loading the production overview" />
      ) : rows.length === 0 ? (
        <EmptyState title="No active clients." description="Clients show here once they are marked active." />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-sm" data-testid="overview-table">
            <thead className="bg-muted text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">Client</th>
                <th scope="col" className="px-3 py-2 font-semibold">Next shoot</th>
                <th scope="col" className="px-3 py-2 font-semibold">Assets on upcoming shoots</th>
                <th scope="col" className="px-3 py-2 font-semibold">Open call sheets</th>
                <th scope="col" className="px-3 py-2 font-semibold">Creators not green</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const links = overviewLinks(r, prefix, month);
                return (
                  <tr key={r.slug} className="border-t" data-testid={`overview-row-${r.slug}`}>
                    <th scope="row" className="px-3 py-2 font-medium">
                      <Link to={`${prefix}/clients/${encodeURIComponent(r.slug)}`} className="hover:underline">{r.name}</Link>
                    </th>
                    <td className="px-3 py-2" data-testid={`next-shoot-${r.slug}`}>
                      {links.nextShoot ? <Link to={links.nextShoot} className="underline">{formatDay(r.nextShoot)}</Link> : <span className="text-muted-foreground">None booked</span>}
                    </td>
                    <td className="px-3 py-2" data-testid={`assets-${r.slug}`}><Count n={r.assets} to={links.assets} label={`${r.assets} ${r.name} assets on upcoming shoots`} /></td>
                    <td className="px-3 py-2" data-testid={`call-sheets-${r.slug}`}><Count n={r.openCallSheets} to={links.callSheets} label={`${r.openCallSheets} open ${r.name} call sheets`} /></td>
                    <td className="px-3 py-2" data-testid={`not-green-${r.slug}`}><Count n={r.notGreen} to={links.notGreen} label={`${r.notGreen} ${r.name} creator rows not green`} warn /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </PageShell>
  );
}
