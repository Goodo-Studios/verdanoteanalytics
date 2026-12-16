// Account audit: analysis status, hook, length, pain point and promise columns, and the
// Exclude words state that keeps itself in the page address.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, renderHook, act } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReactNode } from "react";

vi.mock("@/hooks/useCachedMedia", () => ({ useCachedMedia: () => ({ url: "", isLoading: false }) }));
vi.mock("@/contexts/AccountContext", () => ({ useAccountContext: () => ({ selectedAccountId: "act_1" }) }));
vi.mock("@/contexts/DateRangeContext", () => ({
  useDateRangeContext: () => ({ dateFrom: undefined, dateTo: undefined, setDateRange: vi.fn() }),
}));

import { CreativesTable } from "@/components/creatives/CreativesTable";
import { TABLE_COLUMNS } from "@/components/creatives/constants";
import { useCreativesPageState } from "@/hooks/useCreativesPageState";

const ANALYZED = {
  ad_id: "ad-1", ad_name: "GS1_Video", unique_code: "GS1",
  analysis_status: "done",
  hook_verbal: "Tired of waking up sore?", hook_visual: "Creator rubs her knee in a kitchen",
  hook_text: "SORE KNEES?", video_length_seconds: 83,
  pain_point: "sore knees", promise: "walk pain-free again",
};
const UNANALYZED = { ad_id: "ad-2", ad_name: "GS2_Static", unique_code: "GS2", analysis_status: "pending" };
const FAILED = { ad_id: "ad-3", ad_name: "GS3_Video", unique_code: "GS3", analysis_status: "failed", analysis_error: "OpenRouter 500" };
const COLS = ["creative", "analysis_status", "hook_verbal", "hook_visual", "hook_text", "video_length", "pain_point", "promise"];

function renderTable(creatives: Record<string, unknown>[], visible = COLS) {
  render(
    <CreativesTable
      creatives={creatives}
      visibleCols={new Set(visible)}
      columnOrder={COLS}
      sort={{ key: "", direction: null }}
      onSort={() => {}}
      onReorder={() => {}}
      onSelect={() => {}}
    />,
  );
}

describe("analysis columns in the Creatives table", () => {
  it("offers Hook said, Hook shown and Hook text in the column picker, off by default, next to the unchanged Hook tag", () => {
    const get = (k: string) => TABLE_COLUMNS.find((c) => c.key === k);
    expect(get("hook_verbal")).toMatchObject({ label: "Hook said", defaultVisible: false });
    expect(get("hook_visual")).toMatchObject({ label: "Hook shown", defaultVisible: false });
    expect(get("hook_text")).toMatchObject({ label: "Hook text", defaultVisible: false });
    expect(get("hook")).toMatchObject({ label: "Hook", group: "Tags" });
    expect(get("analysis_status")?.defaultVisible).toBe(true);
    expect(get("video_length")?.defaultVisible).toBe(true);
    expect(get("pain_point")?.label).toBe("Pain point");
    expect(get("promise")?.label).toBe("Promise");
  });

  it("shows the same text the detail view shows, in each column", () => {
    renderTable([ANALYZED]);
    expect(screen.getByText("Tired of waking up sore?")).toBeInTheDocument();
    expect(screen.getByText("Creator rubs her knee in a kitchen")).toBeInTheDocument();
    expect(screen.getByText("SORE KNEES?")).toBeInTheDocument();
    expect(screen.getByText("sore knees")).toBeInTheDocument();
    expect(screen.getByText("walk pain-free again")).toBeInTheDocument();
    expect(screen.getByText("Analyzed")).toBeInTheDocument();
  });

  it("cuts long text to the cell and keeps the full text on hover", () => {
    const long = "word ".repeat(40).trim();
    renderTable([{ ...ANALYZED, hook_verbal: long }]);
    const cell = screen.getByTitle(long);
    expect(cell.className).toContain("truncate");
  });

  it("shows the length as minutes and seconds", () => {
    renderTable([ANALYZED]);
    expect(screen.getByText("1:23")).toBeInTheDocument();
  });

  it("leaves cells empty, without errors, for an ad that is not analyzed or has no length", () => {
    renderTable([UNANALYZED]);
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.queryByText("0:00")).not.toBeInTheDocument();
    expect(screen.queryByText("undefined")).not.toBeInTheDocument();
    expect(screen.queryByText("null")).not.toBeInTheDocument();
  });

  it("shows a failed ad as Failed with the reason on hover", () => {
    renderTable([FAILED]);
    expect(screen.getByText("Failed")).toHaveAttribute("title", "Failed: OpenRouter 500");
  });

  it("hides every analysis column that is switched off", () => {
    renderTable([ANALYZED], ["creative", "analysis_status"]);
    expect(screen.queryByText("Tired of waking up sore?")).not.toBeInTheDocument();
    expect(screen.queryByText("1:23")).not.toBeInTheDocument();
    expect(screen.getByText("Analyzed")).toBeInTheDocument();
  });
});

function LocationProbe({ onLocation }: { onLocation: (search: string) => void }) {
  const loc = useLocation();
  onLocation(loc.search);
  return null;
}

describe("Exclude words on the Creatives page", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  const wrapper = (initial: string, onLocation: (s: string) => void) =>
    ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[initial]}>
        {children}
        <LocationProbe onLocation={onLocation} />
      </MemoryRouter>
    );

  it("sends the words to the server and keeps them in the page address", () => {
    let search = "";
    const { result } = renderHook(() => useCreativesPageState(), { wrapper: wrapper("/creatives", (s) => (search = s)) });
    expect(result.current.allFilters).not.toHaveProperty("exclude");

    act(() => result.current.setExcludeInput("sale, BFCM"));
    act(() => { vi.advanceTimersByTime(500); });

    expect(result.current.allFilters.exclude).toBe("sale, BFCM");
    expect(new URLSearchParams(search).get("exclude")).toBe("sale, BFCM");
  });

  it("a shared link with ?exclude= starts with the filter applied", () => {
    const { result } = renderHook(() => useCreativesPageState(), {
      wrapper: wrapper("/creatives?exclude=sale%2Cbfcm", () => {}),
    });
    expect(result.current.excludeInput).toBe("sale,bfcm");
    expect(result.current.allFilters.exclude).toBe("sale,bfcm");
  });

  it("works together with the include search", () => {
    const { result } = renderHook(() => useCreativesPageState(), { wrapper: wrapper("/creatives", () => {}) });
    act(() => { result.current.setSearchInput("blanket"); result.current.setExcludeInput("sale"); });
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current.allFilters).toMatchObject({ search: "blanket", exclude: "sale" });
  });

  it("clearing the field removes the filter and the address entry", () => {
    let search = "";
    const { result } = renderHook(() => useCreativesPageState(), {
      wrapper: wrapper("/creatives?exclude=sale", (s) => (search = s)),
    });
    act(() => result.current.setExcludeInput(""));
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current.allFilters).not.toHaveProperty("exclude");
    expect(new URLSearchParams(search).has("exclude")).toBe(false);
  });
});
