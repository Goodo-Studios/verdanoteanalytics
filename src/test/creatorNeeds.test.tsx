/**
 * Monthly creator needs (US-048): the third-Monday rule, the form a strategist opens with no login,
 * and the panel on Creators. The function and database are covered in
 * supabase/functions/public-link/index.test.ts and supabase/tests/creator_needs_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadNeeds: vi.fn(), ensureNeedsLink: vi.fn() }));
vi.mock("@/features/dashboard/creatorNeedsApi", () => api);

import PublicCreatorNeedsPage from "@/features/public-links/PublicCreatorNeedsPage";
import { CreatorNeedsPanel } from "@/features/dashboard/CreatorNeedsPanel";
import {
  disclosuresText, isThirdMonday, needsFormProblem, needsMonth, needsUrl, nextThirdMonday, slackPostText, thirdMondayDay, EMPTY_NEEDS_FORM, type CreatorNeed,
} from "@/features/dashboard/creatorNeedsModel";

describe("third Monday rule", () => {
  it("finds the third Monday of a month", () => {
    expect(thirdMondayDay(2026, 11)).toBe(21); // December 2026: Mondays 7, 14, 21
    expect(thirdMondayDay(2027, 0)).toBe(18); // January 2027: Mondays 4, 11, 18
    expect(thirdMondayDay(2026, 8)).toBe(21); // September 2026 starts on a Tuesday: Mondays 7, 14, 21
    expect(thirdMondayDay(2027, 1)).toBe(15); // February 2027 starts on a Monday: 1, 8, 15
  });

  it("is true only on that Monday", () => {
    expect(isThirdMonday(new Date(2026, 11, 21))).toBe(true);
    expect(isThirdMonday(new Date(2026, 11, 14))).toBe(false);
    expect(isThirdMonday(new Date(2026, 11, 28))).toBe(false);
    expect(isThirdMonday(new Date(2026, 11, 22))).toBe(false);
    expect(isThirdMonday(new Date(2027, 1, 15))).toBe(true);
  });

  it("names the next one, and the month the request is about", () => {
    expect(nextThirdMonday(new Date(2026, 11, 18))).toBe("2026-12-21");
    expect(nextThirdMonday(new Date(2026, 11, 21))).toBe("2026-12-21");
    expect(nextThirdMonday(new Date(2026, 11, 22))).toBe("2027-01-18");
    expect(nextThirdMonday(new Date(2026, 10, 30))).toBe("2026-12-21");
    expect(needsMonth(new Date(2026, 11, 21))).toBe("2027-01");
    expect(needsMonth(new Date(2026, 0, 5))).toBe("2026-02");
  });
});

describe("creator needs helpers", () => {
  it("checks the form", () => {
    expect(needsFormProblem({ ...EMPTY_NEEDS_FORM, creators_count: "3" })).toEqual({ count: 3 });
    expect(needsFormProblem({ ...EMPTY_NEEDS_FORM, creators_count: "0" })).toEqual({ count: 0 });
    for (const bad of ["", "x", "-1", "51", "1.5"]) expect("error" in needsFormProblem({ ...EMPTY_NEEDS_FORM, creators_count: bad })).toBe(true);
    expect("error" in needsFormProblem({ ...EMPTY_NEEDS_FORM, creators_count: "1", must_haves: "x".repeat(2001) })).toBe(true);
  });

  it("builds the form address with the month, and the Slack post with one link per client", () => {
    expect(needsUrl("abc", "2027-01", "https://www.verdanote.com")).toBe("https://www.verdanote.com/creator-needs/abc?month=2027-01");
    const post = slackPostText("2027-01", [{ name: "Glow Co", token: "t1" }, { name: "Bearaby", token: "t2" }], "https://x.test");
    expect(post).toContain("January 2027");
    expect(post).toContain("- Glow Co: https://x.test/creator-needs/t1?month=2027-01");
    expect(post).toContain("- Bearaby: https://x.test/creator-needs/t2?month=2027-01");
  });

  it("words the disclosures", () => {
    expect(disclosuresText({ kids_on_camera: true, alcohol: true, other_disclosures: "pets" })).toBe("Kids on camera, Alcohol, pets");
    expect(disclosuresText({ kids_on_camera: false, alcohol: false, other_disclosures: null })).toBe("None");
  });
});

const ANSWERS = { client_name: "Glow Co", month: "2027-01", answered: false, creators_count: null, creator_type: null, must_haves: null, kids_on_camera: false, alcohol: false, other_disclosures: null };
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
let fetchMock: ReturnType<typeof vi.fn>;
const renderPage = (q = "?month=2027-01") => render(
  <MemoryRouter initialEntries={[`/creator-needs/tok${q}`]}><Routes><Route path="/creator-needs/:token" element={<PublicCreatorNeedsPage />} /></Routes></MemoryRouter>,
);
const bodies = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body));

describe("creator needs form", () => {
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks for the client's month by token and shows the client and month, with no staff menu", async () => {
    fetchMock.mockImplementation(() => reply(200, ANSWERS));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Creator needs · Glow Co" })).toBeTruthy();
    expect(screen.getByText("January 2027")).toBeTruthy();
    expect(bodies()[0]).toEqual({ type: "creator-needs", action: "get", token: "tok", month: "2027-01" });
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("saves the answers for that month", async () => {
    fetchMock.mockImplementation((_u: string, init: { body: string }) => (JSON.parse(init.body).action === "set" ? reply(200, { ok: true }) : reply(200, ANSWERS)));
    renderPage();
    await screen.findByLabelText("How many creators");
    fireEvent.change(screen.getByLabelText("How many creators"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Type of creator"), { target: { value: "moms" } });
    fireEvent.change(screen.getByLabelText("Must-haves"), { target: { value: " film at home " } });
    fireEvent.click(screen.getByLabelText("Kids on camera"));
    fireEvent.change(screen.getByLabelText(/Your first name/), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByTestId("saved")).toBeTruthy();
    expect(bodies().find((b) => b.action === "set")).toEqual({
      type: "creator-needs", action: "set", token: "tok", month: "2027-01", creators_count: 3, creator_type: "moms", must_haves: "film at home",
      kids_on_camera: true, alcohol: false, other_disclosures: null, answered_by: "Sam",
    });
  });

  it("fills in earlier answers and refuses a blank count before sending", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...ANSWERS, answered: true, creators_count: 2, creator_type: "fitness", alcohol: true }));
    renderPage();
    await waitFor(() => expect((screen.getByLabelText("How many creators") as HTMLInputElement).value).toBe("2"));
    expect((screen.getByLabelText("Type of creator") as HTMLInputElement).value).toBe("fitness");
    expect((screen.getByLabelText("Alcohol") as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByLabelText("How many creators"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter how many creators");
    expect(bodies().every((b) => b.action === "get")).toBe(true);
  });

  it("uses next month when the address has no month, and explains a bad link", async () => {
    fetchMock.mockImplementation(() => reply(200, ANSWERS));
    renderPage("");
    await screen.findByLabelText("How many creators");
    expect(bodies()[0].month).toBe(needsMonth(new Date()));
  });

  it.each([
    [404, { error: "not_found" }, "This link is not available"],
    [429, { error: "rate_limited" }, "That was a lot of tries"],
    [500, { error: "server_error" }, "Something went wrong on our side"],
  ])("explains a %s answer plainly and shows no form", async (status, body, title) => {
    fetchMock.mockImplementation(() => reply(status, body));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.queryByLabelText("How many creators")).toBeNull();
  });
});

describe("creator needs panel", () => {
  const month = needsMonth(new Date());
  const need = (extra: Partial<CreatorNeed> = {}): CreatorNeed => ({
    id: "n1", client_slug: "glow", month, creators_count: 3, creator_type: "moms", must_haves: "film at home", kids_on_camera: true, alcohol: false,
    other_disclosures: null, answered_by: "Sam", answered_at: "2026-12-21T10:00:00Z", ...extra,
  });
  const CLIENTS = [{ slug: "glow", name: "Glow Co" }, { slug: "bear", name: "Bearaby" }];

  beforeEach(() => {
    api.loadNeeds.mockReset();
    api.ensureNeedsLink.mockReset();
    api.loadNeeds.mockResolvedValue([need(), need({ id: "old", client_slug: "bear", month: "2020-01" })]);
    api.ensureNeedsLink.mockImplementation((slug: string) => Promise.resolve(`token-${slug}`));
  });

  it("shows each client's answer for next month and who has not answered", async () => {
    render(<CreatorNeedsPanel clients={CLIENTS} />);
    const row = await screen.findByTestId("need-answer-glow");
    expect(row).toHaveTextContent("3 creators, moms. Disclosures: Kids on camera.");
    expect(row).toHaveTextContent("Must-haves: film at home");
    expect(within(screen.getByTestId("need-bear")).getByText("Not answered yet")).toBeTruthy();
    expect(screen.getByTestId("needs-progress")).toHaveTextContent("1 of 2 clients answered");
    expect(api.loadNeeds).toHaveBeenCalledWith(month);
  });

  it("copies a client's form link, making it on first use", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<CreatorNeedsPanel clients={CLIENTS} />);
    await screen.findByTestId("need-glow");
    fireEvent.click(within(screen.getByTestId("need-glow")).getByRole("button", { name: "Copy form link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(api.ensureNeedsLink).toHaveBeenCalledWith("glow");
    expect(writeText.mock.calls[0][0]).toContain(`/creator-needs/token-glow?month=${month}`);
    expect(await screen.findByRole("status")).toHaveTextContent("Glow Co form link copied.");
  });

  it("copies the whole Slack post, one link per client", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<CreatorNeedsPanel clients={CLIENTS} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy the Slack post" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain("- Glow Co:");
    expect(text).toContain("- Bearaby:");
    expect(text).toContain("token-bear");
  });

  it("says when answers could not load, and when a link could not be made", async () => {
    api.loadNeeds.mockRejectedValue(new Error("boom"));
    render(<CreatorNeedsPanel clients={CLIENTS} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load creator needs.");
    api.ensureNeedsLink.mockRejectedValue(new Error("Only staff can make a creator needs link."));
    fireEvent.click(within(screen.getByTestId("need-glow")).getByRole("button", { name: "Copy form link" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Only staff"));
  });
});
