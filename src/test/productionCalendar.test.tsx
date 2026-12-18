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
 * - US-031: the shoot form and the shoot card warn about actors already booked
 *   on that date with another client, and any roster actor is cast onto a
 *   shoot in one step (cast_actor_onto_shoot).
 * - US-035: the Day view puts one day's schedule blocks on a time grid.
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
  markFootageUploaded: vi.fn(),
  createBlock: vi.fn(), updateBlock: vi.fn(), deleteBlock: vi.fn(), searchClientAssets: vi.fn(), setShootAssets: vi.fn(), loadBookingsOn: vi.fn(), searchActors: vi.fn(), castActorOntoShoot: vi.fn(),
}));
const taskLookup = vi.hoisted(() => vi.fn());
const loadBrandsAndTeam = vi.fn();
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/dashboard/api", () => ({ DashboardError: FakeDashboardError, loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/features/dashboard/productionApi", () => api);
vi.mock("@/hooks/useMyWork", () => ({ useTaskByClickupId: (id: string | null) => taskLookup(id) }));
// US-023: the current ClickUp status of each linked asset.
const assetStatusIds = vi.hoisted(() => ({ last: [] as string[], refetch: vi.fn() }));
vi.mock("@/hooks/useTaskStatuses", () => ({
  useAssetStatuses: (ids: string[]) => {
    assetStatusIds.last = ids;
    return { data: new Map([["cu-b1", { clickupTaskId: "cu-b1", status: "shooting client", name: "Shooting Client", color: "#f8ae00", stuck: false }]]), refetch: assetStatusIds.refetch };
  },
}));
const footageLogs = vi.hoisted(() => ({ rows: new Map<string, unknown[]>(), refetch: vi.fn() }));
vi.mock("@/hooks/useShootFootageLog", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useShootFootageLog")>()),
  useShootFootageLogs: () => ({ data: footageLogs.rows, refetch: footageLogs.refetch }),
}));
vi.mock("@/features/home/TaskSidePanel", () => ({
  TaskSidePanel: ({ task, onClose }: { task: { title: string } | null; onClose: () => void }) =>
    task ? <div data-testid="task-panel">{task.title}<button type="button" onClick={onClose}>Close panel</button></div> : null,
}));

import { answerConfirm } from "@/test/productionConfirm";
import ProductionCalendarPage from "@/features/dashboard/ProductionCalendarPage";
import { activeClientOptions, addPicked, bookingsFromCalendar, busyOnDate, dayHours, likePattern, monthGrid, parseDay, shiftDay, shootToForm, shootsByDay, sortAssets, EMPTY_BLOCK_FORM, EMPTY_SHOOT_FORM, formToBlockArgs, formToShootArgs, formatTime, groupByDate, monthRange, parseMonth, shiftMonth, type Booking } from "@/features/dashboard/productionModel";

