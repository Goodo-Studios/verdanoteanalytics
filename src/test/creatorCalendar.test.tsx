/**
 * Creators > Calendar (US-030): the creator calendar the old dashboard had for Ellie.
 *
 * - A month grid of contract starts, product ETAs and footage due dates from the tracking table,
 *   plus the old calendar's delivered dates and delivery-derived footage due, each kind colored.
 * - Clicking a day lists that day's items with links to their tracking rows.
 * - The top client picker narrows the calendar.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadCreatorCalendar: vi.fn() }));
const selected = vi.hoisted(() => ({ slug: "" }));
const loadBrandsAndTeam = vi.fn();
vi.mock("@/features/dashboard/creatorCalendarApi", () => api);
vi.mock("@/features/dashboard/api", () => ({ loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/contexts/ClientSelectionContext", () => ({ useSelectedClientSlug: () => selected.slug }));
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/builder" }));

import CreatorCalendarPage from "@/features/dashboard/CreatorCalendarPage";
import {
  KIND_TONES, LATE_TONE, calendarEntries, entriesByDay, entryPath, gridRange, monthCounts, pairKey,
  type CalendarAssignmentRow, type CalendarTrackingRow,
} from "@/features/dashboard/creatorCalendarModel";

const track = (id: string, extra: Partial<CalendarTrackingRow> = {}): CalendarTrackingRow => ({
  id, month: "2026-12", client_slug: "bearaby", asset_name: `December Asset ${id}`, creator_id: `cr-${id}`, creator_name: `Creator ${id}`,
  contract_start: null, product_eta: null, footage_due: null, footage_received: null, ...extra,
});
const assign = (id: string, extra: Partial<CalendarAssignmentRow> = {}): CalendarAssignmentRow => ({
  id, creator_id: `cr-${id}`, client_slug: "natural-dog", stage: "product_delivered", product_delivered_at: null,
  next_follow_up_at: null, next_follow_up_source: null, creator_name: `Assigned ${id}`, ...extra,
});

describe("creator calendar model", () => {
  it("plots contract start, product ETA and footage due from a tracking row, each as its own kind", () => {
    const e = calendarEntries([track("1", { contract_start: "2026-12-02", product_eta: "2026-12-10", footage_due: "2026-12-20" })], [], "2026-12-11");
    expect(e.map((x) => [x.date, x.kind])).toEqual([["2026-12-02", "contract_start"], ["2026-12-10", "product_eta"], ["2026-12-20", "footage_due"]]);
    expect(e.every((x) => x.source === "tracking" && x.sourceId === "1" && x.month === "2026-12")).toBe(true);
  });

  it("keeps the old calendar's delivered and delivery-derived footage due dates", () => {
    const e = calendarEntries([], [assign("a", { product_delivered_at: "2026-12-03", next_follow_up_at: "2026-12-08", next_follow_up_source: "delivery" })], "2026-12-11");
    expect(e.map((x) => [x.date, x.kind, x.source])).toEqual([["2026-12-03", "delivered", "assignment"], ["2026-12-08", "footage_due", "assignment"]]);
    expect(e[1].late).toBe(true);
  });

  it("skips a manual follow-up date, footage already in, and footage due the tracking table owns", () => {
    expect(calendarEntries([], [assign("m", { next_follow_up_at: "2026-12-08", next_follow_up_source: "manual" })], "2026-12-11")).toEqual([]);
    expect(calendarEntries([], [assign("d", { stage: "footage_delivered", next_follow_up_at: "2026-12-08", next_follow_up_source: "delivery" })], "2026-12-11")).toEqual([]);
    const owned = new Set([pairKey("cr-t", "natural-dog")]);
    const e = calendarEntries([], [assign("t", { product_delivered_at: "2026-12-03", next_follow_up_at: "2026-12-08", next_follow_up_source: "delivery" })], "2026-12-11", owned);
    expect(e.map((x) => x.kind)).toEqual(["delivered"]);
  });

  it("marks footage due late once passed with nothing received, and red", () => {
    const [late] = calendarEntries([track("l", { footage_due: "2026-12-05" })], [], "2026-12-11");
    const [got] = calendarEntries([track("g", { footage_due: "2026-12-05", footage_received: "2026-12-04" })], [], "2026-12-11");
    const [soon] = calendarEntries([track("s", { footage_due: "2026-12-20" })], [], "2026-12-11");
    expect([late.late, got.late, soon.late]).toEqual([true, false, false]);
    expect(got.received).toBe(true);
  });

  it("gives each kind its own color", () => {
    expect(new Set(Object.values(KIND_TONES)).size).toBe(4);
    expect(Object.values(KIND_TONES)).not.toContain(LATE_TONE);
  });

  it("sorts by date then kind, groups by day and counts the month", () => {
    const e = calendarEntries([track("2", { footage_due: "2026-12-20" }), track("1", { contract_start: "2026-12-20", product_eta: "2027-01-02" })], [], "2026-12-11");
    expect(e.map((x) => x.kind)).toEqual(["contract_start", "footage_due", "product_eta"]);
    expect(entriesByDay(e).get("2026-12-20")?.length).toBe(2);
    expect(monthCounts(e, "2026-12")).toEqual({ contract_start: 1, product_eta: 0, delivered: 0, footage_due: 1 });
  });

  it("links a tracking chip to its row on Creators > Tracking and a delivery chip to the creator", () => {
    const [t] = calendarEntries([track("1", { month: "2026-11", footage_due: "2026-12-20" })], [], "2026-12-11");
    expect(entryPath(t, "/builder")).toBe("/builder/talent/tracking?month=2026-11&client=bearaby&row=1");
    const [a] = calendarEntries([], [assign("a", { product_delivered_at: "2026-12-03" })], "2026-12-11");
    expect(entryPath(a, "/employee")).toBe("/employee/creators/cr-a");
  });

  it("loads the whole grid, Sunday before the 1st to Saturday after the last day", () => {
    expect(gridRange("2026-12")).toEqual({ from: "2026-11-29", to: "2027-01-02" });
  });
});

describe("Creator calendar page", () => {
  const ROW = track("r1", { creator_name: "Jamie Rivera", asset_name: "December Asset 3", footage_due: "2026-12-20", contract_start: "2026-12-01" });
  const ROW2 = track("r2", { client_slug: "natural-dog", creator_name: "Sam Lee", product_eta: "2026-12-20" });

  beforeEach(() => {
    selected.slug = "";
    api.loadCreatorCalendar.mockReset();
    loadBrandsAndTeam.mockReset();
    api.loadCreatorCalendar.mockResolvedValue({ tracking: [ROW, ROW2], assignments: [assign("a1", { product_delivered_at: "2026-12-09" })], trackedPairs: new Set() });
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "bearaby", name: "Bearaby", active: true }, { slug: "natural-dog", name: "Natural Dog Company", active: true }], users: [] });
  });

  const renderAt = (q = "?month=2026-12") => render(
    <MemoryRouter initialEntries={[`/x${q}`]}>
      <Routes>
        <Route path="/x" element={<CreatorCalendarPage />} />
        <Route path="/builder/talent/tracking" element={<div data-testid="tracking-landed" />} />
      </Routes>
    </MemoryRouter>,
  );

  it("shows a tracking row with footage due Dec 20 on Dec 20 of December", async () => {
    renderAt();
    const day = await screen.findByTestId("cal-day-2026-12-20");
    expect(api.loadCreatorCalendar).toHaveBeenCalledWith("2026-11-29", "2027-01-02", "");
    expect(screen.getByTestId("calendar-month").textContent).toBe("December 2026");
    const chip = within(day).getByTestId("cal-entry-tracking:r1:footage_due");
    expect(chip.textContent).toContain("Footage due: Jamie Rivera");
    expect(chip.textContent).toContain("Bearaby");
    expect(chip.getAttribute("href")).toBe("/builder/talent/tracking?month=2026-12&client=bearaby&row=r1");
    expect(within(day).getByTestId("cal-entry-tracking:r2:product_eta").className).toContain(KIND_TONES.product_eta);
    expect(within(screen.getByTestId("cal-day-2026-12-01")).getByTestId("cal-entry-tracking:r1:contract_start").textContent).toContain("Contract start");
    expect(within(screen.getByTestId("cal-day-2026-12-09")).getByTestId("cal-entry-assignment:a1:delivered").getAttribute("href")).toBe("/builder/creators/cr-a1");
    expect(screen.getByTestId("legend-footage_due").textContent).toContain("1");
  });

  it("lists a day's items with links to their tracking rows when the day is clicked", async () => {
    renderAt();
    const day = await screen.findByTestId("cal-day-2026-12-20");
    fireEvent.click(within(day).getByRole("button", { name: /2 items/ }));
    const list = await screen.findByTestId("day-list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Footage due: Jamie Rivera")).toBeTruthy();
    expect(within(list).getByText("Product ETA: Sam Lee")).toBeTruthy();
    const links = within(list).getAllByRole("link", { name: "Open tracking row" });
    // Same day: kinds in the order the work happens (product ETA before footage due).
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/builder/talent/tracking?month=2026-12&client=natural-dog&row=r2",
      "/builder/talent/tracking?month=2026-12&client=bearaby&row=r1",
    ]);
    fireEvent.click(links[1]);
    await screen.findByTestId("tracking-landed");
  });

  it("narrows to the client picked at the top", async () => {
    selected.slug = "bearaby";
    api.loadCreatorCalendar.mockResolvedValue({ tracking: [ROW], assignments: [], trackedPairs: new Set() });
    renderAt();
    await screen.findByTestId("cal-entry-tracking:r1:footage_due");
    expect(api.loadCreatorCalendar).toHaveBeenCalledWith("2026-11-29", "2027-01-02", "bearaby");
    expect(screen.queryByTestId("cal-entry-tracking:r2:product_eta")).toBeNull();
  });

  it("moves between months and says plainly when a month is empty", async () => {
    renderAt();
    await screen.findByTestId("cal-day-2026-12-20");
    api.loadCreatorCalendar.mockResolvedValue({ tracking: [], assignments: [], trackedPairs: new Set() });
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() => expect(api.loadCreatorCalendar).toHaveBeenLastCalledWith("2026-12-27", "2027-02-06", ""));
    expect(await screen.findByText(/Nothing dated in January 2027/)).toBeTruthy();
  });

  it("a slow answer for the month left behind does not replace the month now shown", async () => {
    type Data = { tracking: CalendarTrackingRow[]; assignments: CalendarAssignmentRow[]; trackedPairs: Set<string> };
    let answerDecember: (d: Data) => void = () => {};
    api.loadCreatorCalendar.mockImplementation((from: string) =>
      from === "2026-11-29"
        ? new Promise<Data>((res) => { answerDecember = res; })
        : Promise.resolve({ tracking: [], assignments: [], trackedPairs: new Set<string>() }),
    );
    renderAt();
    await waitFor(() => expect(api.loadCreatorCalendar).toHaveBeenCalledWith("2026-11-29", "2027-01-02", ""));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByText(/Nothing dated in January 2027/)).toBeTruthy();
    // December's answer arrives after January's.
    answerDecember({ tracking: [track("late", { footage_due: "2027-01-05", creator_name: "Stale Row" })], assignments: [], trackedPairs: new Set() });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/Stale Row/)).toBeNull();
    expect(screen.getByText(/Nothing dated in January 2027/)).toBeTruthy();
  });

  it("shows a load error with a retry", async () => {
    api.loadCreatorCalendar.mockRejectedValueOnce(new Error("permission denied"));
    renderAt();
    expect(await screen.findByText(/permission denied/)).toBeTruthy();
  });
});
