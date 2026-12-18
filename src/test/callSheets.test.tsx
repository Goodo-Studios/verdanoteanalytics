/**
 * Call sheets, staff page (consolidation step 5c): one call sheet per shoot,
 * merged from the old dashboard's call sheet and Goodo OS's per-talent lines.
 *
 * - Upcoming shoots with their call sheet, crew and public link, and the note
 *   that the public page still reads the old dashboard's database.
 * - Make, edit, revoke and restore a call sheet; add, edit and remove talent
 *   lines, all through callSheetsApi.
 * - A talent line whose talent left the shoot is flagged stale.
 * The row rules and functions are in supabase/tests/dashboard_call_sheets_page_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallSheet, SheetShoot, ShootCasting } from "@/features/dashboard/callSheetsModel";

const { FakeDashboardError } = vi.hoisted(() => ({
  FakeDashboardError: class extends Error {
    code?: string;
    constructor(e: { code?: string; message: string }) {
      super(e.message);
      this.code = e.code;
    }
  },
}));
const api = vi.hoisted(() => ({
  loadCallSheets: vi.fn(), createCallSheet: vi.fn(), updateCallSheet: vi.fn(), setCallSheetLocation: vi.fn(), setCallSheetRevoked: vi.fn(), saveTalentLine: vi.fn(), removeTalentLine: vi.fn(),
  saveTalentSection: vi.fn(), addShot: vi.fn(), updateShot: vi.fn(), reorderShots: vi.fn(), removeShot: vi.fn(), saveScript: vi.fn(), loadAssetBrief: vi.fn(),
  addNote: vi.fn(), removeNote: vi.fn(), saveRoleNotes: vi.fn(), setLocationField: vi.fn(),
  generateProps: vi.fn(), addProp: vi.fn(), updateProp: vi.fn(), removeProp: vi.fn(), loadPropOptions: vi.fn(),
  generateGear: vi.fn(), addGear: vi.fn(), updateGear: vi.fn(), removeGear: vi.fn(), markGearReviewed: vi.fn(),
  ensureTalentLink: vi.fn(),
}));
const loadBrandsAndTeam = vi.fn();
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/dashboard/api", () => ({ DashboardError: FakeDashboardError, loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/features/dashboard/callSheetsApi", () => api);

import { answerConfirm } from "@/test/productionConfirm";
import CallSheetsPage from "@/features/dashboard/CallSheetsPage";
import {
  EMPTY_SHEET_FORM,
  EMPTY_SHOT_FORM,
  EMPTY_TALENT_FORM,
  callSheetUrl,
  currentSheet,
  dropShot,
  formToSheetArgs,
  formToShot,
  formToProp,
  formToTalentArgs,
  gotItBy,
  moveShot,
  parsePersonNumber,
  propsStatus,
  shotStarts,
  splitShoots,
  talentLines,
} from "@/features/dashboard/callSheetsModel";

const sheet = (id: string, extra: Partial<CallSheet> = {}): CallSheet => ({
  id, shoot_id: "s1", token: `tok-${id}`, call_time: "08:30:00", wrap_time_estimate: "About 5 PM", general_notes: "Park on the street.", revoked: false,
  location_name: "Loft", location_address: null, entry_instructions: "Side gate", parking_instructions: null, wifi: "Loft net / pass", location_contact: null, nearest_hospital: null,
  created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", call_sheet_crew: [{ crew_member_id: "c1" }], call_sheet_talent_entries: [], ...extra,
});
const shoot = (id: string, date: string, extra: Partial<SheetShoot> = {}): SheetShoot => ({
  id, client_slug: "harbor", shoot_date: date, location: null, location_id: "l1", notes: null, call_sheets: [], ...extra,
});
const cast = (id: string, name: string, shootId: string | null): ShootCasting => ({ id, actor_id: `act-${id}`, shoot_id: shootId, stage: "booked", actors: { name } });

const ENTRY = { actor_assignment_id: "a1", call_time: "09:00:00", wardrobe: "Blue sweater", talent_notes: "Bring sneakers", rate_note: "$400 flat", internal_note: "Second booking", updated_at: "2026-11-02T00:00:00Z" };
const S1 = shoot("s1", "2099-12-04", { call_sheets: [sheet("cs1", { call_sheet_talent_entries: [ENTRY, { ...ENTRY, actor_assignment_id: "a9", rate_note: null, internal_note: null }] })] });
const S2 = shoot("s2", "2099-12-18", { client_slug: "pine", location: "Typed studio", location_id: null });
const OLD = shoot("s0", "2000-01-01");
const CASTINGS = [cast("a1", "Indigo Reyes", "s1"), cast("a2", "Jules Carter", "s1"), cast("a9", "Lane Foster", null)];
const DATA = {
  shoots: [S2, S1, OLD], castings: CASTINGS,
  crew: [{ id: "c1", name: "Demo Shooter", role: "Videographer", active: true }, { id: "c2", name: "Demo Grip", role: "Grip", active: true }],
  locations: new Map([["l1", "Demo Loft"]]),
};

describe("call sheets model", () => {
  it("builds the Verdanote link and picks the live sheet", () => {
    expect(callSheetUrl("abc")).toBe(`${window.location.origin}/call-sheet/abc`);
    const s = shoot("s", "2099-01-01", { call_sheets: [sheet("new", { revoked: true, created_at: "2026-11-05T00:00:00Z" }), sheet("live")] });
    expect(currentSheet(s)?.id).toBe("live");
    expect(currentSheet(shoot("s", "2099-01-01", { call_sheets: [sheet("r", { revoked: true })] }))?.id).toBe("r");
    expect(currentSheet(shoot("s", "2099-01-01"))).toBeNull();
  });

  it("splits upcoming and past shoots", () => {
    const { upcoming, past } = splitShoots([S2, OLD, S1], "2026-11-10");
    expect(upcoming.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(past.map((s) => s.id)).toEqual(["s0"]);
  });

  it("lists a line per confirmed talent and flags lines whose talent left the shoot", () => {
    const lines = talentLines(S1.call_sheets[0], "s1", CASTINGS);
    expect(lines.map((l) => [l.name, !!l.entry, l.stale])).toEqual([
      ["Indigo Reyes", true, false],
      ["Jules Carter", false, false],
      ["Lane Foster", true, true],
    ]);
  });

  it("checks forms before any call", () => {
    expect(formToSheetArgs({ ...EMPTY_SHEET_FORM, crew: ["c1", "c1"], wrap_time_estimate: "  5 PM " })).toEqual({ p_call_time: null, p_wrap_time_estimate: "5 PM", p_general_notes: null, p_crew_member_ids: ["c1"] });
    expect(() => formToSheetArgs({ ...EMPTY_SHEET_FORM, call_time: "9am" })).toThrow(/call time/);
    expect(formToTalentArgs({ ...EMPTY_TALENT_FORM, wardrobe: " Red " })).toMatchObject({ p_wardrobe: "Red", p_rate_note: null, p_call_time: null });
    expect(() => formToTalentArgs({ ...EMPTY_TALENT_FORM, rate_note: "x".repeat(501) })).toThrow(/500/);
    expect(() => formToTalentArgs({ ...EMPTY_TALENT_FORM, internal_note: "x".repeat(1001) })).toThrow(/1000/);
  });
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/employee/call-sheets"]}>
      <Routes><Route path="/employee/call-sheets" element={<CallSheetsPage />} /></Routes>
    </MemoryRouter>,
  );
}

describe("call sheets page", () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    api.loadCallSheets.mockResolvedValue(DATA);
    loadBrandsAndTeam.mockReset();
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "harbor", name: "Demo Harbor", active: true }, { slug: "pine", name: "Demo Pine", active: true }], users: [] });
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows one client's shoots from an Overview link (?only=), and all again on request (US-039)", async () => {
    render(
      <MemoryRouter initialEntries={["/employee/call-sheets?only=pine"]}>
        <Routes><Route path="/employee/call-sheets" element={<CallSheetsPage />} /></Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId("call-sheet-shoot-s2");
    expect(screen.queryByTestId("call-sheet-shoot-s1")).toBeNull();
    expect(screen.getByTestId("only-client").textContent).toContain("Demo Pine");
    fireEvent.click(screen.getByRole("button", { name: "Show all clients" }));
    await screen.findByTestId("call-sheet-shoot-s1");
  });

  it("shows upcoming shoots with the sheet, crew, link and the Verdanote note", async () => {
    renderPage();
    const card = await screen.findByTestId("call-sheet-shoot-s1");
    expect(within(card).getByText("Demo Harbor")).toBeTruthy();
    expect(within(card).getByText("Demo Loft")).toBeTruthy();
    expect(within(card).getByText(/Call 8:30 AM/)).toBeTruthy();
    expect(within(card).getByText(/Demo Shooter \(Videographer\)/)).toBeTruthy();
    expect(within(card).getByText("Open public call sheet").getAttribute("href")).toBe(`${window.location.origin}/call-sheet/tok-cs1`);
    expect(within(card).getByText(/Rate \(staff only\): \$400 flat/)).toBeTruthy();
    expect(within(card).getByText("No longer on this shoot")).toBeTruthy();
    const banner = screen.getByTestId("call-sheets-old-dashboard-note").textContent ?? "";
    expect(banner).toMatch(/Crew and talent open call sheets on Verdanote with no login/);
    expect(banner).toMatch(/name, email, phone/);
    expect(banner).toMatch(/Rate notes and internal notes are staff only/);
    expect(within(screen.getByTestId("call-sheet-shoot-s2")).getByText("No call sheet yet.")).toBeTruthy();
    expect(screen.queryByTestId("call-sheet-shoot-s0")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Show shoots from the last/));
    expect(screen.getByTestId("call-sheet-shoot-s0")).toBeTruthy();
  });

  it("makes a call sheet with crew", async () => {
    api.createCallSheet.mockResolvedValue("new");
    renderPage();
    const card = await screen.findByTestId("call-sheet-shoot-s2");
    fireEvent.click(within(card).getByText("Make a call sheet"));
    fireEvent.change(within(card).getByLabelText("Call time"), { target: { value: "07:00" } });
    fireEvent.click(within(card).getByLabelText(/Demo Grip/));
    fireEvent.change(within(card).getByLabelText("Address"), { target: { value: " 12 Elm St " } });
    fireEvent.change(within(card).getByLabelText("Entry / access"), { target: { value: "Lockbox on the gate" } });
    fireEvent.click(within(card).getByText("Save call sheet"));
    await waitFor(() => expect(api.createCallSheet).toHaveBeenCalledWith("s2", { p_call_time: "07:00", p_wrap_time_estimate: null, p_general_notes: null, p_crew_member_ids: ["c2"] }));
    // The typed location boxes go to the new sheet by id; blank boxes are sent as null so they clear.
    await waitFor(() => expect(api.setCallSheetLocation).toHaveBeenCalledWith("new", {
      p_location_name: null, p_location_address: "12 Elm St", p_entry_instructions: "Lockbox on the gate",
      p_parking_instructions: null, p_wifi: null, p_location_contact: null, p_nearest_hospital: null,
    }));
    expect(await screen.findByText(/Call sheet made for Demo Pine/)).toBeTruthy();
  });

  it("copies a talent email with their assigned brief and invoice link", async () => {
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard }));
    api.ensureTalentLink.mockResolvedValue("tal-token-abc");
    try {
      const asset = { id: "sa1", clickup_task_id: "task1", asset_name: "Studio demo", client_slug: "harbor", position: 0, created_at: "2026-11-01" };
      api.loadCallSheets.mockResolvedValue({
        ...DATA,
        shoots: [{ ...S1, shoot_assets: [asset], call_sheets: [sheet("cs1", {
          location_address: "12 Elm St",
          call_sheet_talent_entries: [{ ...ENTRY, person_number: 2 }],
          call_sheet_talent_assets: [{ actor_assignment_id: "a1", shoot_asset_id: asset.id }],
        })] }],
        briefTokens: new Map([["task1", "brief-token"]]),
      });
      renderPage();
      const line = await screen.findByTestId("talent-line-a1");
      fireEvent.click(within(line).getByRole("button", { name: "Copy email" }));
      await screen.findByText("Email copied.");
      const text = clipboard.writeText.mock.calls[0][0];
      expect(text).toContain("Subject: Demo Harbor shoot details for Dec 4, 2099");
      expect(text).toContain("Call time: 9:00 AM");
      expect(text).toContain("Address: 12 Elm St");
      expect(text).toContain("Wardrobe: Blue sweater");
      expect(text).toContain("Person number: 2");
      expect(text).toContain(`Studio demo: ${window.location.origin}/brief/brief-token`);
      // US-055: talent get their own page, never the whole call sheet (it names crew and other talent).
      expect(text).toContain(`Your page (stays up to date): ${window.location.origin}/talent-page/tal-token-abc`);
      expect(text).not.toContain("/call-sheet/tok-cs1");
      expect(api.ensureTalentLink).toHaveBeenCalledWith("cs1", "a1");
      expect(text).toContain(`Invoice (fill this out after the shoot): ${window.location.origin}/invoice`);
      expect(text).not.toContain("$400 flat");
      expect(text).not.toContain("Second booking");
      const other = await screen.findByTestId("talent-line-a2");
      fireEvent.click(within(other).getByRole("button", { name: "Copy email" }));
      await waitFor(() => expect(clipboard.writeText.mock.calls.length).toBe(2));
      expect(clipboard.writeText.mock.calls[1][0]).toContain("Wardrobe: not set yet");
      expect(clipboard.writeText.mock.calls[1][0]).toContain("Brief links: not set yet");
      await screen.findByText("Email copied.");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("edits and revokes a call sheet", async () => {
    renderPage();
    const card = await screen.findByTestId("call-sheet-shoot-s1");
    fireEvent.click(within(card).getByText("Edit"));
    fireEvent.change(within(card).getByLabelText("Wrap estimate"), { target: { value: "6 PM" } });
    fireEvent.click(within(card).getByText("Save call sheet"));
    await waitFor(() => expect(api.updateCallSheet).toHaveBeenCalledWith("cs1", { p_call_time: "08:30", p_wrap_time_estimate: "6 PM", p_general_notes: "Park on the street.", p_crew_member_ids: ["c1"] }));
    // US-012: on an existing sheet the location boxes save one at a time, so this form leaves them alone.
    expect(api.setCallSheetLocation).not.toHaveBeenCalled();
    fireEvent.click(await within(await screen.findByTestId("call-sheet-shoot-s1")).findByText("Revoke link"));
    await answerConfirm("Revoke");
    await waitFor(() => expect(api.setCallSheetRevoked).toHaveBeenCalledWith("cs1", true));
  });

  it("adds a talent line and removes a stale one", async () => {
    let finishSectionSave!: () => void;
    api.saveTalentSection.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishSectionSave = resolve;
    }));
    renderPage();
    const line = await screen.findByTestId("talent-line-a2");
    fireEvent.click(within(line).getByText("Add line"));
    fireEvent.change(within(line).getByLabelText("Wardrobe"), { target: { value: "Green jacket" } });
    fireEvent.change(within(line).getByLabelText("Rate note"), { target: { value: "$350" } });
    fireEvent.click(within(line).getByText("Save line"));
    await waitFor(() => expect(api.saveTalentLine).toHaveBeenCalledWith("cs1", "a2", { p_call_time: null, p_wardrobe: "Green jacket", p_talent_notes: null, p_rate_note: "$350", p_internal_note: null }));
    const stale = screen.getByTestId("talent-line-a9");
    expect(within(stale).queryByText("Edit line")).toBeNull();
    const remove = within(stale).getByRole("button", { name: "Remove line" });
    expect(remove).toBeDisabled();
    finishSectionSave();
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    await answerConfirm("Remove");
    await waitFor(() => expect(api.removeTalentLine).toHaveBeenCalledWith("cs1", "a9"));
  });

  it("shows the database's refusal", async () => {
    api.saveTalentLine.mockRejectedValue(new FakeDashboardError({ code: "22023", message: "Only talent confirmed onto this shoot can be on its call sheet." }));
    renderPage();
    const line = await screen.findByTestId("talent-line-a1");
    fireEvent.click(within(line).getByText("Edit line"));
    fireEvent.click(within(line).getByText("Save line"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Only talent confirmed onto this shoot/);
  });
});

// ------------------------------------------------------------------ live call sheet (US-009 to US-014)

const ASSETS = [
  { id: "sa1", clickup_task_id: "t1", asset_name: "December Asset 1", client_slug: "harbor", position: 0, created_at: "2026-11-01T00:00:00Z" },
  { id: "sa2", clickup_task_id: "t2", asset_name: "December Asset 2", client_slug: "harbor", position: 1, created_at: "2026-11-01T00:00:00Z" },
];
const shot = (id: string, position: number, extra: Record<string, unknown> = {}) => ({
  id, shoot_asset_id: "sa1", position, description: `Shot ${id}`, est_minutes: 10, got_it: false, got_it_at: null, got_it_by: null, ...extra,
});
const LIVE_SHEET = sheet("cs1", {
  call_sheet_talent_entries: [ENTRY],
  call_sheet_shots: [shot("x2", 1, { got_it: true, got_it_at: "2026-12-01T10:42:00Z", got_it_by: "u-chloe" }), shot("x1", 0), shot("x3", 2, { got_it: true, got_it_at: "2026-12-01T11:00:00Z", got_it_by: null })],
  call_sheet_scripts: [{ shoot_asset_id: "sa2", body: "Hi, I'm Jules.", updated_at: "2026-11-01T00:00:00Z" }],
  call_sheet_notes: [{ id: "n1", body: "Parking moved to the back lot", kind: "change", author: "u-chloe", created_at: "2026-12-01T09:00:00Z" }],
  call_sheet_role_notes: [{ role: "director", notes: "Slow push-ins", updated_at: "2026-11-01T00:00:00Z" }],
  call_sheet_talent_assets: [{ actor_assignment_id: "a1", shoot_asset_id: "sa2" }],
});
const LIVE_DATA = {
  ...DATA,
  shoots: [shoot("s1", "2099-12-04", { call_sheets: [LIVE_SHEET], shoot_assets: ASSETS, shoot_schedule_blocks: [{ start_time: "09:00:00" }] })],
  staffNames: new Map([["u-chloe", "Chloe"]]),
};

describe("live call sheet model", () => {
  it("moves shots up, down and by drag, saving only the places that changed", () => {
    const shots = [shot("a", 0), shot("b", 1), shot("c", 2)];
    expect(moveShot(shots, "c", -1)).toEqual([{ id: "c", position: 1 }, { id: "b", position: 2 }]);
    expect(moveShot(shots, "a", -1)).toEqual([]);
    expect(dropShot(shots, "a", "c")).toEqual([{ id: "b", position: 0 }, { id: "c", position: 1 }, { id: "a", position: 2 }]);
  });
  it("plans each shot's start from the first block, adding each estimate", () => {
    const starts = shotStarts([shot("a", 0, { est_minutes: 15 }), shot("b", 1, { est_minutes: null }), shot("c", 2)], ["13:00:00", "09:00:00"], "07:00:00");
    expect([...starts.values()]).toEqual(["09:00", "09:15", "09:15"]);
    expect([...shotStarts([shot("a", 0)], [], "07:30").values()]).toEqual(["07:30"]);
    expect(shotStarts([shot("a", 0)], [], null).size).toBe(0);
  });
  it("checks a shot, a person number and says who ticked a shot", () => {
    expect(formToShot({ ...EMPTY_SHOT_FORM, description: " Wide " })).toEqual({ shoot_asset_id: null, description: "Wide", est_minutes: null, lens: null, support: null, camera_motion: null });
    expect(() => formToShot({ ...EMPTY_SHOT_FORM, description: "" })).toThrow(/Describe/);
    expect(() => formToShot({ ...EMPTY_SHOT_FORM, description: "x", est_minutes: "1.5" })).toThrow(/whole minutes/);
    expect(parsePersonNumber("")).toBeNull();
    expect(parsePersonNumber(" 2 ")).toBe(2);
    expect(() => parsePersonNumber("100")).toThrow(/1 to 99/);
    const names = new Map([["u1", "Chloe"]]);
    expect(gotItBy({ got_it: true, got_it_at: "t", got_it_by: "u1" }, names, () => "10:42")).toBe("Got it by Chloe, 10:42");
    expect(gotItBy({ got_it: true, got_it_at: "t", got_it_by: null }, names, () => "10:42")).toBe("Got it on the shared link, 10:42");
    expect(gotItBy({ got_it: false, got_it_at: null, got_it_by: null }, names, () => "x")).toBe("");
  });
});

describe("live call sheet on the staff page", () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    api.loadCallSheets.mockResolvedValue(LIVE_DATA);
    loadBrandsAndTeam.mockReset();
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "harbor", name: "Demo Harbor", active: true }], users: [] });
  });

  it("shows the shot list in running order with times, and who ticked each shot", async () => {
    renderPage();
    const list = await screen.findByRole("region", { name: "Shot list" });
    const rows = within(list).getAllByTestId(/^shot-row-/);
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["shot-row-x1", "shot-row-x2", "shot-row-x3"]);
    expect(rows[0].textContent).toContain("9:00 AM");
    expect(rows[1].textContent).toContain("9:10 AM");
    expect(within(list).getByTestId("got-it-by-x2").textContent).toMatch(/Got it by Chloe/);
    expect(within(list).getByTestId("got-it-by-x3").textContent).toMatch(/Got it on the shared link/);
    expect(list.textContent).toContain("2 of 3 got");
  });

  it("adds, reorders, ticks and removes shots", async () => {
    renderPage();
    const list = await screen.findByRole("region", { name: "Shot list" });
    const add = within(list).getByRole("form", { name: "Add a shot" });
    fireEvent.change(within(add).getByLabelText("New shot"), { target: { value: "Close-up of the label" } });
    fireEvent.change(within(add).getByLabelText("Minutes"), { target: { value: "5" } });
    fireEvent.change(within(add).getByLabelText("Asset"), { target: { value: "sa2" } });
    fireEvent.click(within(add).getByText("Add shot"));
    await waitFor(() => expect(api.addShot).toHaveBeenCalledWith("cs1", 3, { shoot_asset_id: "sa2", description: "Close-up of the label", est_minutes: 5, lens: null, support: null, camera_motion: null }));
    fireEvent.click(await within(await screen.findByRole("region", { name: "Shot list" })).findByLabelText("Move up: Shot x3"));
    await waitFor(() => expect(api.reorderShots).toHaveBeenCalledWith([{ id: "x3", position: 1 }, { id: "x2", position: 2 }]));
    fireEvent.click(await screen.findByLabelText("Got it: Shot x1"));
    await waitFor(() => expect(api.updateShot).toHaveBeenCalledWith("x1", { got_it: true }));
    fireEvent.click(within(await screen.findByTestId("shot-row-x1")).getByText("Remove"));
    await answerConfirm("Remove");
    await waitFor(() => expect(api.removeShot).toHaveBeenCalledWith("x1"));
  });

  it("authors technical fields on asset shots and displays saved settings under Camera/gear", async () => {
    const technicalShot = shot("x1", 0, { lens: "25mm", support: "dolly", camera_motion: "push in" });
    api.loadCallSheets.mockResolvedValue({
      ...LIVE_DATA,
      shoots: [shoot("s1", "2099-12-04", {
        call_sheets: [{ ...LIVE_SHEET, call_sheet_shots: [technicalShot, shot("x2", 1)] }],
        shoot_assets: ASSETS,
      })],
    });
    renderPage();
    const gear = await screen.findByRole("region", { name: "Gear checklist" });
    const summary = within(gear).getByRole("list", { name: "Technical shot details" });
    expect(summary.textContent).toContain("1. Shot x1 · Lens 25mm · dolly · push in");
    expect(summary.textContent).not.toContain("Shot x2");

    const row = screen.getByTestId("shot-row-x1");
    fireEvent.click(within(row).getByText("Edit"));
    expect(within(row).getByLabelText("Lens")).toHaveValue("25mm");
    expect(within(row).getByLabelText("Support")).toHaveValue("dolly");
    expect(within(row).getByLabelText("Camera motion")).toHaveValue("push in");
    fireEvent.change(within(row).getByLabelText("Support"), { target: { value: "" } });
    fireEvent.click(within(row).getByText("Save shot"));
    await waitFor(() => expect(api.updateShot).toHaveBeenCalledWith("x1", expect.objectContaining({
      shoot_asset_id: "sa1", lens: "25mm", support: null, camera_motion: "push in",
    })));

    const add = screen.getByRole("form", { name: "Add a shot" });
    fireEvent.change(within(add).getByLabelText("New shot"), { target: { value: "Wide reveal" } });
    fireEvent.change(within(add).getByLabelText("Lens"), { target: { value: " 50mm " } });
    fireEvent.change(within(add).getByLabelText("Support"), { target: { value: "gimbal" } });
    fireEvent.change(within(add).getByLabelText("Camera motion"), { target: { value: "orbit" } });
    fireEvent.click(within(add).getByText("Add shot"));
    await waitFor(() => expect(api.addShot).toHaveBeenCalledWith("cs1", 2, expect.objectContaining({
      shoot_asset_id: "sa1", lens: "50mm", support: "gimbal", camera_motion: "orbit",
    })));
  });

  it("drops a dragged shot where another was", async () => {
    renderPage();
    const from = await screen.findByTestId("shot-row-x1");
    const onto = screen.getByTestId("shot-row-x3");
    fireEvent.dragStart(from);
    fireEvent.dragOver(onto);
    fireEvent.drop(onto);
    await waitFor(() => expect(api.reorderShots).toHaveBeenCalledWith([{ id: "x2", position: 0 }, { id: "x3", position: 1 }, { id: "x1", position: 2 }]));
  });

  it("prefills an empty script from the asset's brief, and saves it", async () => {
    api.loadAssetBrief.mockResolvedValue("## Goal\nMorning routine");
    renderPage();
    const row = await screen.findByTestId("script-sa1");
    fireEvent.click(within(row).getByText("Add script"));
    await waitFor(() => expect(api.loadAssetBrief).toHaveBeenCalledWith("t1"));
    const box = await within(row).findByLabelText("Script: December Asset 1");
    expect((box as HTMLTextAreaElement).value).toBe("## Goal\nMorning routine");
    expect(row.textContent).toContain("Started from the asset's brief");
    fireEvent.change(box, { target: { value: "Line one" } });
    fireEvent.click(within(row).getByText("Save script"));
    await waitFor(() => expect(api.saveScript).toHaveBeenCalledWith("cs1", "sa1", "Line one"));
    // A saved script is not replaced by the brief.
    fireEvent.click(within(screen.getByTestId("script-sa2")).getByText("Edit script"));
    expect((await within(screen.getByTestId("script-sa2")).findByLabelText("Script: December Asset 2") as HTMLTextAreaElement).value).toBe("Hi, I'm Jules.");
    expect(api.loadAssetBrief).toHaveBeenCalledTimes(1);
  });

  it("logs a change and saves role notes", async () => {
    renderPage();
    const notes = await screen.findByRole("region", { name: "Notes and changes" });
    expect(within(notes).getByTestId("note-row-n1").textContent).toMatch(/Change.*Chloe.*Parking moved/);
    fireEvent.change(within(notes).getByLabelText("Kind"), { target: { value: "change" } });
    fireEvent.change(within(notes).getByLabelText("Note"), { target: { value: "Wi-Fi is now Loft5G" } });
    fireEvent.click(within(notes).getByText("Add"));
    await waitFor(() => expect(api.addNote).toHaveBeenCalledWith("cs1", "Wi-Fi is now Loft5G", "change", []));
    const camera = screen.getByTestId("role-camera");
    // The gear checklist has its own panel since US-016.
    expect(screen.getByRole("region", { name: "Gear checklist" }).textContent).toContain("No gear yet");
    fireEvent.change(within(camera).getByLabelText("Camera/gear notes"), { target: { value: " Bring the slider " } });
    fireEvent.click(within(camera).getByText("Save Camera/gear"));
    await waitFor(() => expect(api.saveRoleNotes).toHaveBeenCalledWith("cs1", "camera", "Bring the slider"));
    expect((within(screen.getByTestId("role-director")).getByLabelText("Director notes") as HTMLTextAreaElement).value).toBe("Slow push-ins");
  });

  it("tags a note to multiple linked assets", async () => {
    renderPage();
    const notes = await screen.findByRole("region", { name: "Notes and changes" });
    fireEvent.click(within(notes).getByRole("checkbox", { name: "December Asset 1" }));
    fireEvent.click(within(notes).getByRole("checkbox", { name: "December Asset 2" }));
    fireEvent.change(within(notes).getByLabelText("Note"), { target: { value: "Use the tight takes." } });
    fireEvent.click(within(notes).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.addNote).toHaveBeenCalledWith("cs1", "Use the tight takes.", "note", ["sa1", "sa2"]));
  });

  it("saves one location box on its own (Wi-Fi a day before)", async () => {
    renderPage();
    const box = await screen.findByTestId("location-box-wifi");
    expect(within(box).getByRole("button", { name: "Save Wi-Fi" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(box).getByLabelText("Wi-Fi"), { target: { value: "Loft5G / sunny" } });
    fireEvent.click(within(box).getByRole("button", { name: "Save Wi-Fi" }));
    await waitFor(() => expect(api.setLocationField).toHaveBeenCalledWith("cs1", "wifi", "Loft5G / sunny"));
    expect(api.setLocationField).toHaveBeenCalledTimes(1);
    expect(api.setCallSheetLocation).not.toHaveBeenCalled();
  });

  it("sets a talent person's number and the videos they cover (US-013)", async () => {
    renderPage();
    const line = await screen.findByTestId("talent-line-a1");
    expect(line.textContent).toContain("Videos: December Asset 2");
    fireEvent.click(within(line).getByText("Edit line"));
    fireEvent.change(within(line).getByLabelText(/Person number/), { target: { value: "1" } });
    fireEvent.click(within(line).getByLabelText("December Asset 1"));
    fireEvent.click(within(line).getByText("Save line"));
    await waitFor(() => expect(api.saveTalentSection).toHaveBeenCalledWith("cs1", "a1", 1, [ASSETS[0], ASSETS[1]]));
    expect(api.saveTalentLine).toHaveBeenCalledWith("cs1", "a1", expect.objectContaining({ p_rate_note: "$400 flat", p_internal_note: "Second booking" }));
  });

  it("refuses a bad person number before any call", async () => {
    renderPage();
    const line = await screen.findByTestId("talent-line-a1");
    fireEvent.click(within(line).getByText("Edit line"));
    fireEvent.change(within(line).getByLabelText(/Person number/), { target: { value: "0" } });
    fireEvent.click(within(line).getByText("Save line"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/1 to 99/);
    expect(api.saveTalentLine).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ prop checklist (US-015)

const prop = (id: string, position: number, extra: Record<string, unknown> = {}) => ({
  id, shoot_asset_id: "sa1", item: `Prop ${id}`, quantity: 1, sourcing: null, have_it: false, prop_id: null, origin: "ai", edited: false, position, ...extra,
});

describe("prop checklist model", () => {
  it("is ready only when every prop is checked, and lists what is missing", () => {
    expect(propsStatus([])).toEqual({ ready: false, missing: [] });
    expect(propsStatus([prop("a", 0, { have_it: true }), prop("b", 1, { quantity: 2 })] as never)).toEqual({ ready: false, missing: ["2 x Prop b"] });
    expect(propsStatus([prop("a", 0, { have_it: true })] as never).ready).toBe(true);
    expect(formToProp(" Notepad ", "")).toEqual({ item: "Notepad", quantity: 1 });
    expect(() => formToProp("", "1")).toThrow(/Name the prop/);
    expect(() => formToProp("Pen", "0")).toThrow(/1 to 999/);
  });
});

describe("prop checklist on the staff page", () => {
  const withProps = (props: unknown[]) => ({
    ...LIVE_DATA,
    shoots: [shoot("s1", "2099-12-04", { call_sheets: [{ ...LIVE_SHEET, call_sheet_props: props as never }], shoot_assets: ASSETS })],
  });
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    loadBrandsAndTeam.mockReset();
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "harbor", name: "Demo Harbor", active: true }], users: [] });
    api.loadPropOptions.mockResolvedValue([{ id: "p1", name: "Studio notepad" }]);
  });

  it("drafts props from the briefs", async () => {
    api.loadCallSheets.mockResolvedValue(withProps([]));
    api.generateProps.mockResolvedValue({ items: 7 });
    renderPage();
    const panel = await screen.findByRole("region", { name: "Prop checklist" });
    fireEvent.click(within(panel).getByText("Generate props"));
    await waitFor(() => expect(api.generateProps).toHaveBeenCalledWith("cs1", false));
    expect(await screen.findByText(/Drafted 7 props from the briefs/)).toBeTruthy();
  });

  it("asks before replacing props a person changed", async () => {
    api.loadCallSheets.mockResolvedValue(withProps([prop("a", 0, { edited: true })]));
    api.generateProps.mockResolvedValueOnce({ hasEdits: 1 }).mockResolvedValueOnce({ items: 4 });
    renderPage();
    fireEvent.click(within(await screen.findByRole("region", { name: "Prop checklist" })).getByText("Regenerate props"));
    await answerConfirm("Replace");
    await waitFor(() => expect(api.generateProps).toHaveBeenNthCalledWith(2, "cs1", true));
    expect(await screen.findByText(/Drafted 4 props/)).toBeTruthy();
  });

  it("keeps the list when the replace is cancelled", async () => {
    api.loadCallSheets.mockResolvedValue(withProps([prop("a", 0, { have_it: true })]));
    api.generateProps.mockResolvedValueOnce({ hasEdits: 1 });
    renderPage();
    fireEvent.click(within(await screen.findByRole("region", { name: "Prop checklist" })).getByText("Regenerate props"));
    await answerConfirm("Cancel");
    expect(await screen.findByText("Kept the current prop list.")).toBeTruthy();
    expect(api.generateProps).toHaveBeenCalledTimes(1);
  });

  it("sets sourcing and have it by hand, shows what is missing, adds and deletes", async () => {
    api.loadCallSheets.mockResolvedValue(withProps([prop("a", 0, { have_it: true, sourcing: "shipped_to_studio" }), prop("b", 1)]));
    renderPage();
    const panel = await screen.findByRole("region", { name: "Prop checklist" });
    expect(within(panel).getByTestId("props-ready").textContent).toBe("Do we have everything? Not yet. Missing: Prop b");
    const row = within(panel).getByTestId("prop-row-b");
    fireEvent.change(within(row).getByLabelText("Sourcing for Prop b"), { target: { value: "buy_in_person" } });
    await waitFor(() => expect(api.updateProp).toHaveBeenCalledWith("b", { sourcing: "buy_in_person" }));
    fireEvent.click(within(await screen.findByTestId("prop-row-b")).getByLabelText("Have it: Prop b"));
    await waitFor(() => expect(api.updateProp).toHaveBeenCalledWith("b", { have_it: true }));
    const add = within(await screen.findByRole("region", { name: "Prop checklist" })).getByRole("form", { name: "Add a prop" });
    fireEvent.change(within(add).getByLabelText("New prop"), { target: { value: "Notepad" } });
    fireEvent.change(within(add).getByLabelText("Qty"), { target: { value: "2" } });
    fireEvent.click(within(add).getByText("Add prop"));
    await waitFor(() => expect(api.addProp).toHaveBeenCalledWith("cs1", 2, { item: "Notepad", quantity: 2, shoot_asset_id: null }));
    fireEvent.click(within(await screen.findByTestId("prop-row-a")).getByText("Delete"));
    await answerConfirm("Delete");
    await waitFor(() => expect(api.removeProp).toHaveBeenCalledWith("a"));
  });

  it("is green when every prop is checked", async () => {
    api.loadCallSheets.mockResolvedValue(withProps([prop("a", 0, { have_it: true })]));
    renderPage();
    expect((await screen.findByTestId("props-ready")).textContent).toBe("Do we have everything? Yes, every prop is checked.");
  });
});

// ------------------------------------------------------------------ gear checklist (US-016)

describe("gear checklist on the staff page", () => {
  const gearRow = (id: string, position: number, extra: Record<string, unknown> = {}) => ({ id, item: `Gear ${id}`, quantity: 1, category: "support", packed: false, origin: "ai", edited: false, position, ...extra });
  const withGear = (gear: unknown[], review: unknown = null, shots = LIVE_SHEET.call_sheet_shots) => ({
    ...LIVE_DATA,
    shoots: [shoot("s1", "2099-12-04", { call_sheets: [{ ...LIVE_SHEET, call_sheet_shots: shots, call_sheet_gear: gear as never, call_sheet_gear_reviews: review as never }], shoot_assets: ASSETS })],
  });
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    loadBrandsAndTeam.mockReset();
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "harbor", name: "Demo Harbor", active: true }], users: [] });
  });

  it("drafts gear from the shot list", async () => {
    api.loadCallSheets.mockResolvedValue(withGear([]));
    api.generateGear.mockResolvedValue({ items: 9 });
    renderPage();
    const panel = await screen.findByRole("region", { name: "Gear checklist" });
    expect(panel.textContent).toContain("It drafts itself two days before the shoot");
    fireEvent.click(within(panel).getByText("Generate gear list"));
    await waitFor(() => expect(api.generateGear).toHaveBeenCalledWith("cs1", false));
    expect(await screen.findByText("Drafted 9 gear items from the shot list.")).toBeTruthy();
  });

  it("needs a shot list first", async () => {
    api.loadCallSheets.mockResolvedValue(withGear([], null, []));
    renderPage();
    const panel = await screen.findByRole("region", { name: "Gear checklist" });
    expect(within(panel).getByText("Generate gear list").closest("button")?.hasAttribute("disabled")).toBe(true);
    expect(panel.textContent).toContain("Add the shot list first.");
  });

  it("asks before replacing a reviewed list", async () => {
    api.loadCallSheets.mockResolvedValue(withGear([gearRow("g1", 0)], { reviewed_by: "u-chloe", reviewed_at: "2026-12-01T10:00:00Z" }));
    api.generateGear.mockResolvedValueOnce({ hasEdits: 0, reviewed: true }).mockResolvedValueOnce({ items: 5 });
    renderPage();
    const panel = await screen.findByRole("region", { name: "Gear checklist" });
    expect(within(panel).getByTestId("gear-review").textContent).toMatch(/0 of 1 packed · Reviewed by Chloe/);
    fireEvent.click(within(panel).getByText("Regenerate gear list"));
    await answerConfirm("Replace");
    await waitFor(() => expect(api.generateGear).toHaveBeenNthCalledWith(2, "cs1", true));
  });

  it("packs, edits, adds and removes items, and marks the list reviewed", async () => {
    api.loadCallSheets.mockResolvedValue(withGear([gearRow("g1", 0), gearRow("g2", 1, { item: "Camera batteries (charged)", quantity: 7, category: "power" })]));
    renderPage();
    const panel = await screen.findByRole("region", { name: "Gear checklist" });
    expect(within(panel).getByTestId("gear-review").textContent).toMatch(/Not reviewed yet/);
    expect(within(panel).getByTestId("gear-row-g2").textContent).toContain("7 x Camera batteries (charged)");
    fireEvent.click(within(panel).getByLabelText("Packed: Gear g1"));
    await waitFor(() => expect(api.updateGear).toHaveBeenCalledWith("g1", { packed: true }));
    fireEvent.click(within(await screen.findByTestId("gear-row-g2")).getByText("Edit"));
    fireEvent.change(within(screen.getByTestId("gear-row-g2")).getByLabelText("Qty"), { target: { value: "8" } });
    fireEvent.click(within(screen.getByTestId("gear-row-g2")).getByText("Save gear"));
    await waitFor(() => expect(api.updateGear).toHaveBeenCalledWith("g2", { item: "Camera batteries (charged)", quantity: 8 }));
    const add = within(await screen.findByRole("region", { name: "Gear checklist" })).getByRole("form", { name: "Add gear" });
    fireEvent.change(within(add).getByLabelText("New gear"), { target: { value: "85mm lens" } });
    fireEvent.click(within(add).getByText("Add gear"));
    await waitFor(() => expect(api.addGear).toHaveBeenCalledWith("cs1", 2, { item: "85mm lens", quantity: 1 }));
    fireEvent.click(within(await screen.findByRole("region", { name: "Gear checklist" })).getByText("Mark reviewed"));
    await waitFor(() => expect(api.markGearReviewed).toHaveBeenCalledWith("cs1"));
    fireEvent.click(within(await screen.findByTestId("gear-row-g1")).getByText("Remove"));
    await answerConfirm("Remove");
    await waitFor(() => expect(api.removeGear).toHaveBeenCalledWith("g1"));
  });
});
