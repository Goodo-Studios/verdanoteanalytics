import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { TABLE_COLUMNS, COLUMN_ORDER_KEY, COLUMN_VISIBLE_KEY, loadColumnPrefs } from "@/components/creatives/constants";
import { serverSortParams } from "@/lib/creativeServerSort";
import { type SortConfig } from "@/components/SortableTableHead";
import { useAccountContext } from "@/contexts/AccountContext";
import { useDateRangeContext } from "@/contexts/DateRangeContext";
import { type AdvancedConditions, deserializeConditions, serializeConditions } from "@/components/creatives/AdvancedFiltersPanel";

export function useCreativesPageState() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedAccountId } = useAccountContext();
  // App-wide, per-account, persisted date range (shared with every other page).
  // The date range no longer lives in the URL — it is the shared cross-page
  // selection, so it is not re-derived from ?from/?to here.
  const { dateFrom, dateTo, setDateRange } = useDateRangeContext();

  const [viewMode, setViewMode] = useState<"table" | "card" | "timeline">("table");

  // Saved prefs are migrated once (e.g. v2 shows the naming-convention tag
  // columns) without discarding the rest of the user's choices.
  const [initialPrefs] = useState(loadColumnPrefs);

  const [visibleCols, setVisibleCols] = useState<Set<string>>(() => {
    if (initialPrefs.visible) return new Set(initialPrefs.visible);
    return new Set(TABLE_COLUMNS.filter(c => c.defaultVisible !== false).map(c => c.key));
  });

  const toggleCol = useCallback((key: string) => {
    setVisibleCols(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      localStorage.setItem(COLUMN_VISIBLE_KEY, JSON.stringify([...next]));
      return next;
    });
  }, []);

  const [columnOrder, setColumnOrder] = useState<string[]>(() => {
    if (initialPrefs.order) return initialPrefs.order;
    return TABLE_COLUMNS.map(c => c.key);
  });

  const handleReorder = useCallback((newOrder: string[]) => {
    setColumnOrder(newOrder);
    localStorage.setItem(COLUMN_ORDER_KEY, JSON.stringify(newOrder));
  }, []);

  const [filters, setFilters] = useState<Record<string, string>>(() => {
    const raw = searchParams.get("filters");
    if (raw) { try { return JSON.parse(raw); } catch { /* fall through */ } }
    return {};
  });

  const [selectedCreativeId, setSelectedCreativeId] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState(() => searchParams.get("group") || "__none__");
  const [sort, setSort] = useState<SortConfig>({ key: "", direction: null });
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState(() => searchParams.get("q") || "");
  const [search, setSearch] = useState(() => searchParams.get("q") || "");
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Exclude words (comma separated): ads whose name, code or campaign holds one are hidden.
  // Kept in the page address (?exclude=) so a shared link keeps the filter.
  const [excludeInput, setExcludeInput] = useState(() => searchParams.get("exclude") || "");
  const [exclude, setExclude] = useState(() => searchParams.get("exclude") || "");
  const excludeTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Advanced filters
  const [advancedConditions, setAdvancedConditionsState] = useState<AdvancedConditions>(() =>
    deserializeConditions(searchParams.get("adv") || "")
  );
  // The server applies the conditions to the whole list, so a change starts at page one.
  const setAdvancedConditions = useCallback((next: AdvancedConditions) => {
    setPage(0);
    setAdvancedConditionsState(next);
  }, []);

  // Debounced search
  useEffect(() => {
    clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => { setSearch(searchInput); setPage(0); }, 400);
    return () => clearTimeout(searchTimeout.current);
  }, [searchInput]);

  useEffect(() => {
    clearTimeout(excludeTimeout.current);
    excludeTimeout.current = setTimeout(() => { setExclude(excludeInput.trim()); setPage(0); }, 400);
    return () => clearTimeout(excludeTimeout.current);
  }, [excludeInput]);

  // Sync URL params. Start from the current params and only rewrite this page's own keys: building
  // them from scratch dropped ?account= before AccountContext read it, so a /creatives?account=B
  // link opened cold showed the stored account instead.
  useEffect(() => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      for (const key of ["q", "exclude", "group", "filters", "adv"]) params.delete(key);
      if (search) params.set("q", search);
      if (exclude) params.set("exclude", exclude);
      if (groupBy !== "__none__") params.set("group", groupBy);
      if (Object.keys(filters).length > 0) params.set("filters", JSON.stringify(filters));
      const advSerialized = serializeConditions(advancedConditions);
      if (advSerialized) params.set("adv", advSerialized);
      return params;
    }, { replace: true });
  }, [search, exclude, groupBy, filters, advancedConditions, setSearchParams]);

  const updateFilter = useCallback((key: string, val: string) => {
    setPage(0);
    setFilters(prev => { const next = { ...prev }; if (val === "__all__") delete next[key]; else next[key] = val; return next; });
  }, []);

  // A new account or date range is a different list, so start at page one (audit 7.2).
  useEffect(() => {
    setPage(0);
  }, [selectedAccountId, dateFrom, dateTo]);

  const handleSort = useCallback((key: string) => {
    // The server sorts the whole set, so a new sort starts again at page one.
    setPage(0);
    setSort(prev => ({
      key,
      direction: prev.key === key ? (prev.direction === "asc" ? "desc" : prev.direction === "desc" ? null : "asc") : "asc",
    }));
  }, []);

  // Build API filters
  const allFilters = useMemo(() => ({
    ...(selectedAccountId && selectedAccountId !== "all" ? { account_id: selectedAccountId } : {}),
    ...filters,
    ...(dateFrom ? { date_from: dateFrom } : {}),
    ...(dateTo ? { date_to: dateTo } : {}),
    ...(search ? { search } : {}),
    ...(exclude ? { exclude } : {}),
    ...serverSortParams(sort),
    // Advanced filters as the same JSON the URL keeps (audit 7.1 part 3).
    ...(advancedConditions.length > 0 ? { adv: serializeConditions(advancedConditions) } : {}),
  }), [selectedAccountId, filters, dateFrom, dateTo, search, exclude, sort, advancedConditions]);

  return {
    viewMode, setViewMode,
    visibleCols, toggleCol,
    columnOrder, handleReorder,
    filters, updateFilter,
    dateFrom, dateTo, setDateRange,
    selectedCreativeId, setSelectedCreativeId,
    groupBy, setGroupBy,
    sort, handleSort,
    page, setPage,
    searchInput, setSearchInput, search,
    excludeInput, setExcludeInput, exclude,
    selectedAccountId,
    allFilters,
    advancedConditions, setAdvancedConditions,
  };
}
