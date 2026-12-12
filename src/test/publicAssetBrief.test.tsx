/**
 * US-007: brief link per asset with no login.
 * - The page at /brief/<token> asks the public-link function (type "brief") and shows the asset
 *   title, its client and the ClickUp brief laid out as sections; nothing internal is shown.
 * - A revoked or unknown link shows the plain not-available page.
 * - Staff "Copy brief link" makes or reuses the asset's one link, copies it, shows its opens and
 *   can revoke it (BriefLinkControls).
 * Database rules are in supabase/tests/asset_brief_links_test.sql; the function's key list is in
 * supabase/functions/public-link/index.test.ts.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadBriefLink: vi.fn(), ensureBriefLink: vi.fn(), revokeBriefLink: vi.fn() }));
vi.mock("@/features/public-links/briefLinkApi", () => api);

import PublicAssetBriefPage from "@/features/public-links/PublicAssetBriefPage";
import { BriefLinkControls } from "@/features/public-links/BriefLinkControls";
import { LINK_PATHS, publicLinkUrl } from "@/features/public-links/publicLinkApi";

const BRIEF = {
  title: "December Asset 1",
  client_name: "Bearaby",
  brief: "## Goal / Angle\nShow the morning routine with the Napper.\n\n## Examples\n- https://example.test/ref\n\n## Brief\n| | Script | Visuals |\n|---|---|---|\n| Hook | I slept 9 hours | Wide shot in bed |\n\n## For the creator\nGet a lot of footage, not one good clip.",
};

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
let fetchMock: ReturnType<typeof vi.fn>;

const renderPage = (token = "tok123") => render(
  <MemoryRouter initialEntries={[`/brief/${token}`]}>
    <Routes><Route path="/brief/:token" element={<PublicAssetBriefPage />} /></Routes>
  </MemoryRouter>,
);

describe("public asset brief page", () => {
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows the title, client and the brief as sections, with no staff menu", async () => {
    fetchMock.mockImplementation(() => reply(200, BRIEF));
    renderPage();
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("December Asset 1");
    expect(screen.getByTestId("brief-client").textContent).toBe("Brief for Bearaby");
    for (const h of ["Goal / Angle", "Examples", "Brief", "For the creator"]) expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    expect(screen.getByText("I slept 9 hours")).toBeTruthy();
    expect(screen.getByRole("link", { name: "https://example.test/ref" }).getAttribute("href")).toBe("https://example.test/ref");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ type: "brief", action: "get", token: "tok123" });
  });

  it("never renders anything but the title, client and brief, even if more came back", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...BRIEF, stuck_reason: "private stuck", hooks: ["private hook"], due_date: "2026-12-20" }));
    renderPage();
    await screen.findByText("I slept 9 hours");
    const text = document.body.textContent ?? "";
    for (const bad of ["private stuck", "private hook", "2026-12-20"]) expect(text).not.toContain(bad);
  });

  it("says plainly when the brief is not written yet", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...BRIEF, brief: null }));
    renderPage();
    expect(await screen.findByText(/The brief has not been written yet/)).toBeTruthy();
  });

  it.each([
    [410, { error: "revoked" }, "This link has been turned off"],
    [404, { error: "not_found" }, "This link is not available"],
    [429, { error: "rate_limited" }, "That was a lot of tries"],
  ])("a %s answer shows the not-available page", async (status, body, title) => {
    fetchMock.mockImplementation(() => reply(status, body));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.queryByTestId("public-brief")).toBeNull();
  });

  it("adds a noindex robots tag while open", async () => {
    fetchMock.mockImplementation(() => reply(200, BRIEF));
    const { unmount } = renderPage();
    await screen.findByText("I slept 9 hours");
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
    unmount();
  });

  it("builds the address at /brief/<token> on this site", () => {
    expect(LINK_PATHS.brief).toBe("/brief/");
    expect(publicLinkUrl("brief", "abc", "https://www.verdanote.com/")).toBe("https://www.verdanote.com/brief/abc");
  });
});

describe("Copy brief link (staff)", () => {
  const LINK = { id: "l1", clickup_task_id: "cu1", token: "tokABC", created_at: "2026-12-11T00:00:00Z" };
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    for (const f of Object.values(api)) f.mockReset();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });

  it("makes the link on first copy, copies it and shows it is not opened yet", async () => {
    api.loadBriefLink.mockResolvedValue({ link: null, stat: null });
    api.ensureBriefLink.mockResolvedValue(LINK);
    render(<BriefLinkControls clickupTaskId="cu1" clientSlug="bearaby" />);
    await waitFor(() => expect(api.loadBriefLink).toHaveBeenCalledWith("cu1"));
    fireEvent.click(screen.getByRole("button", { name: "Copy brief link" }));
    await waitFor(() => expect(api.ensureBriefLink).toHaveBeenCalledWith("cu1", "bearaby"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/brief/tokABC`));
    expect((screen.getByLabelText("Brief link") as HTMLInputElement).value).toBe(`${window.location.origin}/brief/tokABC`);
    expect(screen.getByTestId("brief-link-opens").textContent).toBe("Not opened yet.");
    expect(screen.getByRole("status").textContent).toBe("Brief link copied.");
  });

  it("reuses an existing link and shows its opens next to it", async () => {
    api.loadBriefLink.mockResolvedValue({ link: LINK, stat: { open_count: 3, last_opened_at: null } });
    render(<BriefLinkControls clickupTaskId="cu1" />);
    expect((await screen.findByTestId("brief-link-opens")).textContent).toBe("Opened 3 times.");
    fireEvent.click(screen.getByRole("button", { name: "Copy brief link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/brief/tokABC`));
    expect(api.ensureBriefLink).not.toHaveBeenCalled();
  });

  it("revokes the link at once", async () => {
    api.loadBriefLink.mockResolvedValue({ link: LINK, stat: { open_count: 1, last_opened_at: null } });
    api.revokeBriefLink.mockResolvedValue(undefined);
    render(<BriefLinkControls clickupTaskId="cu1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(api.revokeBriefLink).toHaveBeenCalledWith("l1"));
    expect(screen.queryByLabelText("Brief link")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/revoked/);
  });

  it("shows the error when the link cannot be made", async () => {
    api.loadBriefLink.mockResolvedValue({ link: null, stat: null });
    api.ensureBriefLink.mockRejectedValue(new Error("Only staff can make brief links."));
    render(<BriefLinkControls clickupTaskId="cu1" />);
    await waitFor(() => expect(api.loadBriefLink).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Copy brief link" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Only staff can make brief links.");
  });

  it("compact (Tracking row) copies without loading first", async () => {
    api.ensureBriefLink.mockResolvedValue(LINK);
    render(<BriefLinkControls compact clickupTaskId="cu1" clientSlug="bearaby" />);
    expect(api.loadBriefLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy brief link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/brief/tokABC`));
    expect(screen.getByRole("status").textContent).toBe("Copied");
  });
});
