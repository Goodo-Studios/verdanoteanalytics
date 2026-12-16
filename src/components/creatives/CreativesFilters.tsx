import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Layers, Filter, ChevronDown, ChevronUp } from "lucide-react";
import { GROUP_BY_OPTIONS } from "./constants";
import { TAG_FIELD_LABELS } from "@/lib/tagDisplay";
import { useDistinctHooks } from "@/hooks/useCreatives";
import { LENGTH_FILTER_OPTIONS } from "@/lib/creativeAnalysisDisplay";

interface CreativesFiltersProps {
  dateFrom?: string;
  dateTo?: string;
  onDateChange: (from?: string, to?: string) => void;
  filters: Record<string, string>;
  updateFilter: (key: string, val: string) => void;
  filterOptions: any;
  groupBy: string;
  setGroupBy: (v: string) => void;
  viewMode: "table" | "card" | "timeline";
  /** Scopes the hook filter's value list to one account. */
  accountId?: string | null;
}

const FILTER_FIELDS = ["ad_type", "person", "style", "hook"] as const;

export function CreativesFilters({
  dateFrom, dateTo, onDateChange,
  filters, updateFilter, filterOptions, groupBy, setGroupBy, viewMode, accountId,
}: CreativesFiltersProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  // Hook is free text: offer the exact hook values actually stored, not a fixed list.
  const { data: hookValues } = useDistinctHooks(accountId);
  const optionsFor = (field: (typeof FILTER_FIELDS)[number]): string[] => {
    if (field === "hook") {
      const current = filters.hook;
      const list = hookValues ?? [];
      return current && current !== "__all__" && !list.includes(current) ? [current, ...list] : list;
    }
    return filterOptions?.[field] || [];
  };

  const activeCount = Object.entries(filters).filter(([k, v]) => v && v !== "__all__" && k !== "tag_source").length;

  const filterControls = (
    <>
      {filterOptions && (
        <>
          {FILTER_FIELDS.map((field) => (
            <Select key={field} value={filters[field] || "__all__"} onValueChange={(v) => updateFilter(field, v)}>
              <SelectTrigger aria-label={`Filter by ${TAG_FIELD_LABELS[field]}`} className={`w-full sm:w-36 h-8 font-body text-[12px] font-medium bg-background rounded-[6px] border ${filters[field] && filters[field] !== "__all__" ? "border-verdant text-forest bg-sage-light" : "border-border-light text-slate"}`}>
                <SelectValue placeholder={TAG_FIELD_LABELS[field]} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All {TAG_FIELD_LABELS[field]}</SelectItem>
                {optionsFor(field).map((opt: string) => (
                  <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
        </>
      )}
      {/* Video length range (real length from the Meta video). Static ads and ads with no
          known length never match a range. */}
      <Select value={filters.length || "__all__"} onValueChange={(v) => updateFilter("length", v)}>
        <SelectTrigger aria-label="Filter by video length" className={`w-full sm:w-36 h-8 font-body text-[12px] font-medium bg-background rounded-[6px] border ${filters.length && filters.length !== "__all__" ? "border-verdant text-forest bg-sage-light" : "border-border-light text-slate"}`}>
          <SelectValue placeholder="Length" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">Any length</SelectItem>
          {LENGTH_FILTER_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {viewMode === "table" && (
        <Select value={groupBy} onValueChange={setGroupBy}>
          <SelectTrigger className="w-full sm:w-36 h-8 font-body text-[12px] font-medium text-slate bg-background rounded-[6px] border border-border-light">
            <div className="flex items-center gap-1.5">
              <Layers className="h-3 w-3" />
              <SelectValue placeholder="Group by" />
            </div>
          </SelectTrigger>
          <SelectContent>
            {GROUP_BY_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </>
  );

  return (
    <>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs text-muted-foreground mr-1">Date:</span>
        <DateRangeFilter dateFrom={dateFrom} dateTo={dateTo} onChange={onDateChange} />
      </div>

      {/* Desktop filters */}
      <div className="hidden sm:flex items-center gap-2 mb-4 flex-wrap">
        {filterControls}
      </div>

      {/* Mobile collapsible filters */}
      <div className="sm:hidden mb-4">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setMobileOpen(!mobileOpen)}
          className="w-full justify-between text-[12px] font-body"
        >
          <span className="flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5" />
            Filters {activeCount > 0 && `(${activeCount})`}
          </span>
          {mobileOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </Button>
        {mobileOpen && (
          <div className="mt-2 space-y-2 p-3 border border-border rounded-lg bg-card">
            {filterControls}
          </div>
        )}
      </div>
    </>
  );
}
