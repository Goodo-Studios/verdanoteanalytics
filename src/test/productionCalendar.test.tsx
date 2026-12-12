/**
 * Production calendar, staff page (consolidation step 5c, port of the old
 * dashboard's /production/calendar).
 *
 * - One month of shoots grouped by day, month in the address.
 * - Schedule, edit and delete shoots; confirm and remove talent; add, edit and
 *   delete schedule blocks with talent and crew, all through productionApi.
 * - Forms are checked before any call (client, date, block times).
 * - US-008: a shoot links to the ClickUp assets being shot, from one or more clients; the shoot
 *   dialogs search a client's assets by name, and each linked asset opens its task panel.
 * The row rules and functions are in supabase/tests/dashboard_production_calendar_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Casting, Shoot } from "@/features/dashboard/productionModel";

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
  loadCalendar: vi.fn(), createShoot: vi.fn(), updateShoot: vi.fn(), deleteShoot: vi.fn(), confirmTalent: vi.fn(), unconfirmTalent: vi.fn(),
  createBlock: vi.fn(), updateBlock: vi.fn(), deleteBlock: vi.fn(), searchClientAssets: vi.fn(), setShootAssets: vi.fn(),
}));
const taskLookup = vi.hoisted(() => vi.fn());
const loadBrandsAndTeam = vi.fn();
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/dashboard/api", () => ({ DashboardError: FakeDashboardError, loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/features/dashboard/productionApi", () => api);
vi.mock("@/hooks/useMyWork", () => ({ useTaskByClickupId: (id: string | null) => taskLookup(id) }));
vi.mock("@/features/home/TaskSidePanel", () => ({
  TaskSidePanel: ({ task, onClose }: { task: { title: string } | null; onClose: () => void }) =>
    task ? <div data-testid="task-panel">{task.title}<button type="button" onClick={onClose}>Close panel</button></div> : null,
}));

import { answerConfirm } from "@/test/productionConfirm";
import ProductionCalendarPage from "@/features/dashboard/ProductionCalendarPage";
import { activeClientOptions, addPicked, likePattern, monthGrid, shootToForm, shootsByDay, sortAssets, EMPTY_BLOCK_FORM, EMPTY_SHOOT_FORM, formToBlockArgs, formToShootArgs, formatTime, groupByDate, monthRange, parseMonth, shiftMonth } from "@/features/dashboard/productionModel";

const shoot = (id: string, date: string, extra: Partial<Shoot> = {}): Shoot => ({
  id, client_slug: "harbor", shoot_date: date, location: "Demo Loft", location_id: "l1", notes: null, shoot_schedule_blocks: [], call_sheets: [], ...extra,
});
const S1 = shoot("s1", "2026-12-04", {
  call_sheets: [{ id: "cs1", revoked: false }],
  shoot_schedule_blocks: [
    { id: "b2", label: "Bathroom", start_time: "13:00:00", end_time: "15:00:00", location: null, notes: null, shoot_schedule_block_talent: [], shoot_schedule_block_crew: [{ crew_member_id: "c1" }] },
    { id: "b1", label: "Kitchen", start_time: "09:00:00", end_time: "12:00:00", location: "Kitchen", notes: "Bring the mugs", shoot_schedule_block_talent: [{ actor_assignment_id: "a1" }], shoot_schedule_block_crew: [] },
  ],
});
const S2 = shoot("s2", "2026-12-18", { client_slug: "pine", location: null, location_id: null });
const cast = (id: string, name: string, shootId: string | null, extra: Partial<Casting> = {}): Casting => ({ id, actor_id: `act-${id}`, client_slug: "harbor", stage: "booked", shoot_id: shootId, actors: { name }, ...extra });
const CASTINGS = [cast("a1", "Indigo Reyes", "s1"), cast("a2", "Jules Carter", null, { stage: "shortlisted" }), cast("a3", "Lane Foster", null, { stage: "declined" })];

describe("production calendar model", () => {
  it("handles months", () => {
    expect(parseMonth("2026-12", new Date())).toBe("2026-12");
    expect(parseMonth("2026-13", new Date("2026-11-10T00:00:00Z"))).toBe("2026-11");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  it("groups by day and formats times", () => {
    expect(groupByDate([S2, S1]).map(([d]) => d)).toEqual(["2026-12-04", "2026-12-18"]);
    expect(formatTime("09:05:00")).toBe("9:05 AM");
    expect(formatTime("12:30:00")).toBe("12:30 PM");
    expect(formatTime("00:15:00")).toBe("12:15 AM");
  });

  it("checks shoot and block forms before any call", () => {
    expect(() => formToShootArgs(EMPTY_SHOOT_FORM)).toThrow(/client/);
    expect(() => formToShootArgs({ ...EMPTY_SHOOT_FORM, client_slug: "harbor" })).toThrow(/date/);
    expect(formToShootArgs({ ...EMPTY_SHOOT_FORM, client_slug: "harbor", shoot_date: "2026-12-01", location_id: "l1", location: "ignored" })).toMatchObject({ p_location_id: "l1", p_location: null });
    expect(() => formToBlockArgs(EMPTY_BLOCK_FORM)).toThrow(/label/);
    expect(() => formToBlockArgs({ ...EMPTY_BLOCK_FORM, label: "A", start_time: "10:00" })).toThrow(/both/);
    expect(() => formToBlockArgs({ ...EMPTY_BLOCK_FORM, label: "A", start_time: "22:00", end_time: "01:00" })).toThrow(/past midnight/);
  });
});

describe("shoot assets model (US-008)", () => {
  const A = (id: string, client: string, position: number, name: string | null = `Asset ${id}`) => ({ clickup_task_id: id, client_slug: client, asset_name: name, position });

  it("keeps a shoot's assets in their saved order and carries them into the edit form", () => {
    const s = shoot("s9", "2026-12-15", { shoot_assets: [A("t2", "pine", 1), A("t1", "harbor", 0, null)] });
    expect(sortAssets(s.shoot_assets).map((a) => a.clickup_task_id)).toEqual(["t1", "t2"]);
    expect(sortAssets(undefined)).toEqual([]);
    expect(shootToForm(s).assets).toEqual([
      { clickup_task_id: "t1", client_slug: "harbor", asset_name: "Untitled asset" },
      { clickup_task_id: "t2", client_slug: "pine", asset_name: "Asset t2" },
    ]);
  });

  it("adds a picked asset once and escapes LIKE wildcards in a search", () => {
    const hit = { clickup_task_id: "t1", task_name: "Velvet blanket UGC", client_slug: "harbor", stage: "Brief" };
    const once = addPicked([], hit);
    expect(once).toEqual([{ clickup_task_id: "t1", client_slug: "harbor", asset_name: "Velvet blanket UGC" }]);
    expect(addPicked(once, hit)).toBe(once);
    expect(likePattern(" 50%_off ")).toBe("%50\\%\\_off%");
  });
});

describe("month grid model", () => {
  it("builds whole Sunday-first weeks and marks days outside the month", () => {
    const g = monthGrid("2026-12");
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g.length).toBe(5);
    expect(g[0][0]).toEqual({ date: "2026-11-29", inMonth: false });
    expect(g[0][2]).toEqual({ date: "2026-12-01", inMonth: true });
    expect(g[4][4]).toEqual({ date: "2026-12-31", inMonth: true });
    expect(monthGrid("2027-02").length).toBe(5);
    expect(monthGrid("2026-02").length).toBe(4);
    expect(monthGrid("2026-02")[0][0].date).toBe("2026-02-01");
  });

  it("places shoots on their days and offers only active clients (keeping the selected one)", () => {
    const by = shootsByDay([S1, S2, shoot("s3", "2026-12-04", { client_slug: "pine" })]);
    expect(by.get("2026-12-04")?.map((s) => s.id)).toEqual(["s1", "s3"]);
    expect(by.get("2026-12-05")).toBeUndefined();
    const brands = [{ slug: "a", active: true }, { slug: "b", active: false }, { slug: "c", active: false }];
    expect(activeClientOptions(brands, "").map((b) => b.slug)).toEqual(["a"]);
    expect(activeClientOptions(brands, "c").map((b) => b.slug)).toEqual(["a", "c"]);
  });
});

describe("Production calendar page", () => {
  beforeEach(() => {
    for (const f of [...Object.values(api), loadBrandsAndTeam]) f.mockReset();
    api.loadCalendar.mockResolvedValue({ shoots: [S1, S2], castings: CASTINGS, locations: [{ id: "l1", name: "Demo Loft" }], crew: [{ id: "c1", name: "Rob Lens", role: "Videographer" }] });
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "harbor", name: "Harbor Home", active: true, does_creators: false }, { slug: "pine", name: "Pinecrest", active: true, does_creators: true }], users: [] });
    for (const [k, f] of Object.entries(api)) if (k !== "loadCalendar") f.mockResolvedValue(k === "createShoot" ? "new" : undefined);
    api.searchClientAssets.mockResolvedValue([]);
    taskLookup.mockReset();
    taskLookup.mockImplementation((id: string | null) => ({ data: id ? { id: `os-${id}`, title: `Task ${id}`, clickup_task_id: id } : null, isFetched: !!id }));
  });

  const renderAt = (q = "?month=2026-12&view=list") => render(<MemoryRouter initialEntries={[`/x${q}`]}><Routes><Route path="/x" element={<ProductionCalendarPage />} /></Routes></MemoryRouter>);

  it("lists the month's shoots by day with talent, blocks in time order and call sheet state", async () => {
    renderAt();
    const s1 = await screen.findByTestId("shoot-s1");
    expect(api.loadCalendar).toHaveBeenCalledWith("2026-12-01", "2026-12-31");
    expect(screen.getByTestId("calendar-month").textContent).toBe("December 2026");
    expect(within(s1).getByText("Call sheet made")).toBeTruthy();
    expect(within(s1).getByText("Indigo Reyes").getAttribute("href")).toBe("/employee/actors/act-a1");
    const blocks = within(s1).getAllByTestId(/^block-/).map((b) => b.getAttribute("data-testid"));
    expect(blocks).toEqual(["block-b1", "block-b2"]);
    expect(within(screen.getByTestId("block-b1")).getByText(/Talent: Indigo Reyes/)).toBeTruthy();
    expect(within(screen.getByTestId("block-b2")).getByText(/Crew: Rob Lens/)).toBeTruthy();
    expect(within(screen.getByTestId("shoot-s2")).getByText("No location yet")).toBeTruthy();
  });

  it("offers only the client's open castings to confirm, and confirms and removes talent", async () => {
    renderAt();
    const s1 = await screen.findByTestId("shoot-s1");
    const select = within(s1).getByLabelText("Confirm talent for s1");
    expect(within(select).queryByText(/Lane Foster/)).toBeNull();
    fireEvent.change(select, { target: { value: "a2" } });
    await waitFor(() => expect(api.confirmTalent).toHaveBeenCalledWith("a2", "s1"));
    fireEvent.click(within(screen.getByTestId("shoot-s1")).getByLabelText("Remove Indigo Reyes from the shoot"));
    await waitFor(() => expect(api.unconfirmTalent).toHaveBeenCalledWith("a1"));
  });

  it("schedules a shoot and refuses a missing date first", async () => {
    renderAt();
    await screen.findByTestId("shoot-s1");
    fireEvent.click(screen.getByText("New shoot"));
    fireEvent.change(screen.getByLabelText("Shoot client"), { target: { value: "harbor" } });
    fireEvent.click(screen.getByText("Save shoot"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/date/);
    fireEvent.change(screen.getByLabelText("Shoot date"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("Shoot location"), { target: { value: "l1" } });
    fireEvent.click(screen.getByText("Save shoot"));
    await waitFor(() => expect(api.createShoot).toHaveBeenCalledWith({ p_client_slug: "harbor", p_shoot_date: "2026-12-20", p_location_id: "l1", p_location: null, p_notes: null }));
  });

  it("adds a block with talent and crew, and refuses one that ends before it starts", async () => {
    renderAt();
    const s1 = await screen.findByTestId("shoot-s1");
    fireEvent.click(within(s1).getByText("Add block"));
    fireEvent.change(screen.getByLabelText("Block label"), { target: { value: "Living room" } });
    fireEvent.change(screen.getByLabelText("Block start"), { target: { value: "16:00" } });
    fireEvent.change(screen.getByLabelText("Block end"), { target: { value: "15:00" } });
    fireEvent.click(screen.getByText("Save block"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/end after it starts/);
    fireEvent.change(screen.getByLabelText("Block end"), { target: { value: "17:30" } });
    const form = screen.getByRole("form", { name: "Schedule block" });
    fireEvent.click(within(form).getByLabelText("Indigo Reyes"));
    fireEvent.click(within(form).getByLabelText("Rob Lens"));
    fireEvent.click(screen.getByText("Save block"));
    await waitFor(() => expect(api.createBlock).toHaveBeenCalledWith("s1", expect.objectContaining({ p_label: "Living room", p_start_time: "16:00", p_end_time: "17:30", p_actor_assignment_ids: ["a1"], p_crew_member_ids: ["c1"] })));
  });

  it("deletes a shoot after a confirm and shows the database's refusal", async () => {
    api.deleteShoot.mockRejectedValue(new FakeDashboardError({ code: "P0001", message: "This shoot still has 1 confirmed actor(s) - remove them before deleting it." }));
    renderAt();
    fireEvent.click(within(await screen.findByTestId("shoot-s1")).getByText("Delete shoot"));
    await answerConfirm("Delete");
    expect((await screen.findByRole("alert")).textContent).toMatch(/confirmed actor/);
  });

  it("moves between months through the address", async () => {
    renderAt();
    await screen.findByTestId("shoot-s1");
    fireEvent.click(screen.getByText("Next month"));
    await waitFor(() => expect(api.loadCalendar).toHaveBeenLastCalledWith("2027-01-01", "2027-01-31"));
  });

  it("shows shoots on their days in the month view and has no sibling-tab links", async () => {
    renderAt("?month=2026-12");
    await screen.findByTestId("month-grid");
    expect(within(screen.getByTestId("day-2026-12-04")).getByTestId("chip-s1").textContent).toBe("Harbor Home");
    expect(within(screen.getByTestId("day-2026-12-18")).getByTestId("chip-s2").textContent).toBe("Pinecrest");
    expect(within(screen.getByTestId("day-2026-12-05")).queryByTestId(/^chip-/)).toBeNull();
    expect(screen.queryByText("Call sheets")).toBeNull();
    expect(screen.queryByText("Locations")).toBeNull();
    expect(screen.queryByText("Crew")).toBeNull();
    fireEvent.click(within(screen.getByTestId("day-2026-12-04")).getByTestId("chip-s1"));
    expect(await screen.findByTestId("shoot-s1")).toBeTruthy();
    expect(screen.queryByTestId("shoot-s2")).toBeNull();
  });

  it("moves between months in the month view and toggles to the list", async () => {
    renderAt("?month=2026-12");
    await screen.findByTestId("month-grid");
    fireEvent.click(screen.getByText("Next month"));
    await waitFor(() => expect(api.loadCalendar).toHaveBeenLastCalledWith("2027-01-01", "2027-01-31"));
    expect(screen.getByTestId("calendar-month").textContent).toBe("January 2027");
    fireEvent.click(screen.getByText("Previous month"));
    await waitFor(() => expect(api.loadCalendar).toHaveBeenLastCalledWith("2026-12-01", "2026-12-31"));
    fireEvent.click(screen.getByText("List"));
    expect(await screen.findByTestId("shoot-s1")).toBeTruthy();
    expect(screen.queryByTestId("month-grid")).toBeNull();
  });

  it("creates a shoot from a day with the date prefilled", async () => {
    renderAt("?month=2026-12");
    await screen.findByTestId("month-grid");
    fireEvent.click(within(screen.getByTestId("day-2026-12-09")).getByText("+"));
    expect((screen.getByLabelText("Shoot date") as HTMLInputElement).value).toBe("2026-12-09");
    fireEvent.change(screen.getByLabelText("Shoot client"), { target: { value: "pine" } });
    fireEvent.change(screen.getByLabelText("Typed location"), { target: { value: "Studio B" } });
    fireEvent.change(screen.getByLabelText("Shoot notes"), { target: { value: "Bring props" } });
    fireEvent.click(screen.getByText("Save shoot"));
    await waitFor(() => expect(api.createShoot).toHaveBeenCalledWith({ p_client_slug: "pine", p_shoot_date: "2026-12-09", p_location_id: null, p_location: "Studio B", p_notes: "Bring props" }));
  });

  it("offers only active clients in the shoot form", async () => {
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "harbor", name: "Harbor Home", active: true }, { slug: "old", name: "Old Client", active: false }], users: [] });
    renderAt("?month=2026-12");
    await screen.findByTestId("month-grid");
    fireEvent.click(screen.getByText("New shoot"));
    const select = screen.getByLabelText("Shoot client");
    expect(within(select).queryByText("Old Client")).toBeNull();
    expect(within(select).getByText("Harbor Home")).toBeTruthy();
  });
});

describe("Production calendar: shoots linked to assets (US-008)", () => {
  const BRANDS = [
    { slug: "bearaby", name: "Bearaby", active: true },
    { slug: "natural-dog-company", name: "Natural Dog Company", active: true },
  ];
  const DEC15 = shoot("s15", "2026-12-15", {
    client_slug: "bearaby",
    shoot_assets: [
      { clickup_task_id: "cu-ndc", client_slug: "natural-dog-company", asset_name: "Skin soother demo", position: 2 },
      { clickup_task_id: "cu-b1", client_slug: "bearaby", asset_name: "Napper unboxing", position: 0 },
      { clickup_task_id: "cu-b2", client_slug: "bearaby", asset_name: "Weighted blanket morning", position: 1 },
    ],
  });

  beforeEach(() => {
    for (const f of [...Object.values(api), loadBrandsAndTeam]) f.mockReset();
    api.loadCalendar.mockResolvedValue({ shoots: [DEC15], castings: [], locations: [], crew: [] });
    loadBrandsAndTeam.mockResolvedValue({ brands: BRANDS, users: [] });
    for (const [k, f] of Object.entries(api)) if (k !== "loadCalendar") f.mockResolvedValue(k === "createShoot" ? "new-shoot" : undefined);
    api.searchClientAssets.mockImplementation(async (client: string, q: string) => {
      const all = client === "bearaby"
        ? [{ clickup_task_id: "cu-b1", task_name: "Napper unboxing", client_slug: "bearaby", stage: "Brief" }, { clickup_task_id: "cu-b3", task_name: "Cooling blanket hook test", client_slug: "bearaby", stage: "Pre-production" }]
        : [{ clickup_task_id: "cu-ndc", task_name: "Skin soother demo", client_slug: "natural-dog-company", stage: "Brief" }];
      return all.filter((a) => a.task_name.toLowerCase().includes(q.trim().toLowerCase()));
    });
    taskLookup.mockReset();
    taskLookup.mockImplementation((id: string | null) => ({ data: id ? { id: `os-${id}`, title: `Task ${id}`, clickup_task_id: id } : null, isFetched: !!id }));
  });

  const renderAt = () => render(<MemoryRouter initialEntries={["/x?month=2026-12&view=list"]}><Routes><Route path="/x" element={<ProductionCalendarPage />} /></Routes></MemoryRouter>);

  it("shows all three assets with their client on the Dec 15 shoot, and each opens its asset", async () => {
    renderAt();
    const list = await screen.findByTestId("shoot-assets-s15");
    expect(within(list).getAllByTestId(/^shoot-asset-/).map((e) => e.getAttribute("data-testid"))).toEqual(["shoot-asset-cu-b1", "shoot-asset-cu-b2", "shoot-asset-cu-ndc"]);
    await waitFor(() => expect(within(screen.getByTestId("shoot-asset-cu-ndc")).getByText("(Natural Dog Company)")).toBeTruthy());
    expect(within(screen.getByTestId("shoot-asset-cu-b1")).getByText("(Bearaby)")).toBeTruthy();
    for (const id of ["cu-b1", "cu-b2", "cu-ndc"]) {
      fireEvent.click(within(screen.getByTestId(`shoot-asset-${id}`)).getByRole("button"));
      expect((await screen.findByTestId("task-panel")).textContent).toContain(`Task ${id}`);
      expect(taskLookup).toHaveBeenLastCalledWith(id);
      fireEvent.click(screen.getByText("Close panel"));
      await waitFor(() => expect(screen.queryByTestId("task-panel")).toBeNull());
    }
  });

  it("falls back to the ClickUp page when the app has no task row for the asset", async () => {
    taskLookup.mockImplementation((id: string | null) => ({ data: null, isFetched: !!id }));
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    renderAt();
    fireEvent.click(within(await screen.findByTestId("shoot-asset-cu-b2")).getByRole("button"));
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://app.clickup.com/t/cu-b2", "_blank", "noopener,noreferrer"));
    open.mockRestore();
  });

  it("schedules a shoot with assets from two clients, searched by name", async () => {
    renderAt();
    await screen.findByTestId("shoot-s15");
    fireEvent.click(screen.getByText("New shoot"));
    fireEvent.change(screen.getByLabelText("Shoot client"), { target: { value: "bearaby" } });
    fireEvent.change(screen.getByLabelText("Shoot date"), { target: { value: "2026-12-15" } });
    fireEvent.change(screen.getByLabelText("Search assets"), { target: { value: "cooling" } });
    await waitFor(() => expect(api.searchClientAssets).toHaveBeenLastCalledWith("bearaby", "cooling"));
    fireEvent.click(await screen.findByLabelText("Add Cooling blanket hook test"));
    fireEvent.change(screen.getByLabelText("Asset client"), { target: { value: "natural-dog-company" } });
    fireEvent.change(screen.getByLabelText("Search assets"), { target: { value: "" } });
    fireEvent.click(await screen.findByLabelText("Add Skin soother demo"));
    const picked = within(screen.getByRole("list", { name: "Linked assets" }));
    expect(picked.getByTestId("picked-cu-ndc").textContent).toContain("Natural Dog Company");
    fireEvent.click(screen.getByText("Save shoot"));
    await waitFor(() => expect(api.setShootAssets).toHaveBeenCalledWith("new-shoot", [
      { clickup_task_id: "cu-b3", client_slug: "bearaby", asset_name: "Cooling blanket hook test" },
      { clickup_task_id: "cu-ndc", client_slug: "natural-dog-company", asset_name: "Skin soother demo" },
    ]));
    expect(api.createShoot).toHaveBeenCalledWith(expect.objectContaining({ p_client_slug: "bearaby", p_shoot_date: "2026-12-15" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/with 2 assets/);
  });

  it("removes an asset from a shoot by saving the shorter list, and leaves an unchanged list alone", async () => {
    renderAt();
    fireEvent.click(within(await screen.findByTestId("shoot-s15")).getByText("Edit shoot"));
    fireEvent.click(screen.getByText("Save shoot"));
    await waitFor(() => expect(api.updateShoot).toHaveBeenCalledTimes(1));
    expect(api.setShootAssets).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByTestId("shoot-s15")).getByText("Edit shoot"));
    fireEvent.click(screen.getByLabelText("Remove Weighted blanket morning from the shoot"));
    fireEvent.click(screen.getByText("Save shoot"));
    await waitFor(() => expect(api.setShootAssets).toHaveBeenCalledWith("s15", [
      { clickup_task_id: "cu-b1", client_slug: "bearaby", asset_name: "Napper unboxing" },
      { clickup_task_id: "cu-ndc", client_slug: "natural-dog-company", asset_name: "Skin soother demo" },
    ]));
  });

  it("does not offer an asset that is already linked", async () => {
    renderAt();
    fireEvent.click(within(await screen.findByTestId("shoot-s15")).getByText("Edit shoot"));
    await waitFor(() => expect(api.searchClientAssets).toHaveBeenCalledWith("bearaby", ""));
    expect(await screen.findByLabelText("Add Cooling blanket hook test")).toBeTruthy();
    expect(screen.queryByLabelText("Add Napper unboxing")).toBeNull();
  });
});
