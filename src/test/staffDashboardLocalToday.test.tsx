/**
 * Staff dashboard pages took "today" from the UTC date (audit 2026-12). On a US evening the UTC
 * date is already tomorrow, so Shipments saved tomorrow as "Delivered today", a snooze skipped a
 * day, today's follow-ups showed as overdue, Call sheets listed today's shoot under Past, and on the
 * last evening of a month the calendars opened on next month. Home already used the browser's
 * calendar (lib/homeData todayIso); these pages now do too. Runs in Los Angeles time at
 * 7:30 pm on Dec 11, which is 03:30 UTC on Dec 12.
 */
process.env.TZ = "America/Los_Angeles";

import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cycleDay, daysOverdue, monthKey, snoozeDate, todayValue } from "@/features/dashboard/model";
import { parseMonth } from "@/features/dashboard/productionModel";
import type { SheetShoot } from "@/features/dashboard/callSheetsModel";

const api = vi.hoisted(() => ({
  loadCallSheets: vi.fn(), createCallSheet: vi.fn(), updateCallSheet: vi.fn(), setCallSheetLocation: vi.fn(), setCallSheetRevoked: vi.fn(), saveTalentLine: vi.fn(), removeTalentLine: vi.fn(),
  saveTalentSection: vi.fn(), addShot: vi.fn(), updateShot: vi.fn(), reorderShots: vi.fn(), removeShot: vi.fn(), saveScript: vi.fn(), loadAssetBrief: vi.fn(),
  addNote: vi.fn(), removeNote: vi.fn(), saveRoleNotes: vi.fn(), setLocationField: vi.fn(),
  generateProps: vi.fn(), addProp: vi.fn(), updateProp: vi.fn(), removeProp: vi.fn(), loadPropOptions: vi.fn(),
  generateGear: vi.fn(), addGear: vi.fn(), updateGear: vi.fn(), removeGear: vi.fn(), markGearReviewed: vi.fn(),
}));
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/dashboard/api", () => ({
  DashboardError: class extends Error {},
  loadBrandsAndTeam: async () => ({ brands: [{ slug: "harbor", name: "Demo Harbor", active: true }], users: [] }),
}));
vi.mock("@/features/dashboard/callSheetsApi", () => api);

import CallSheetsPage from "@/features/dashboard/CallSheetsPage";

/** 7:30 pm Pacific on Thursday Dec 11, 2026. */
const EVENING = new Date("2026-12-12T03:30:00Z");

afterEach(() => vi.useRealTimers());

describe("staff dashboard 'today' is the browser's calendar day", () => {
  it("the test really runs west of UTC, on a different day from UTC", () => {
    expect(EVENING.getDate()).toBe(11);
    expect(EVENING.getUTCDate()).toBe(12);
  });

  it("todayValue is the local date", () => {
    expect(todayValue(EVENING)).toBe("2026-12-11");
  });

  it("a follow-up due today is due today, not one day overdue", () => {
    expect(daysOverdue("2026-12-11", todayValue(EVENING))).toBe(0);
  });

  it("snoozing for 1 or 3 days counts from the local today", () => {
    expect(snoozeDate(todayValue(EVENING), 1)).toBe("2026-12-12");
    expect(snoozeDate(todayValue(EVENING), 3)).toBe("2026-12-14");
    // The arithmetic itself does not drift across a month or year end.
    expect(snoozeDate("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("the cycle day counts the local today", () => {
    expect(cycleDay("2026-12-11", EVENING)).toBe(1);
  });

  it("the default month on the last evening of a month is still that month", () => {
    const lastEvening = new Date("2026-12-01T03:30:00Z"); // 7:30 pm Pacific on Nov 30
    expect(monthKey(lastEvening)).toBe("2026-11");
    expect(parseMonth(null, lastEvening)).toBe("2026-11");
    expect(parseMonth("2026-05", lastEvening)).toBe("2026-05");
  });

  it("Call sheets lists today's shoot as upcoming, not past", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(EVENING);
    const todays: SheetShoot = { id: "today", client_slug: "harbor", shoot_date: "2026-12-11", location: "Studio", location_id: null, notes: null, call_sheets: [] };
    api.loadCallSheets.mockResolvedValue({ shoots: [todays], castings: [], crew: [], locations: new Map() });
    render(
      <MemoryRouter initialEntries={["/employee/call-sheets"]}>
        <Routes><Route path="/employee/call-sheets" element={<CallSheetsPage />} /></Routes>
      </MemoryRouter>,
    );
    // Shown without ticking "Show shoots from the last 60 days", so it is in the upcoming list.
    expect(await screen.findByTestId("call-sheet-shoot-today")).toBeTruthy();
  });
});
