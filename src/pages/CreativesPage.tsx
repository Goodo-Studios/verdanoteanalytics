import { EmptyState, LoadingState, MetricCard, MetricGrid, PageHeader, PageShell } from "@/components/page-kit";
import { CreativeDetailModal, useAdPreviewPrefetch } from "@/components/CreativeDetailModal";

import { CreativesTable } from "@/components/creatives/CreativesTable";
import { CreativesCardGrid } from "@/components/creatives/CreativesCardGrid";
import { CreativesTimeline } from "@/components/creatives/CreativesTimeline";
import { CreativesGroupTable } from "@/components/creatives/CreativesGroupTable";

import { CreativesFilters } from "@/components/creatives/CreativesFilters";
import { CreativesPagination } from "@/components/creatives/CreativesPagination";
import { AdvancedFiltersPanel, countActiveConditions } from "@/components/creatives/AdvancedFiltersPanel";

import { BulkActionBar } from "@/components/creatives/BulkActionBar";
import { BulkTagModal } from "@/components/creatives/BulkTagModal";
import { SyncFromNameDialog } from "@/components/creatives/SyncFromNameDialog";
import { AddToReportModal } from "@/components/creatives/AddToReportModal";
import { TABLE_COLUMNS, compareCreativesBy } from "@/components/creatives/constants";
import { ColumnPicker } from "@/components/ColumnPicker";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RefreshCw, LayoutGrid, Download, Search, X, EyeOff, CalendarDays, SlidersHorizontal } from "lucide-react";
import { useMemo, useState, useCallback, useEffect } from "react";
import { useRoleNavigate } from "@/hooks/useRolePath";
import { useCreatives, CREATIVES_PAGE_SIZE, useCreativeFilters } from "@/hooks/useCreatives";
import { isServerSorted } from "@/lib/creativeServerSort";
import { clampPage } from "@/lib/pagination";
import { useSync } from "@/hooks/useSyncApi";
import { useIsSyncing } from "@/hooks/useIsSyncing";
import { downloadCSV, exportCreativesCSV } from "@/lib/csv";
import { useCreativesPageState } from "@/hooks/useCreativesPageState";
import { useAuth } from "@/contexts/AuthContext";
import { useClientPreview } from "@/hooks/useClientPreviewMode";
import { useAccountContext } from "@/contexts/AccountContext";
import { useScopedSelection } from "@/hooks/useScopedSelection";
import { SyncStatusBanner } from "@/components/SyncStatusBanner";
import { MediaRefreshBanner } from "@/components/MediaRefreshBanner";
import { useWoWTrends } from "@/hooks/useWoWTrends";
import { pageGrades, gradeOrder } from "@/lib/creativeGrading";
import { computeFatigueMap } from "@/lib/fatigueScore";
import { useCardPresence } from "@/hooks/useCardPresence";
import { toast } from "sonner";
import { saveCreativesToVault, formatBulkSaveSummary } from "@/lib/vaultSave";
import { groupMetrics } from "@/lib/groupMetrics";

import type { GradeInfo } from "@/lib/creativeGrading";

