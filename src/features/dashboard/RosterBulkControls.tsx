// Shared roster controls for the Actors and Creators pages (US-034, port of
// the old dashboard's AgeBandFilterMenu.tsx, the gap chips and the bulk bar of
// AddToBrandDialog.tsx and creatorsBulkActions.ts): an age-band multi-select,
// the profile-gap checkboxes and the selection bar with "Add to brand" and
// "Mark do not use".
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/page-kit";
import type { BrandOption } from "./api";
import { ROSTER_GAPS, ROSTER_GAP_LABELS, ageBandSummary, toggleAgeBand, type RosterGap } from "./rosterModel";

export function AgeBandMenu({ options, selected, onChange }: { options: string[]; selected: string[]; onChange: (next: string[]) => void }) {
  return (
    <details className="relative" data-testid="age-band-menu">
      <summary className="flex h-10 cursor-pointer list-none items-center rounded-md border bg-background px-3 text-sm">{ageBandSummary(selected)}</summary>
      <div role="group" aria-label="Age bands" className="absolute z-20 mt-1 max-h-72 w-48 overflow-y-auto rounded-md border bg-popover p-2 shadow">
        {options.length === 0 && <p className="text-xs text-muted-foreground">No ages on the roster yet.</p>}
        {options.map((band) => (
          <label key={band} className="flex items-center gap-2 py-1 text-sm">
            <input type="checkbox" checked={selected.includes(band)} onChange={(e) => onChange(toggleAgeBand(selected, band, e.target.checked))} />
            {band}
          </label>
        ))}
        {selected.length > 0 && (
          <button type="button" className="mt-1 text-xs underline" onClick={() => onChange([])}>Any age</button>
        )}
      </div>
    </details>
  );
}

export function GapChecks({ gaps, onChange, videoLoaded }: { gaps: RosterGap[]; onChange: (next: RosterGap[]) => void; videoLoaded: boolean }) {
  return (
    <fieldset className="flex items-center gap-3 text-sm">
      <legend className="sr-only">Profile gaps</legend>
      {ROSTER_GAPS.map((g) => (
        <label key={g} className="flex h-10 items-center gap-1.5">
          <input
            type="checkbox"
            checked={gaps.includes(g)}
            disabled={g === "video" && !videoLoaded}
            onChange={(e) => onChange(e.target.checked ? [...gaps, g] : gaps.filter((x) => x !== g))}
          />
          {ROSTER_GAP_LABELS[g]}
        </label>
      ))}
    </fieldset>
  );
}

interface BulkBarProps {
  noun: "actors" | "creators";
  selectedCount: number;
  pageIds: string[];
  selected: ReadonlySet<string>;
  onSelectPage: (on: boolean) => void;
  onClear: () => void;
  brands: BrandOption[];
  busy: boolean;
  onAddToBrand: (slug: string) => void;
  onMarkDoNotUse: () => void;
  message: string | null;
  /** More buttons for the selection (for example "Availability check"). Shown only while something is selected. */
  extraActions?: ReactNode;
}

export function RosterBulkBar({ noun, selectedCount, pageIds, selected, onSelectPage, onClear, brands, busy, onAddToBrand, onMarkDoNotUse, message, extraActions }: BulkBarProps) {
  const [brand, setBrand] = useState("");
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someOnPage = pageIds.some((id) => selected.has(id));
  const active = brands.filter((b) => b.active);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-card border bg-card p-2 text-sm" data-testid={`${noun}-bulk-bar`}>
      <label className="flex h-9 items-center gap-1.5">
        <input
          type="checkbox"
          aria-label="Select all on page"
          checked={allOnPage}
          ref={(el) => {
            if (el) el.indeterminate = someOnPage && !allOnPage;
          }}
          onChange={(e) => onSelectPage(e.target.checked)}
        />
        Select all on page
      </label>
      <span data-testid={`${noun}-selected-count`} className="text-muted-foreground">{selectedCount} selected</span>
      {selectedCount > 0 && (
        <>
          <SelectField
            label="Client to add to"
            hideLabel
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            placeholder="Choose a client"
            options={active.map((b) => ({ value: b.slug, label: b.name }))}
          />
          <Button type="button" size="sm" variant="outline" disabled={busy || !brand} onClick={() => onAddToBrand(brand)}>Add to brand</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onMarkDoNotUse}>Mark do not use</Button>
          {extraActions}
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onClear}>Clear selection</Button>
        </>
      )}
      {message && <p role="status" className="basis-full text-sm">{message}</p>}
    </div>
  );
}