const shoot = (id: string, date: string, extra: Partial<Shoot> = {}): Shoot => ({
  id, client_slug: "harbor", shoot_date: date, updated_at: "2026-12-12T10:00:00Z", location: "Demo Loft", location_id: "l1", notes: null, shoot_schedule_blocks: [], call_sheets: [], ...extra,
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

const booking = (actor: string, client: string, shootId: string, date: string): Booking => ({ assignment_id: `as-${actor}-${shootId}`, actor_id: actor, actor_name: actor, client_slug: client, shoot_id: shootId, shoot_date: date });

describe("who is free on a date (US-031)", () => {
  it("flags actors booked on another shoot that date, never the shoot itself", () => {
    const list = [booking("sam", "bearaby", "sb", "2026-12-15"), booking("kim", "smokeshow", "ss", "2026-12-15"), booking("lee", "bearaby", "sx", "2026-12-16")];
    expect([...busyOnDate(list, "2026-12-15").keys()]).toEqual(["sam", "kim"]);
    expect([...busyOnDate(list, "2026-12-15", "ss").keys()]).toEqual(["sam"]);
    expect(busyOnDate(list, "2026-12-15").get("sam")?.client_slug).toBe("bearaby");
    expect(busyOnDate(list, "").size).toBe(0);
  });

  it("builds bookings from a loaded month: only castings confirmed onto one of its shoots", () => {
    const b = bookingsFromCalendar([S1, S2], [cast("a1", "Indigo Reyes", "s1"), cast("a2", "Jules Carter", null), cast("a9", "Elsewhere", "s-other-month")]);
    expect(b).toEqual([{ assignment_id: "a1", actor_id: "act-a1", actor_name: "Indigo Reyes", client_slug: "harbor", shoot_id: "s1", shoot_date: "2026-12-04" }]);
  });
});

describe("day view model (US-035)", () => {
  it("parses and moves days", () => {
    expect(parseDay("2026-12-15")).toBe("2026-12-15");
    expect(parseDay("2026-02-30")).toBeNull();
    expect(parseDay("tomorrow")).toBeNull();
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("covers 7 AM to 7 PM and stretches to fit early and late blocks", () => {
    expect(dayHours([S2])).toEqual({ startHour: 7, endHour: 19 });
    expect(dayHours([shoot("e", "2026-12-04", { shoot_schedule_blocks: [{ ...S1.shoot_schedule_blocks[0], start_time: "05:30:00", end_time: "21:15:00" }] })])).toEqual({ startHour: 5, endHour: 22 });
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
    api.loadBookingsOn.mockResolvedValue([]);
    api.searchActors.mockResolvedValue([]);
  });

  const renderAt = (q = "?month=2026-12&view=list") => render(<MemoryRouter initialEntries={[`/x${q}`]}><Routes><Route path="/x" element={<ProductionCalendarPage />} /></Routes></MemoryRouter>);

  it("shows one client's shoots (and shoots carrying its assets) from an Overview link, and all again on request (US-039)", async () => {
    const S3 = shoot("s3", "2026-12-20", { shoot_assets: [{ clickup_task_id: "cu-p", client_slug: "pine", asset_name: "Pine asset", position: 0 }] });
    api.loadCalendar.mockResolvedValue({ shoots: [S1, S2, S3], castings: CASTINGS, locations: [], crew: [] });
    renderAt("?month=2026-12&view=list&only=pine");
    await screen.findByTestId("shoot-s2");
    expect(screen.getByTestId("shoot-s3")).toBeTruthy();
    expect(screen.queryByTestId("shoot-s1")).toBeNull();
    expect(screen.getByTestId("only-client").textContent).toContain("Pinecrest");
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() => expect(api.loadCalendar).toHaveBeenLastCalledWith("2027-01-01", "2027-01-31"));
    expect(screen.getByTestId("only-client")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all clients" }));
    await waitFor(() => expect(screen.queryByTestId("only-client")).toBeNull());
  });

  it("a slow answer for the month left behind does not replace the month now shown", async () => {
    type Data = { shoots: Shoot[]; castings: Casting[]; locations: { id: string; name: string }[]; crew: { id: string; name: string; role: string }[] };
    let answerDecember: (d: Data) => void = () => {};
    const JAN = shoot("jan", "2027-01-08");
    api.loadCalendar.mockImplementation((from: string) =>
      from === "2026-12-01"
        ? new Promise<Data>((res) => { answerDecember = res; })
        : Promise.resolve({ shoots: [JAN], castings: [], locations: [], crew: [] }),
    );
    renderAt();
    await waitFor(() => expect(api.loadCalendar).toHaveBeenCalledWith("2026-12-01", "2026-12-31"));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await screen.findByTestId("shoot-jan");
    // December's answer arrives after January's.
    answerDecember({ shoots: [S1, S2], castings: CASTINGS, locations: [], crew: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId("shoot-s1")).toBeNull();
    expect(screen.getByTestId("shoot-jan")).toBeTruthy();
  });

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
    let resolveConfirmation!: () => void;
    api.confirmTalent.mockImplementationOnce(() => new Promise<void>((resolve) => {
      resolveConfirmation = resolve;
    }));
    renderAt();
    const s1 = await screen.findByTestId("shoot-s1");
    const select = within(s1).getByLabelText("Confirm talent for s1");
    expect(within(select).queryByText(/Lane Foster/)).toBeNull();
    fireEvent.change(select, { target: { value: "a2" } });
    await waitFor(() => expect(api.confirmTalent).toHaveBeenCalledWith("a2", "s1"));
    const remove = within(screen.getByTestId("shoot-s1")).getByRole("button", { name: "Remove Indigo Reyes from the shoot" });
    expect(remove).toBeDisabled();
    resolveConfirmation();
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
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
    expect(screen.queryByLabelText("Shoot location")).toBeNull();
    fireEvent.change(screen.getByLabelText("Typed location"), { target: { value: "Studio West" } });
    fireEvent.click(screen.getByText("Save shoot"));
    await waitFor(() => expect(api.createShoot).toHaveBeenCalledWith({ p_client_slug: "harbor", p_shoot_date: "2026-12-20", p_location_id: null, p_location: "Studio West", p_notes: null }));
  });

  it("keeps an existing linked Locations row when editing other shoot details", async () => {
    api.loadCalendar.mockResolvedValue({
      shoots: [{ ...S1, location: null }],
      castings: CASTINGS,
      locations: [{ id: "l1", name: "Demo Loft" }],
      crew: [],
    });
    renderAt();
    const card = await screen.findByTestId("shoot-s1");
    expect(within(card).getByText("Demo Loft")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Edit shoot" }));
    const editor = within(card).getByRole("form", { name: "Edit shoot" });
    expect(within(editor).getByText("Linked location: Demo Loft")).toBeTruthy();
    fireEvent.change(within(editor).getByLabelText("Shoot notes"), { target: { value: "Use the side door" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save shoot" }));
    await waitFor(() => expect(api.updateShoot).toHaveBeenCalledWith("s1", expect.objectContaining({
      p_location_id: "l1", p_location: null, p_notes: "Use the side door",
    })));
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

  it("warns that an actor confirmed with Bearaby on Dec 15 is booked when scheduling a Smokeshow shoot that day", async () => {
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "bearaby", name: "Bearaby", active: true }, { slug: "smokeshow", name: "Smokeshow", active: true }], users: [] });
    api.loadBookingsOn.mockImplementation(async (d: string) => (d === "2026-12-15" ? [booking("act-sam", "bearaby", "sb", "2026-12-15")].map((b) => ({ ...b, actor_name: "Sam Ortiz" })) : []));
    renderAt("?month=2026-12");
    await screen.findByTestId("month-grid");
    fireEvent.click(screen.getByText("New shoot"));
    fireEvent.change(screen.getByLabelText("Shoot client"), { target: { value: "smokeshow" } });
    fireEvent.change(screen.getByLabelText("Shoot date"), { target: { value: "2026-12-15" } });
    expect((await screen.findByTestId("booked-that-day")).textContent).toMatch(/Already booked that day: Sam Ortiz \(Bearaby\)/);
    fireEvent.change(screen.getByLabelText("Shoot date"), { target: { value: "2026-12-16" } });
    await waitFor(() => expect(screen.queryByTestId("booked-that-day")).toBeNull());
    fireEvent.change(screen.getByLabelText("Shoot date"), { target: { value: "2026-12-15" } });
    await screen.findByTestId("booked-that-day");
    fireEvent.click(screen.getByText("Save shoot"));
    await waitFor(() => expect(api.createShoot).toHaveBeenCalledWith(expect.objectContaining({ p_client_slug: "smokeshow", p_shoot_date: "2026-12-15" })));
  });

  it("flags the double-booking on the shoot card and casts a roster actor onto the shoot in one step", async () => {
    loadBrandsAndTeam.mockResolvedValue({ brands: [{ slug: "bearaby", name: "Bearaby", active: true }, { slug: "smokeshow", name: "Smokeshow", active: true }], users: [] });
    const SB = shoot("sb", "2026-12-15", { client_slug: "bearaby" });
    const SS = shoot("ss", "2026-12-15", { client_slug: "smokeshow" });
    api.loadCalendar.mockResolvedValue({
      shoots: [SB, SS],
      castings: [cast("cb", "Sam Ortiz", "sb", { actor_id: "act-sam", client_slug: "bearaby" }), cast("cs", "Sam Ortiz", null, { actor_id: "act-sam", client_slug: "smokeshow", stage: "shortlisted" })],
      locations: [], crew: [],
    });
    api.searchActors.mockResolvedValue([{ id: "act-sam", name: "Sam Ortiz", do_not_use_again: false }, { id: "act-new", name: "Sam Newman", do_not_use_again: false }]);
    renderAt();
    const card = await screen.findByTestId("shoot-ss");
    expect(within(within(card).getByLabelText("Confirm talent for ss")).getByText(/Sam Ortiz \(shortlisted\), booked with Bearaby that day/)).toBeTruthy();
    fireEvent.change(within(card).getByLabelText("Cast onto shoot ss"), { target: { value: "Sam" } });
    const list = await within(card).findByRole("list", { name: "Actors to cast onto shoot ss" });
    expect(list.textContent).toMatch(/Sam Ortiz is already booked with Bearaby that day\./);
    fireEvent.click(within(list).getByText("Cast Sam Newman"));
    await waitFor(() => expect(api.castActorOntoShoot).toHaveBeenCalledWith("act-new", "ss"));
    expect((await screen.findByRole("status")).textContent).toMatch(/Sam Newman cast onto the Smokeshow shoot/);
  });

  it("shows the database's refusal of a duplicate cast", async () => {
    api.searchActors.mockResolvedValue([{ id: "act-a2", name: "Jules Carter", do_not_use_again: false }]);
    api.castActorOntoShoot.mockRejectedValue(new FakeDashboardError({ code: "23505", message: "This actor is already confirmed on this shoot." }));
    renderAt();
    const card = await screen.findByTestId("shoot-s1");
    fireEvent.change(within(card).getByLabelText("Cast onto shoot s1"), { target: { value: "Jul" } });
    fireEvent.click(await within(card).findByText("Cast Jules Carter"));
    expect((await screen.findByRole("alert")).textContent).toBe("This actor is already confirmed on this shoot.");
  });

  it("shows a shoot's three blocks in time order on the Day view and moves between days", async () => {
    const block = (id: string, label: string, start: string, end: string) => ({ id, label, start_time: start, end_time: end, location: null, notes: null, shoot_schedule_block_talent: [], shoot_schedule_block_crew: [] });
    const S3 = shoot("s3", "2026-12-04", { shoot_schedule_blocks: [block("x3", "Wrap shots", "15:00:00", "16:30:00"), block("x1", "Setup", "08:00:00", "09:00:00"), block("x2", "Kitchen", "09:30:00", "12:00:00")] });
    api.loadCalendar.mockResolvedValue({ shoots: [S3, S2], castings: [], locations: [], crew: [] });
    renderAt("?view=day&day=2026-12-04");
    const grid = await screen.findByTestId("day-grid");
    expect(api.loadCalendar).toHaveBeenCalledWith("2026-12-01", "2026-12-31");
    expect(within(grid).getAllByTestId(/^day-block-/).map((b) => b.getAttribute("data-testid"))).toEqual(["day-block-x1", "day-block-x2", "day-block-x3"]);
    expect(within(grid).getByTestId("day-block-x1").textContent).toMatch(/Setup8:00 AM to 9:00 AM/);
    expect(screen.getByTestId("shoot-s3")).toBeTruthy();
    expect(screen.queryByTestId("shoot-s2")).toBeNull();
    fireEvent.click(screen.getByText("Next day"));
    expect(await screen.findByText(/No shoots on/)).toBeTruthy();
    expect(screen.queryByTestId("day-grid")).toBeNull();
  });

  it("opens the Day view from a day on the month grid", async () => {
    renderAt("?month=2026-12");
    await screen.findByTestId("month-grid");
    fireEvent.click(within(screen.getByTestId("day-2026-12-04")).getByText("Day"));
    const grid = await screen.findByTestId("day-grid");
    expect(within(grid).getAllByTestId(/^day-block-/).map((b) => b.getAttribute("data-testid"))).toEqual(["day-block-b1", "day-block-b2"]);
    expect(screen.getByRole("button", { name: "Day", pressed: true })).toBeTruthy();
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
    api.loadBookingsOn.mockResolvedValue([]);
    api.searchActors.mockResolvedValue([]);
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

  it("records a shoot upload and refreshes the linked asset statuses", async () => {
    assetStatusIds.refetch.mockClear();
    api.markFootageUploaded.mockResolvedValue({ advanced: 2, already_recorded: 0, unavailable: 1, unchanged: 0 });
    renderAt();
    const shootCard = await screen.findByTestId("shoot-s15");
    fireEvent.click(within(shootCard).getByRole("button", { name: "Footage uploaded" }));
    await screen.findByText(/Moved 2 assets to ready for editing queue. ClickUp sync is queued/);
    expect(screen.getByText(/Check client, asset access or ClickUp status setup for 1 linked asset/)).toBeTruthy();
    expect(api.markFootageUploaded).toHaveBeenCalledOnce();
    expect(api.markFootageUploaded).toHaveBeenCalledWith(expect.objectContaining({
      id: "s15", client_slug: "bearaby", updated_at: DEC15.updated_at,
    }));
    expect(assetStatusIds.refetch).toHaveBeenCalledOnce();
  });

  it("shows each footage move on the shoot with its time and source, and a ClickUp failure", async () => {
    footageLogs.rows = new Map([["s15", [
      { clickupTaskId: "cu-1", assetName: "Hook one", fromStatus: "shooting client", toStatus: "ready for editing queue", recordedAt: "2026-12-18T20:00:00Z", source: "manual", syncState: "failed", syncError: "ClickUp refused the status" },
      { clickupTaskId: "cu-2", assetName: "Hook two", fromStatus: "ready to edit", toStatus: "ready for editing queue", recordedAt: "2026-12-18T20:00:01Z", source: "manual", syncState: "sent", syncError: null },
    ]]]);
    try {
      renderAt();
      const log = await screen.findByTestId("footage-log-s15");
      expect(within(log).getByText(/Hook one/)).toBeTruthy();
      expect(log.textContent).toMatch(/shooting client to ready for editing queue/);
      expect(log.textContent).toMatch(/from the Footage uploaded button/);
      expect(log.textContent).toMatch(/ClickUp update failed: ClickUp refused the status. Verdanote kept the change./);
      expect(log.textContent).toMatch(/In ClickUp\./);
    } finally {
      footageLogs.rows = new Map();
    }
  });

  it("explains a duplicate upload without restarting status sync", async () => {
    assetStatusIds.refetch.mockClear();
    api.markFootageUploaded.mockResolvedValue({ advanced: 0, already_recorded: 2, unavailable: 1, unchanged: 0 });
    renderAt();
    fireEvent.click(within(await screen.findByTestId("shoot-s15")).getByRole("button", { name: "Footage uploaded" }));
    await screen.findByText(/No assets moved. Already recorded: 2/);
    expect(assetStatusIds.refetch).not.toHaveBeenCalled();
  });

  it("shows all three assets with their client on the Dec 15 shoot, and each opens its asset", async () => {
    renderAt();
    const list = await screen.findByTestId("shoot-assets-s15");
    expect(within(list).getAllByTestId(/^shoot-asset-/).map((e) => e.getAttribute("data-testid"))).toEqual(["shoot-asset-cu-b1", "shoot-asset-cu-b2", "shoot-asset-cu-ndc"]);
    await waitFor(() => expect(within(screen.getByTestId("shoot-asset-cu-ndc")).getByText("(Natural Dog Company)")).toBeTruthy());
    expect(within(screen.getByTestId("shoot-asset-cu-b1")).getByText("(Bearaby)")).toBeTruthy();
    // US-023: each linked asset shows its ClickUp status; one not yet copied says so.
    expect(within(screen.getByTestId("shoot-asset-cu-b1")).getByTestId("asset-status-cu-b1").textContent).toContain("Shooting Client");
    expect(within(screen.getByTestId("shoot-asset-cu-ndc")).getByTestId("asset-status-cu-ndc").textContent).toContain("status not synced yet");
    expect(assetStatusIds.last).toEqual(expect.arrayContaining(["cu-b1", "cu-b2", "cu-ndc"]));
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