const CreativesPage = () => {
  const { isClient, isBuilder, isEmployee } = useAuth();
  const { isClientPreview } = useClientPreview();
  // Real clients AND builders previewing as a client must not see internal
  // sync/media-refresh controls or their progress banners.
  const effectiveClient = isClient || isClientPreview;
  const { setSelectedAccountId, selectedAccount } = useAccountContext();
  const optimizationGoal = selectedAccount?.optimization_goal ?? 'PURCHASE';
  const navigate = useRoleNavigate();
  const state = useCreativesPageState();
  const {
    viewMode, setViewMode, visibleCols, toggleCol, columnOrder, handleReorder,
    filters, updateFilter, dateFrom, dateTo, setDateRange,
    selectedCreativeId, setSelectedCreativeId, groupBy, setGroupBy,
    sort, handleSort, page, setPage, searchInput, setSearchInput, search,
    excludeInput, setExcludeInput,
    selectedAccountId, allFilters,
    advancedConditions, setAdvancedConditions,
  } = state;

  const [advFiltersOpen, setAdvFiltersOpen] = useState(false);

  // Bulk selection
  // Belongs to the selected account: switching accounts empties it (audit 3.2).
  const [bulkSelectedIds, setBulkSelectedIds] = useScopedSelection(selectedAccountId);
  const [bulkTagOpen, setBulkTagOpen] = useState(false);
  const [syncFromNameOpen, setSyncFromNameOpen] = useState(false);
  const [addToReportOpen, setAddToReportOpen] = useState(false);
  const [bulkSavingToVault, setBulkSavingToVault] = useState(false);
  const canBulkAction = isBuilder || isEmployee;

  const { data: creativesResult, isLoading } = useCreatives(allFilters, page);
  const creatives = useMemo(() => creativesResult?.data || [], [creativesResult?.data]);
  // True when the picked date range has zero synced daily-metrics rows (vs. the
  // account simply having no creatives). Lets the empty state explain "no data
  // for this range" instead of the misleading "add an account" message.
  const noDailyData = Boolean((creativesResult as any)?.no_daily_data);
  const totalCreatives = creativesResult?.total || 0;
  const totalPages = Math.ceil(totalCreatives / CREATIVES_PAGE_SIZE);
  // A page past the end (for example after the list shrinks) moves to the last real page.
  useEffect(() => {
    if (isLoading) return;
    const target = clampPage(page, totalPages);
    if (target !== page) setPage(target);
  }, [isLoading, page, totalPages, setPage]);
  const { data: filterOptions } = useCreativeFilters();
  const { data: wowTrends } = useWoWTrends(selectedAccountId ?? undefined);
  const syncMut = useSync();
  const isSyncing = useIsSyncing();

  // Compute grades from current page data (pure spend percentile)
  const gradeMap = useMemo(() => pageGrades(creatives), [creatives]);

  // Compute fatigue scores
  const fatigueMap = useMemo(() => computeFatigueMap(creatives, wowTrends), [creatives, wowTrends]);

  const { hoveredCards, setHoveredCard } = useCardPresence(selectedAccountId);
  // Warm the ad-preview cache on hover so the detail modal opens with its
  // player already resolved (no-op for image ads / cached videos).
  const prefetchAdPreview = useAdPreviewPrefetch();

  const avgMetrics = useMemo(() => {
    // Prefer server-side aggregates (covers ALL creatives, not just current page)
    const agg = (creativesResult as any)?.aggregates;
    if (agg) {
      return {
        totalSpend: `$${Number(agg.total_spend).toLocaleString("en-US", { maximumFractionDigits: 0 })}`,
        cpa: agg.avg_cpa > 0 ? `$${Number(agg.avg_cpa).toFixed(2)}` : "—",
        roas: agg.avg_roas > 0 ? `${Number(agg.avg_roas).toFixed(2)}x` : "—",
      };
    }
    // Fallback: compute from current page
    if (creatives.length === 0) return { roas: "—", cpa: "—", totalSpend: "—" };
    const withSpend = creatives.filter((c: any) => c.spend > 0);
    if (withSpend.length === 0) return { roas: "—", cpa: "—", totalSpend: "—" };
    const avg = (field: string) => {
      const vals = withSpend.map((c: any) => Number(c[field]) || 0);
      return (vals.reduce((a: number, b: number) => a + b, 0) / vals.length).toFixed(2);
    };
    const total = withSpend.reduce((s: number, c: any) => s + (Number(c.spend) || 0), 0);
    return { roas: `${avg("roas")}x`, cpa: `$${avg("cpa")}`, totalSpend: `$${total.toLocaleString("en-US", { maximumFractionDigits: 0 })}` };
  }, [creatives, creativesResult]);

  const sortedCreatives = useMemo(() => {
    const list = [...creatives].map((c: any) => ({ ...c, _cpmr: (Number(c.cpm) || 0) * (Number(c.frequency) || 0) }));

    // Advanced filters run on the server over the whole list (audit 7.1 part 3). The
    // momentum, fatigue and platform dropdown filters that used to sit here had no control.

    if (!sort.key || !sort.direction) return list;
    // Columns the server sorts arrive in order across every page; keep that order (audit 7.1).
    if (isServerSorted(sort)) return list;
    const dir = sort.direction === "asc" ? 1 : -1;

    // Special handling for grade sort
    if (sort.key === "grade") {
      return list.sort((a: any, b: any) => {
        const ga = gradeMap.get(a.ad_id);
        const gb = gradeMap.get(b.ad_id);
        return (gradeOrder(ga?.grade ?? "F") - gradeOrder(gb?.grade ?? "F")) * dir;
      });
    }

    // Shared comparator (numeric/string, nulls-last) — resolves field via SORT_FIELD_MAP.
    return list.sort((a: any, b: any) => compareCreativesBy(a, b, sort.key!, sort.direction!));
  }, [creatives, sort, gradeMap]);

  const toggleBulkId = useCallback((adId: string) => {
    setBulkSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(adId)) next.delete(adId); else next.add(adId);
      return next;
    });
  }, [setBulkSelectedIds]);

  const toggleBulkAll = useCallback(() => {
    setBulkSelectedIds(prev => {
      const allIds = sortedCreatives.map((c: any) => c.ad_id);
      const allSelected = allIds.every(id => prev.has(id));
      return allSelected ? new Set<string>() : new Set(allIds);
    });
  }, [sortedCreatives, setBulkSelectedIds]);

  const exportBulkCSV = useCallback(() => {
    const selected = sortedCreatives.filter((c: any) => bulkSelectedIds.has(c.ad_id));
    const headers = [
      "Ad Name", "Account", "ROAS", "Spend", "CPA", "Purchases", "CTR",
      "Hook Rate", "Campaign", "Ad Set", "Status", "Grade", "Tags",
    ];
    const rows = selected.map((c: any) => {
      const gi = gradeMap.get(c.ad_id);
      return [
        c.ad_name || "", c.account_id || "",
        String(c.roas || 0), String(c.spend || 0), String(c.cpa || 0),
        String(c.purchases || 0), String(c.ctr || 0),
        String(c.thumb_stop_rate || 0),
        c.campaign_name || "", c.adset_name || "",
        c.ad_status || "", gi?.grade || "—",
        [c.ad_type, c.person, c.style, c.hook].filter(Boolean).join(", ") || "—",
      ];
    });
    downloadCSV("creatives-bulk-export.csv", headers, rows);
  }, [sortedCreatives, bulkSelectedIds, gradeMap]);

  // Bulk save selected creatives into the global Creative Vault (US-004).
  // Each save runs independently (Promise.allSettled inside the helper) so a
  // single failure or dedupe skip never aborts the batch; a single summary toast
  // reports the counts and selection clears once complete.
  const saveSelectedToVault = useCallback(async () => {
    const selected = sortedCreatives.filter((c: any) => bulkSelectedIds.has(c.ad_id));
    if (selected.length === 0) return;
    setBulkSavingToVault(true);
    try {
      const summary = await saveCreativesToVault(selected);
      if (summary.saved === 0 && summary.alreadySaved === 0 && summary.failed > 0) {
        toast.error(formatBulkSaveSummary(summary));
      } else {
        toast.success(formatBulkSaveSummary(summary));
      }
      setBulkSelectedIds(new Set());
    } finally {
      setBulkSavingToVault(false);
    }
  }, [sortedCreatives, bulkSelectedIds, setBulkSelectedIds]);


  const groupedData = useMemo(() => {
    if (groupBy === "__none__" || !sortedCreatives?.length) return null;
    const groups: Record<string, any[]> = {};
    sortedCreatives.forEach((c: any) => { const key = c[groupBy] || "(none)"; if (!groups[key]) groups[key] = []; groups[key].push(c); });
    return Object.entries(groups).map(([name, items]) => {
      const withSpend = items.filter(c => (Number(c.spend) || 0) > 0);
      const totalSpend = items.reduce((s, c) => s + (Number(c.spend) || 0), 0);
      // Group ROAS and CPA from summed counts, not an average of each creative's ratio (audit 6.1).
      const g = groupMetrics(items);
      return { name, count: items.length, totalSpend, roas: g.roas, cpa: g.cpa, avgSpend: withSpend.length > 0 ? totalSpend / withSpend.length : 0 };
    }).sort((a, b) => b.totalSpend - a.totalSpend);
  }, [sortedCreatives, groupBy]);

  return (
    <PageShell wide>
      <SyncStatusBanner />
      <MediaRefreshBanner />
      <PageHeader
        title="Creatives"
        description="View and manage your ad creatives with performance data and tags."
        className="mb-0"
        actions={
          <div className="flex items-center gap-2">
            
            <ColumnPicker columns={TABLE_COLUMNS} visibleColumns={visibleCols} onToggle={toggleCol} columnOrder={columnOrder} onReorder={handleReorder} />
            {!effectiveClient && (
              <Button size="sm" onClick={() => syncMut.mutate({ account_id: "all" })} disabled={syncMut.isPending || isSyncing}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />{(syncMut.isPending || isSyncing) ? "Syncing" : "Sync"}
              </Button>
            )}
            {creatives.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => exportCreativesCSV(creatives)}><Download className="h-3.5 w-3.5 mr-1.5" />Export</Button>
            )}
          </div>
        }
      />


      {isLoading ? (
        <LoadingState label="Loading metrics" variant="cards" count={4} />
      ) : (
        <MetricGrid>
          <MetricCard label="Ad Spend" value={avgMetrics.totalSpend} />
          <MetricCard label="Total Creatives" value={totalCreatives} />
          <MetricCard label="Avg CPA" value={avgMetrics.cpa} />
          <MetricCard label="Avg ROAS" value={avgMetrics.roas} />
        </MetricGrid>
      )}

      <div className="flex items-center gap-2">
        <div className="relative max-w-sm flex-1 group">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input id="creatives-search" placeholder="Search by ad name, code, or campaign…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} className="h-8 font-body text-[13px] pl-8 pr-14 placeholder:text-sage" />
          {searchInput ? (
            <button onClick={() => setSearchInput("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-border-light bg-muted text-[10px] font-mono text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">/</kbd>
          )}
        </div>
        {/* Exclude: hides ads whose name, code or campaign holds any of these words. */}
        <div className="relative max-w-sm flex-1">
          <EyeOff className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input id="creatives-exclude" aria-label="Exclude ads by name" placeholder="Exclude words, e.g. sale, BFCM" value={excludeInput} onChange={(e) => setExcludeInput(e.target.value)} className="h-8 font-body text-[13px] pl-8 pr-8 placeholder:text-sage" />
          {excludeInput && (
            <button aria-label="Clear exclude" onClick={() => setExcludeInput("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <CreativesFilters
        dateFrom={dateFrom} dateTo={dateTo} onDateChange={setDateRange}
        filters={filters} updateFilter={updateFilter} filterOptions={filterOptions}
        groupBy={groupBy} setGroupBy={setGroupBy} viewMode={viewMode}
        accountId={selectedAccountId}
      />

      {isLoading ? (
        <LoadingState label="Loading creatives" variant="rows" count={10} />
      ) : creatives.length === 0 && noDailyData ? (
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" />}
          title="No data for this date range"
          description="No spend was synced for the selected dates. Try widening the range or picking earlier dates. Today's metrics usually arrive with the next sync."
          action={<Button size="sm" variant="outline" onClick={() => setDateRange(undefined, undefined)}>Show all time</Button>}
        />
      ) : creatives.length === 0 ? (
        <EmptyState
          icon={<LayoutGrid className="h-6 w-6" />}
          title="No creatives yet"
          description="Add a Meta ad account in Settings and sync to pull in your creatives."
          action={<Button size="sm" onClick={() => navigate("/settings")}>Open Settings</Button>}
        />
      ) : groupBy !== "__none__" && groupedData ? (
        <CreativesGroupTable groupBy={groupBy} data={groupedData} />
      ) : viewMode === "timeline" && selectedAccountId && selectedAccountId !== "all" ? (
        <CreativesTimeline
          creatives={sortedCreatives}
          gradeMap={gradeMap}
          onSelect={(c: any) => setSelectedCreativeId(c.ad_id)}
        />
      ) : viewMode === "table" ? (
        <CreativesTable
          creatives={sortedCreatives} visibleCols={visibleCols} columnOrder={columnOrder}
          sort={sort} onSort={handleSort} onReorder={handleReorder}
          onSelect={(c: any) => setSelectedCreativeId(c.ad_id)}
          onHoverRow={prefetchAdPreview}
          wowTrends={wowTrends}
          gradeMap={gradeMap}
          bulkSelectedIds={canBulkAction ? bulkSelectedIds : undefined}
          onBulkToggle={canBulkAction ? toggleBulkId : undefined}
          onBulkToggleAll={canBulkAction ? toggleBulkAll : undefined}
          optimizationGoal={optimizationGoal}
        />
      ) : (
        <CreativesCardGrid
          creatives={sortedCreatives}
          onSelect={(c: any) => setSelectedCreativeId(c.ad_id)}
          wowTrends={wowTrends}
          gradeMap={gradeMap}
          fatigueMap={fatigueMap}
          bulkSelectedIds={canBulkAction ? bulkSelectedIds : undefined}
          onBulkToggle={canBulkAction ? toggleBulkId : undefined}
          hoveredCards={hoveredCards}
          onCardHover={(adId) => {
            setHoveredCard(adId);
            if (adId) prefetchAdPreview(sortedCreatives.find((c: any) => c.ad_id === adId));
          }}
          optimizationGoal={optimizationGoal}
        />
      )}

      <CreativesPagination page={page} totalPages={totalPages} totalItems={totalCreatives} pageSize={CREATIVES_PAGE_SIZE} onPageChange={setPage} />
      <CreativeDetailModal creative={creatives.find((c: any) => c.ad_id === selectedCreativeId) || null} open={!!selectedCreativeId} onClose={() => setSelectedCreativeId(null)} gradeMap={gradeMap} />
      {canBulkAction && (
        <>
          <BulkActionBar
            count={bulkSelectedIds.size}
            onTag={() => setBulkTagOpen(true)}
            onSyncFromName={() => setSyncFromNameOpen(true)}
            onExport={exportBulkCSV}
            onAddToReport={() => setAddToReportOpen(true)}
            onSaveToVault={saveSelectedToVault}
            savingToVault={bulkSavingToVault}
            onClear={() => setBulkSelectedIds(new Set())}
          />
          <BulkTagModal
            open={bulkTagOpen}
            onClose={() => { setBulkTagOpen(false); setBulkSelectedIds(new Set()); }}
            adIds={[...bulkSelectedIds]}
            accountId={selectedAccountId}
          />
          <SyncFromNameDialog
            open={syncFromNameOpen}
            onClose={() => setSyncFromNameOpen(false)}
            adIds={[...bulkSelectedIds]}
            onApplied={() => setBulkSelectedIds(new Set())}
          />
          <AddToReportModal
            open={addToReportOpen}
            onClose={() => { setAddToReportOpen(false); setBulkSelectedIds(new Set()); }}
            adIds={[...bulkSelectedIds]}
            creatives={sortedCreatives}
          />
        </>
      )}
      <AdvancedFiltersPanel
        open={advFiltersOpen}
        onClose={() => setAdvFiltersOpen(false)}
        conditions={advancedConditions}
        onChange={setAdvancedConditions}
        accountId={selectedAccountId}
      />
    </PageShell>
  );
};

export default CreativesPage;
