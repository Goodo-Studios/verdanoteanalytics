/**
 * Approval boards, staff side (consolidation step 5b, port of the old
 * dashboard's approval panel).
 *
 * - Per brand: the live creator link (opens on Verdanote) with copy and
 *   revoke, a new link with no expiry when none is live (US-005: links never
 *   expire), past links shown as revoked or still open.
 * - The client's thumbs up and down, with the unverified typed name, linked to
 *   the creator page; Apply sends them to apply_approval_votes after a confirm.
 * - Open count and last response show for the live link.
 * The row rules and apply_approval_votes are in supabase/tests/dashboard_approval_boards_page_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WithClient } from "./clientSelection";
import type { ApprovalBoard, ApprovalVote } from "@/features/dashboard/approvalBoardsModel";

const { FakeDashboardError } = vi.hoisted(() => ({
  FakeDashboardError: class extends Error {
    code?: string;
    constructor(e: { code?: string; message: string }) {
      super(e.message);
      this.code = e.code;
    }
  },
}));
const loadBrandsAndTeam = vi.fn();
const loadBoards = vi.fn();
const loadVotes = vi.fn();
const createBoard = vi.fn();
const revokeBoard = vi.fn();
const applyVotes = vi.fn();
const loadLinkStats = vi.fn();
const loadClientApproves = vi.fn();
const saveClientApproves = vi.fn();

vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/dashboard/api", () => ({ DashboardError: FakeDashboardError, loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/features/dashboard/approvalBoardsApi", () => ({
  loadBoards: (...a: unknown[]) => loadBoards(...a),
  loadVotes: (...a: unknown[]) => loadVotes(...a),
  createBoard: (...a: unknown[]) => createBoard(...a),
  revokeBoard: (...a: unknown[]) => revokeBoard(...a),
  applyVotes: (...a: unknown[]) => applyVotes(...a),
  loadLinkStats: (...a: unknown[]) => loadLinkStats(...a),
  loadClientApproves: (...a: unknown[]) => loadClientApproves(...a),
  saveClientApproves: (...a: unknown[]) => saveClientApproves(...a),
}));

import { answerConfirm } from "@/test/productionConfirm";
import ApprovalBoardsPage from "@/features/dashboard/ApprovalBoardsPage";
import {
  BOARD_TOKEN_LENGTH,
  activeBoard,
  approvalUrl,
  generateBoardToken,
  boardState,
  splitVotes,
  votesPayload,
} from "@/features/dashboard/approvalBoardsModel";

const NOW = new Date("2026-11-10T12:00:00Z");
const board = (id: string, extra: Partial<ApprovalBoard> = {}): ApprovalBoard => ({
  id, client_slug: "glow", board_type: "creators", reviewer: "client", token: `tok-${id}`, expires_at: null, revoked: false,
  created_at: "2026-11-06T00:00:00Z", ...extra,
});
const vote = (id: string, v: "up" | "down", name: string, extra: Partial<ApprovalVote> = {}): ApprovalVote => ({
  id, board_id: "b1", assignment_id: `as-${id}`, vote: v, voted_at: "2026-11-08T00:00:00Z", voted_by: null,
  creator_assignments: { creator_id: `cr-${id}`, stage: "shortlisted", dashboard_creators: { name } }, ...extra,
});
const BOARDS = [board("b1"), board("b0", { revoked: true, created_at: "2026-10-01T00:00:00Z", expires_at: "2026-10-15T00:00:00Z" })];
const VOTES = [vote("v1", "up", "Avery Stone", { voted_by: "Sam" }), vote("v2", "up", "Blake Rivers"), vote("v3", "down", "Casey Moreno")];

beforeEach(() => {
  for (const f of [loadBrandsAndTeam, loadBoards, loadVotes, createBoard, revokeBoard, applyVotes, loadLinkStats, loadClientApproves, saveClientApproves]) f.mockReset();
  loadBrandsAndTeam.mockResolvedValue({
    brands: [
      { slug: "glow", name: "Glow Co", active: true, does_creators: true },
      { slug: "studio", name: "Studio only", active: true, does_creators: false },
    ],
    users: [],
  });
  loadBoards.mockImplementation((_slug: string, reviewer: string = "client") => Promise.resolve(reviewer === "strategist" ? [] : BOARDS));
  loadClientApproves.mockResolvedValue(true);
  saveClientApproves.mockResolvedValue(undefined);
  loadVotes.mockResolvedValue(VOTES);
  createBoard.mockResolvedValue(board("b2"));
  revokeBoard.mockResolvedValue(undefined);
  applyVotes.mockResolvedValue(3);
  loadLinkStats.mockResolvedValue({ b1: { open_count: 4, last_opened_at: "2026-11-09T00:00:00Z" } });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const renderPage = (slug = "glow") => render(
  <WithClient slug={slug}><MemoryRouter initialEntries={["/approval-boards"]}><Routes><Route path="/approval-boards" element={<ApprovalBoardsPage />} /></Routes></MemoryRouter></WithClient>,
);

describe("Approval boards page", () => {
  it("asks for a client when none is selected and has no client dropdown of its own", async () => {
    renderPage("");
    expect(await screen.findByTestId("pick-client-prompt")).toHaveTextContent("Pick a client in the switcher at the top of the page to see its approval link.");
    expect(screen.queryByLabelText("Brand")).toBeNull();
    expect(screen.queryByLabelText("Client")).toBeNull();
    expect(loadBoards).not.toHaveBeenCalled();
  });

  it("shows the live link on Verdanote with its activity, the responses and past links", async () => {
    renderPage();
    const live = await screen.findByTestId("live-link");
    expect(within(live).getByRole("link").getAttribute("href")).toBe(`${window.location.origin}/approve/tok-b1`);
    expect(live).toHaveTextContent("open until revoked");
    expect(live).not.toHaveTextContent(/expire/i);
    expect(loadVotes).toHaveBeenCalledWith("b1");
    const approved = await screen.findByRole("region", { name: "Approved" });
    expect(approved).toHaveTextContent("Approved (2)");
    expect(within(approved).getByRole("link", { name: "Avery Stone" }).getAttribute("href")).toBe("/employee/creators/cr-v1");
    expect(within(approved).getByTestId("vote-v1")).toHaveTextContent("Sam (name typed by the reviewer)");
    expect(screen.getByRole("region", { name: "Passed on" })).toHaveTextContent("Casey Moreno");
    expect(screen.getByTestId("past-b0")).toHaveTextContent("revoked");
    expect(screen.getByTestId("past-b0")).not.toHaveTextContent(/expire/i);
    expect(screen.getByTestId("old-dashboard-note")).toHaveTextContent("Clients open this link on Verdanote with no login");
    expect(screen.getByTestId("link-activity")).toHaveTextContent("Opened 4 times, last on Nov 9, 2026. Last response Nov 8, 2026.");
    expect(screen.getByRole("link", { name: "Creator pipeline" }).getAttribute("href")).toBe("/employee/talent/pipeline");
  });

  it("applies the decisions after a confirm", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Apply decisions" }));
    await answerConfirm("Apply");
    await waitFor(() => expect(applyVotes).toHaveBeenCalledWith("glow", [
      { assignment_id: "as-v1", vote: "up" }, { assignment_id: "as-v2", vote: "up" }, { assignment_id: "as-v3", vote: "down" },
    ]));
    expect(await screen.findByRole("status")).toHaveTextContent("Applied 3 decisions: 2 approved, 1 declined.");
  });

  it("explains a refused apply and applies nothing when the confirm is cancelled", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Apply decisions" }));
    await answerConfirm("Cancel");
    expect(applyVotes).not.toHaveBeenCalled();
    applyVotes.mockRejectedValueOnce(new FakeDashboardError({ code: "P0002", message: "assignment not found for client" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply decisions" }));
    await answerConfirm("Apply");
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer on the client. Nothing was applied.");
  });

  it("revokes the live link after a confirm", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    await answerConfirm("Revoke");
    await waitFor(() => expect(revokeBoard).toHaveBeenCalledWith("b1"));
    expect(await screen.findByRole("status")).toHaveTextContent("Link revoked.");
  });

  it("creates a link with no expiry when none is live", async () => {
    loadBoards.mockResolvedValue([BOARDS[1]]);
    renderPage();
    const create = await screen.findByRole("button", { name: "Create link" });
    expect(screen.queryByLabelText("Expiry date")).toBeNull();
    expect(screen.queryByText(/expire/i)).toBeNull();
    expect(screen.queryByRole("region", { name: "Client responses" })).toBeNull();
    fireEvent.click(create);
    await waitFor(() => expect(createBoard).toHaveBeenCalledWith("glow"));
    expect(createBoard.mock.calls[0]).toHaveLength(1);
    expect(await screen.findByRole("status")).toHaveTextContent("New link created for");
  });

  it("lists an older link that was never revoked as still open, with its own Revoke", async () => {
    // A board made before US-005 with a date in the past: it opens again, so staff see it as open.
    const older = board("b9", { created_at: "2026-10-20T00:00:00Z", expires_at: null });
    loadBoards.mockResolvedValue([board("b1"), older, BOARDS[1]]);
    renderPage();
    const row = await screen.findByTestId("past-b9");
    expect(row).toHaveTextContent("still open");
    expect(row).not.toHaveTextContent(/expire/i);
    fireEvent.click(within(row).getByRole("button", { name: "Revoke" }));
    await answerConfirm("Revoke");
    await waitFor(() => expect(revokeBoard).toHaveBeenCalledWith("b9"));
  });
});

describe("approval boards model", () => {
  it("makes 48-character tokens from the url-safe alphabet", () => {
    const t = generateBoardToken();
    expect(t).toHaveLength(BOARD_TOKEN_LENGTH);
    expect(t).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(generateBoardToken()).not.toBe(t);
    expect(generateBoardToken(() => new Uint8Array(48).fill(255))).toBe("_".repeat(48));
  });
  it("picks the newest board that is not revoked; a past date does not close a link", () => {
    const boards = [board("old", { created_at: "2026-11-01T00:00:00Z" }), board("new", { created_at: "2026-11-09T00:00:00Z", revoked: true }), board("dated", { created_at: "2026-11-09T01:00:00Z", expires_at: "2026-11-09T00:00:00Z" })];
    expect(activeBoard(boards)?.id).toBe("dated");
    expect(activeBoard(boards.slice(0, 2))?.id).toBe("old");
    expect(activeBoard([board("r", { revoked: true })])).toBeNull();
    expect(activeBoard([])).toBeNull();
  });
  it("knows only live and revoked", () => {
    expect(boardState(board("a"))).toBe("live");
    expect(boardState(board("b", { expires_at: "2020-01-01T00:00:00Z" }))).toBe("live");
    expect(boardState(board("c", { revoked: true }))).toBe("revoked");
  });
  it("splits and sends votes", () => {
    expect(splitVotes(VOTES).approved.map((v) => v.id)).toEqual(["v1", "v2"]);
    expect(votesPayload([VOTES[2]])).toEqual([{ assignment_id: "as-v3", vote: "down" }]);
    expect(approvalUrl("abc")).toBe(`${window.location.origin}/approve/abc`);
  });
});

describe("Strategist link (US-046)", () => {
  it("has its own section: no live strategist link yet, a button makes one for the strategist reviewer", async () => {
    renderPage();
    const section = await screen.findByTestId("strategist-section");
    expect(section).toHaveTextContent("never a client decision");
    expect(section).toHaveTextContent("No live strategist link for Glow Co.");
    createBoard.mockResolvedValue(board("s1", { reviewer: "strategist" }));
    fireEvent.click(within(section).getByRole("button", { name: "Create strategist link" }));
    await waitFor(() => expect(createBoard).toHaveBeenCalledWith("glow", "strategist"));
    // The client link section is untouched and still asks for the client reviewer.
    expect(loadBoards).toHaveBeenCalledWith("glow");
    expect(loadBoards).toHaveBeenCalledWith("glow", "strategist");
  });

  it("shows a live strategist link on its own address, apart from the client link", async () => {
    loadBoards.mockImplementation((_slug: string, reviewer: string = "client") => Promise.resolve(reviewer === "strategist" ? [board("s1", { reviewer: "strategist" })] : BOARDS));
    renderPage();
    const live = await screen.findByTestId("strategist-live-link");
    expect(within(live).getByRole("link").getAttribute("href")).toBe(`${window.location.origin}/strategist-review/tok-s1`);
    expect(live).toHaveTextContent("open until revoked");
    expect(live).not.toHaveTextContent(/expire/i);
    expect(within(screen.getByTestId("live-link")).getByRole("link").getAttribute("href")).toBe(`${window.location.origin}/approve/tok-b1`);
  });

  it("the client approves creators switch defaults to yes and saves a change", async () => {
    renderPage();
    const box = within(await screen.findByTestId("client-approves")).getByRole("checkbox");
    expect((box as HTMLInputElement).checked).toBe(true);
    fireEvent.click(box);
    await waitFor(() => expect(saveClientApproves).toHaveBeenCalledWith("glow", false));
    expect(await screen.findByRole("status")).toHaveTextContent("does not approve creators");
  });

  it("shows the switch off for a client that does not approve", async () => {
    loadClientApproves.mockResolvedValue(false);
    renderPage();
    const section = await screen.findByTestId("strategist-section");
    await waitFor(() => expect(within(section).getByRole("checkbox")).not.toBeChecked());
    expect(section).toHaveTextContent("straight to Client approved");
  });
});
