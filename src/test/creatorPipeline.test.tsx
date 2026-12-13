/**
 * Creator pipeline (US-018: four stages).
 *
 * - The board has four columns: Applied, Shortlisted, Strategist approved, Client approved. The
 *   pipeline only covers getting a creator approved; after that, progress is on Tracking.
 * - Creators stored in an old stage (contract_sent, shooting, ...) show under Client approved with
 *   a "See tracking" link to their tracking rows; outreach_sent and interested show under Applied.
 *   No assignment is rewritten or deleted.
 * - A client-approved card offers "Add to tracking" for an asset (add_creator_assignment_to_tracking).
 * - The client comes from the one switcher (no page dropdown). Stage, owner and follow-up changes call
 *   updateAssignment; add and remove change creator_assignments.
 * - The roster picker leaves out creators already on the brand and do-not-use ones.
 * The row rules and the database side are in supabase/tests/dashboard_batch1_test.sql and
 * supabase/tests/dashboard_creators_page_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WithClient } from "./clientSelection";
import type { Assignment } from "@/features/dashboard/model";

const api = {
  loadBrandsAndTeam: vi.fn(),
  loadAssignments: vi.fn(),
  loadCreatorOptions: vi.fn(),
  updateAssignment: vi.fn(),
  addCreatorsToBrand: vi.fn(),
  removeAssignment: vi.fn(),
  loadTrackingLinks: vi.fn(),
  loadClientAssets: vi.fn(),
  addAssignmentToTracking: vi.fn(),
};
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/builder" }));
const auth = vi.hoisted(() => ({ user: { id: "user-ellie" } as { id: string } | null }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/features/dashboard/api", () => ({
  DashboardError: class extends Error { code?: string },
  loadBrandsAndTeam: () => api.loadBrandsAndTeam(),
  loadAssignments: (b: string) => api.loadAssignments(b),
  loadCreatorOptions: () => api.loadCreatorOptions(),
  updateAssignment: (...a: unknown[]) => api.updateAssignment(...a),
  addCreatorsToBrand: (...a: unknown[]) => api.addCreatorsToBrand(...a),
  removeAssignment: (...a: unknown[]) => api.removeAssignment(...a),
}));
vi.mock("@/features/dashboard/creatorTrackingApi", () => ({
  loadTrackingLinks: (b: string) => api.loadTrackingLinks(b),
  loadClientAssets: (s: string) => api.loadClientAssets(s),
  addAssignmentToTracking: (...a: unknown[]) => api.addAssignmentToTracking(...a),
}));

import CreatorPipelinePage from "@/features/dashboard/CreatorPipelinePage";
import {
  FOLLOW_UP_TERMINAL_STAGES,
  PIPELINE_STAGES,
  RETIRED_STAGES,
  addableCreators,
  boardColumns,
  boardStage,
  currentAppUser,
  groupByStage,
  hiddenColumnsKey,
  isClientApproved,
  oldStageLabel,
  readHiddenColumns,
  ownerOptions,
  stageCounts,
  stageLabel,
  trackingFor,
  trackingHref,
  writeHiddenColumns,
} from "@/features/dashboard/model";

const row = (id: string, stage: string, slug = "glow", extra: Partial<Assignment> = {}): Assignment => ({
  id, creator_id: `c-${id}`, client_slug: slug, stage, owner_id: null, next_follow_up_at: null, next_follow_up_source: null,
  tracking_number: null, product_delivered_at: null, delivery_notes: null, brief_name: null, notes: null,
  dashboard_creators: { name: `Creator ${id}`, scale: 3, do_not_use_again: false }, ...extra,
});
const link = (id: string, extra: Record<string, unknown> = {}) => ({
  id, month: "2026-12", client_slug: "glow", creator_id: null, creator_assignment_id: null, clickup_task_id: null, asset_name: null, ...extra,
});
const USERS = [
  { id: "u1", name: "Ellie", email: "ellie@example.test", role: "producer", active: true },
  { id: "u2", name: "Gone", email: "gone@example.test", role: "producer", active: false },
];

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.loadBrandsAndTeam.mockResolvedValue({
    brands: [
      { slug: "glow", name: "Glow Co", active: true, does_creators: true },
      { slug: "shoot", name: "Shoot Co", active: true, does_creators: false },
      { slug: "north", name: "North Co", active: true, does_creators: true },
    ],
    users: USERS,
  });
  api.updateAssignment.mockResolvedValue(undefined);
  api.loadTrackingLinks.mockResolvedValue([]);
  window.localStorage.clear();
  auth.user = { id: "user-ellie" };
});

const renderAt = (slug = "") => render(<WithClient slug={slug}><MemoryRouter initialEntries={["/builder/talent/pipeline"]}><CreatorPipelinePage /></MemoryRouter></WithClient>);
const columnNames = () => within(screen.getByLabelText("Board")).getAllByRole("region").map((r) => r.getAttribute("aria-label"));

describe("Creator pipeline page", () => {
  it("shows four columns: Applied, Shortlisted, Strategist approved, Client approved", async () => {
    api.loadAssignments.mockResolvedValue([row("1", "sourced"), row("2", "strategist_approved"), row("3", "declined")]);
    renderAt("glow");
    await screen.findByRole("region", { name: "Applied" });
    expect(columnNames()).toEqual(["Applied", "Shortlisted", "Strategist approved", "Client approved"]);
    expect(within(screen.getByRole("region", { name: "Strategist approved" })).getByText("Creator 2")).toBeTruthy();
    // Declined and Passed close a creator out: off the board, still in the list.
    expect(screen.queryByText("Creator 3")).toBeNull();
    expect(screen.getByText("1 declined or passed creator is in the List view.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByRole("table", { name: "Creator list" })).toHaveTextContent("Creator 3Declined");
  });

  it("a slow answer for the client picked before does not replace the rows of the client picked after it", async () => {
    let answerGlow: (rows: Assignment[]) => void = () => {};
    api.loadAssignments.mockImplementation((b: string) =>
      b === "glow" ? new Promise<Assignment[]>((res) => { answerGlow = res; }) : Promise.resolve([row("n1", "sourced", "north")]),
    );
    const tree = (slug: string) => <WithClient slug={slug}><MemoryRouter initialEntries={["/builder/talent/pipeline"]}><CreatorPipelinePage /></MemoryRouter></WithClient>;
    const { rerender } = render(tree("glow"));
    await waitFor(() => expect(api.loadAssignments).toHaveBeenCalledWith("glow"));
    rerender(tree("north"));
    await screen.findByText("Creator n1");
    // The glow answer arrives last.
    answerGlow([row("g1", "sourced", "glow")]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Creator g1")).toBeNull();
    expect(screen.getByText("Creator n1")).toBeTruthy();
  });

  it("shows a creator in contract_sent under Client approved with a See tracking link (PRD e2e case)", async () => {
    api.loadAssignments.mockResolvedValue([row("7", "contract_sent")]);
    api.loadTrackingLinks.mockResolvedValue([
      link("t1", { creator_id: "c-7", month: "2026-11", asset_name: "Asset 3" }),
      link("t2", { creator_assignment_id: "7", month: "2026-12", asset_name: "Asset 5" }),
      link("t3", { creator_id: "c-other", month: "2027-01" }),
    ]);
    renderAt("glow");
    const approved = await screen.findByRole("region", { name: "Client approved" });
    const card = within(approved).getByTestId("assignment-7");
    expect(card).toHaveTextContent("Old stage: Contract Sent");
    expect(card).toHaveTextContent("On tracking: Asset 3, Asset 5");
    expect(within(card).getByRole("link", { name: "See tracking" }).getAttribute("href")).toBe("/builder/talent/tracking?client=glow&creator=c-7&month=2026-12");
    // The old stage stays selected until someone picks a current one; nothing is rewritten.
    const stage = within(card).getByLabelText("Stage for Creator 7") as HTMLSelectElement;
    expect(stage.value).toBe("contract_sent");
    expect(within(stage).getByRole("option", { name: "Client approved (old stage: Contract Sent)" })).toBeTruthy();
    expect(api.updateAssignment).not.toHaveBeenCalled();
  });

  it("puts a client-approved creator on tracking for an asset", async () => {
    api.loadAssignments.mockResolvedValue([row("4", "client_approved")]);
    api.loadClientAssets.mockResolvedValue([{ clickup_task_id: "task-9", task_name: "December Asset 9" }]);
    api.addAssignmentToTracking.mockResolvedValue({ id: "t9", month: "2026-12" });
    renderAt("glow");
    const card = await screen.findByTestId("assignment-4");
    expect(card).toHaveTextContent("Not on tracking yet");
    expect(within(card).getByRole("link", { name: "See tracking" }).getAttribute("href")).toBe("/builder/talent/tracking?client=glow&creator=c-4");
    fireEvent.click(within(card).getByRole("button", { name: "Add to tracking" }));
    await waitFor(() => expect(api.loadClientAssets).toHaveBeenCalledWith("glow"));
    const picker = await screen.findByLabelText("Asset to track for Creator 4");
    await within(picker).findByRole("option", { name: "December Asset 9" });
    fireEvent.change(picker, { target: { value: "task-9" } });
    await waitFor(() => expect(api.addAssignmentToTracking).toHaveBeenCalledWith("4", { clickup_task_id: "task-9", task_name: "December Asset 9" }));
    expect(await screen.findByText("Creator 4 added to tracking for December Asset 9 (2026-12).")).toBeTruthy();
  });

  it("moving a creator to Client approved points to Add to tracking", async () => {
    api.loadAssignments.mockResolvedValue([row("5", "strategist_approved")]);
    renderAt("glow");
    const stage = await screen.findByLabelText("Stage for Creator 5");
    expect(within(stage).getAllByRole("option").map((o) => o.textContent)).toEqual(["Applied", "Shortlisted", "Strategist approved", "Client approved", "Declined", "Passed"]);
    expect(within(screen.getByTestId("assignment-5")).queryByRole("button", { name: "Add to tracking" })).toBeNull();
    fireEvent.change(stage, { target: { value: "client_approved" } });
    await waitFor(() => expect(api.updateAssignment).toHaveBeenCalledWith("5", { stage: "client_approved" }));
    expect(await screen.findByText(/moved to Client approved\. Progress from here is on Tracking: use Add to tracking/)).toBeTruthy();
  });

  it("with no client selected shows every client's creators and has no client dropdown of its own", async () => {
    api.loadAssignments.mockResolvedValue([row("1", "shooting", "north"), row("2", "interested", "north")]);
    renderAt("");
    const approved = await screen.findByRole("region", { name: "Client approved" });
    expect(api.loadAssignments).toHaveBeenCalledWith("all");
    expect(api.loadTrackingLinks).toHaveBeenCalledWith("all");
    expect(within(approved).getByText("North Co")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Applied" })).getByText("Creator 2")).toBeTruthy();
    expect(screen.queryByLabelText("Brand")).toBeNull();
    expect(screen.queryByLabelText("Client")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove from client" })).toBeNull();
  });

  it("saves stage, owner and follow-up changes", async () => {
    api.loadAssignments.mockResolvedValue([row("1", "sourced"), row("2", "shortlisted", "glow", { owner_id: "u2" })]);
    renderAt("glow");
    const applied = await screen.findByRole("region", { name: "Applied" });
    expect(within(applied).getByText("Creator 1")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Stage for Creator 1"), { target: { value: "shortlisted" } });
    await waitFor(() => expect(api.updateAssignment).toHaveBeenCalledWith("1", { stage: "shortlisted" }));
    fireEvent.change(screen.getByLabelText("Owner for Creator 1"), { target: { value: "u1" } });
    await waitFor(() => expect(api.updateAssignment).toHaveBeenCalledWith("1", { owner_id: "u1" }));
    fireEvent.change(screen.getByLabelText("Follow-up for Creator 1"), { target: { value: "2026-11-20" } });
    await waitFor(() => expect(api.updateAssignment).toHaveBeenCalledWith("1", { next_follow_up_at: "2026-11-20" }));
    // The deactivated owner still labels the card that has them.
    expect(within(screen.getByLabelText("Owner for Creator 2")).getByRole("option", { name: "Gone (inactive)" })).toBeTruthy();
    expect(within(screen.getByLabelText("Owner for Creator 1")).queryByRole("option", { name: /Gone/ })).toBeNull();
  });

  it("adds creators from the roster as Applied and removes one after confirming", async () => {
    api.loadAssignments.mockResolvedValue([row("1", "sourced")]);
    api.loadCreatorOptions.mockResolvedValue([
      { id: "c-1", name: "Creator 1", scale: 3, do_not_use_again: false },
      { id: "c-9", name: "Nine", scale: 2, do_not_use_again: false },
      { id: "c-8", name: "Banned", scale: 1, do_not_use_again: true },
    ]);
    api.addCreatorsToBrand.mockResolvedValue(undefined);
    api.removeAssignment.mockResolvedValue(undefined);
    renderAt("glow");
    fireEvent.click(await screen.findByRole("button", { name: "Add creators" }));
    const picker = await screen.findByRole("group", { name: "Add creators" });
    expect(within(picker).queryByText("Banned")).toBeNull();
    expect(within(picker).queryByText(/Creator 1/)).toBeNull();
    fireEvent.click(within(picker).getByRole("checkbox"));
    fireEvent.click(within(picker).getByRole("button", { name: "Add 1 creator" }));
    await waitFor(() => expect(api.addCreatorsToBrand).toHaveBeenCalledWith("glow", ["c-9"]));
    expect(await screen.findByText("1 added as Applied.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove from client" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.removeAssignment).toHaveBeenCalledWith("1"));
  });

  it("shows a list view and the link to the brand's approval board", async () => {
    api.loadAssignments.mockResolvedValue([row("1", "brief_sent", "glow", { brief_name: "Brief A", owner_id: "u1", next_follow_up_at: "2026-11-12" })]);
    renderAt("glow");
    await screen.findByRole("region", { name: "Client approved" });
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const table = screen.getByRole("table", { name: "Creator list" });
    expect(table).toHaveTextContent("Creator 1Client approvedEllieNov 12, 2026Brief ASee tracking");
    expect(screen.getByRole("link", { name: "Approval boards" }).getAttribute("href")).toBe("/builder/approval-boards?brand=glow");
    expect(screen.getByRole("link", { name: "Client page" }).getAttribute("href")).toBe("/builder/clients/glow");
  });
});

describe("pipeline list column picker (US-037)", () => {
  it("hides and shows list columns and remembers the choice per user in this browser", async () => {
    api.loadAssignments.mockResolvedValue([row("1", "brief_sent", "glow", { brief_name: "Brief A", owner_id: "u1", next_follow_up_at: "2026-11-12" })]);
    const first = renderAt("glow");
    await screen.findByRole("region", { name: "Client approved" });
    // The picker belongs to the list.
    expect(screen.queryByRole("button", { name: /^Columns/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const picker = screen.getByRole("button", { name: "Columns" });
    fireEvent.click(picker);
    const group = screen.getByRole("group", { name: "Columns shown" });
    // One client: no Client column to pick; Creator is always shown, so it is not offered either.
    expect(within(group).getAllByRole("checkbox").map((c) => c.parentElement?.textContent?.trim())).toEqual(["Stage", "Owner", "Follow-up", "Brief", "Tracking"]);
    fireEvent.click(within(group).getByLabelText("Owner"));
    fireEvent.click(within(group).getByLabelText("Brief"));
    const table = screen.getByRole("table", { name: "Creator list" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Creator", "Stage", "Follow-up", "Tracking"]);
    expect(screen.getByRole("button", { name: "Columns (2 hidden)" })).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(hiddenColumnsKey("user-ellie")) ?? "[]")).toEqual(["brief", "owner"]);
    first.unmount();

    // Next visit by the same person: still narrowed. Someone else on this browser: every column.
    renderAt("glow");
    await screen.findByRole("region", { name: "Client approved" });
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(within(screen.getByRole("table", { name: "Creator list" })).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Creator", "Stage", "Follow-up", "Tracking"]);
    fireEvent.click(screen.getByRole("button", { name: "Columns (2 hidden)" }));
    fireEvent.click(screen.getByRole("button", { name: "Show all columns" }));
    expect(within(screen.getByRole("table", { name: "Creator list" })).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Creator", "Stage", "Owner", "Follow-up", "Brief", "Tracking"]);
    expect(window.localStorage.getItem(hiddenColumnsKey("user-ellie"))).toBe("[]");
  });

  it("offers the Client column on All clients and keeps each user's choice apart", async () => {
    writeHiddenColumns(window.localStorage, "someone-else", new Set(["stage"]));
    api.loadAssignments.mockResolvedValue([row("1", "sourced", "north")]);
    renderAt("");
    await screen.findByRole("region", { name: "Applied" });
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(within(screen.getByRole("table", { name: "Creator list" })).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Creator", "Client", "Stage", "Owner", "Follow-up", "Brief", "Tracking"]);
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(within(screen.getByRole("group", { name: "Columns shown" })).getByLabelText("Client")).toBeTruthy();
  });

  it("reads saved choices safely", () => {
    expect([...readHiddenColumns({ getItem: () => "not json" }, "u")]).toEqual([]);
    expect([...readHiddenColumns({ getItem: () => JSON.stringify(["owner", "nope", 3]) }, "u")]).toEqual(["owner"]);
    expect(hiddenColumnsKey(null)).toBe("verdanote:creator-pipeline:hidden-columns:signed-out");
  });
});

describe("creator pipeline model", () => {
  it("has four board columns", () => {
    expect(boardColumns()).toEqual(["sourced", "shortlisted", "strategist_approved", "client_approved"]);
    expect(PIPELINE_STAGES.map((s) => s.label)).toEqual(["Applied", "Shortlisted", "Strategist approved", "Client approved"]);
  });
  it("maps every old stage onto the four, without changing the stored value", () => {
    expect(RETIRED_STAGES).toEqual(["outreach_sent", "interested"]);
    expect(boardStage("outreach_sent")).toBe("sourced");
    expect(boardStage("interested")).toBe("sourced");
    for (const s of ["details_collected", "contract_sent", "contract_signed", "product_shipped", "brief_sent", "product_delivered", "shooting", "footage_delivered", "invoice_received", "payment_logged", "completed"]) {
      expect(boardStage(s)).toBe("client_approved");
      expect(isClientApproved(s)).toBe(true);
      expect(stageLabel(s)).toBe("Client approved");
      expect(oldStageLabel(s)).toBeTruthy();
    }
    expect(isClientApproved("strategist_approved")).toBe(false);
    expect(stageLabel("sourced")).toBe("Applied");
    expect(oldStageLabel("client_approved")).toBeNull();
    expect(boardStage("declined")).toBe("declined");
  });
  it("groups old stages into their columns", () => {
    const g = groupByStage([row("c", "outreach_sent"), row("a", "interested"), row("b", "sourced"), row("d", "shooting"), row("e", "client_approved"), row("x", "passed")], boardColumns());
    expect(g.get("sourced")?.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(g.get("client_approved")?.map((r) => r.id)).toEqual(["d", "e"]);
    expect([...g.values()].flat().map((r) => r.id)).not.toContain("x");
  });
  it("counts per pipeline stage", () => {
    expect(stageCounts([{ stage: "sourced" }, { stage: "interested" }, { stage: "contract_sent" }, { stage: "client_approved" }, { stage: "declined" }])).toEqual([
      { stage: "sourced", label: "Applied", count: 2 },
      { stage: "client_approved", label: "Client approved", count: 2 },
      { stage: "declined", label: "Declined", count: 1 },
    ]);
  });
  it("finds a creator's tracking rows and builds the See tracking link", () => {
    const a = row("1", "client_approved");
    const rows = [link("t1", { creator_assignment_id: "1", month: "2026-10" }), link("t2", { creator_id: "c-1", month: "2026-12" }), link("t3", { creator_id: "c-1", client_slug: "north" })];
    expect(trackingFor(rows, a).map((r) => r.id)).toEqual(["t1", "t2"]);
    expect(trackingHref("/employee", a, trackingFor(rows, a))).toBe("/employee/talent/tracking?client=glow&creator=c-1&month=2026-12");
  });
  it("leaves client-approved creators out of the follow-up queue (Tracking does the chasing)", () => {
    for (const s of ["client_approved", "contract_sent", "footage_delivered", "declined", "passed"]) expect(FOLLOW_UP_TERMINAL_STAGES).toContain(s);
    for (const s of ["sourced", "shortlisted", "strategist_approved"]) expect(FOLLOW_UP_TERMINAL_STAGES).not.toContain(s);
  });
  it("filters the roster and the owners, and finds the signed-in staff row by email", () => {
    expect(addableCreators([{ id: "c-1", name: "A", scale: null, do_not_use_again: false }, { id: "c-2", name: "B", scale: null, do_not_use_again: false }], [row("1", "sourced")], "").map((c) => c.id)).toEqual(["c-2"]);
    expect(ownerOptions(USERS, null).map((u) => u.id)).toEqual(["u1"]);
    expect(ownerOptions(USERS, "u2").map((u) => u.id)).toEqual(["u1", "u2"]);
    expect(currentAppUser(USERS, "ELLIE@example.test")?.id).toBe("u1");
    expect(currentAppUser(USERS, null)).toBeNull();
  });
});
