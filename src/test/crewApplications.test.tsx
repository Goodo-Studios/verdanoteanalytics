/**
 * Crew applications.
 *
 * - The public form at /crewapply starts a crew draft, checks the answers before sending, sends
 *   name, email, phone, city, positions (ticked plus typed) and rates, and thanks the applicant.
 * - A field the server refuses is named in plain words.
 * - The staff page lists applications newest first, filters by position and search, shows the
 *   link to send out, flags applicants already on the crew list, and adds the rest to it.
 * The row rules and the database function are in supabase/tests/crew_applications_test.sql; the
 * edge function is in supabase/functions/public-apply/index.test.ts.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrewApplication } from "@/features/dashboard/crewApplicationsModel";

const callApply = vi.fn();
const loadCrewApplications = vi.fn();
const createCrewMember = vi.fn();

vi.mock("@/features/public-links/applyApi", () => ({
  HONEYPOT_FIELD: "company_website",
  callApply: (...a: unknown[]) => callApply(...a),
}));
vi.mock("@/features/dashboard/crewApplicationsApi", () => ({ loadCrewApplications: () => loadCrewApplications() }));
vi.mock("@/features/dashboard/crewApi", () => ({ createCrewMember: (...a: unknown[]) => createCrewMember(...a) }));
vi.mock("@/features/dashboard/api", () => ({ DashboardError: class extends Error {} }));

import PublicCrewApplyPage from "@/features/public-links/PublicCrewApplyPage";
import CrewApplicationsPage from "@/features/dashboard/CrewApplicationsPage";
import {
  applicationToCrewArgs,
  chosenPositions,
  crewApplyProblem,
  EMPTY_CREW_APPLY_FORM,
  filterCrewApplications,
} from "@/features/dashboard/crewApplicationsModel";

const app = (id: string, name: string, extra: Partial<CrewApplication> = {}): CrewApplication => ({
  id, name, email: `${id}@example.test`, phone: "555-010-2000", city: "Austin, TX", positions: ["Gaffer"], rates: "$650/day",
  notes: null, submitted_at: "2026-12-01T00:00:00Z", ...extra,
});

beforeEach(() => {
  callApply.mockReset();
  loadCrewApplications.mockReset();
  createCrewMember.mockReset();
});

describe("crew application helpers", () => {
  it("checks every required answer", () => {
    const good = { ...EMPTY_CREW_APPLY_FORM, name: "Casey", email: "casey@example.test", phone: "555 010 2000", city: "Austin", positions: ["Gaffer"], rates: "$650" };
    expect(crewApplyProblem(good)).toBeNull();
    expect(crewApplyProblem({ ...good, name: " " })).toMatch(/name/);
    expect(crewApplyProblem({ ...good, email: "nope" })).toMatch(/email/);
    expect(crewApplyProblem({ ...good, phone: "12" })).toMatch(/phone/);
    expect(crewApplyProblem({ ...good, city: "" })).toMatch(/city/);
    expect(crewApplyProblem({ ...good, positions: [] })).toMatch(/position/);
    expect(crewApplyProblem({ ...good, positions: [], other: "Drone pilot" })).toBeNull();
    expect(crewApplyProblem({ ...good, rates: " " })).toMatch(/rates/);
  });

  it("merges ticked and typed positions without repeats", () => {
    expect(chosenPositions({ ...EMPTY_CREW_APPLY_FORM, positions: ["Gaffer", "Grip"], other: "Grip, Drone pilot, " })).toEqual(["Gaffer", "Grip", "Drone pilot"]);
  });

  it("filters by position and search, newest first", () => {
    const rows = [app("a", "Old Gaffer"), app("b", "New Stylist", { positions: ["Stylist"], submitted_at: "2026-12-05T00:00:00Z" }), app("c", "Newer Gaffer", { submitted_at: "2026-12-04T00:00:00Z", city: "Dallas" })];
    expect(filterCrewApplications(rows, { search: "", position: "" }).map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(filterCrewApplications(rows, { search: "", position: "Gaffer" }).map((r) => r.id)).toEqual(["c", "a"]);
    expect(filterCrewApplications(rows, { search: "dallas", position: "" }).map((r) => r.id)).toEqual(["c"]);
  });

  it("turns an application into a crew member", () => {
    const args = applicationToCrewArgs(app("a", " Casey ", { positions: ["Gaffer", "Grip"], notes: "Has a truck" }));
    expect(args).toMatchObject({ p_name: "Casey", p_role: "Gaffer, Grip", p_rate_notes: "$650/day", p_phone: "555-010-2000", p_email: "a@example.test" });
    expect(args.p_notes).toContain("Austin, TX");
    expect(args.p_notes).toContain("Has a truck");
  });
});

describe("the public crew form", () => {
  const fill = () => {
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Casey Crew" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "casey@example.test" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "555 010 2000" } });
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Austin, TX" } });
    fireEvent.click(screen.getByLabelText("Gaffer"));
    fireEvent.click(screen.getByLabelText("Hair and makeup (MUA)"));
    fireEvent.change(screen.getByLabelText(/^Other positions/), { target: { value: "Drone pilot" } });
    fireEvent.change(screen.getByLabelText(/^Rates/), { target: { value: "$650 / 10 hr day" } });
  };

  it("starts a crew draft, sends the answers and says thank you", async () => {
    callApply.mockImplementation((body: { action: string }) => Promise.resolve(body.action === "begin" ? { ok: true, data: { draft_id: "d1" } } : { ok: true, data: { ok: true } }));
    render(<PublicCrewApplyPage />);
    await waitFor(() => expect(callApply).toHaveBeenCalledWith({ kind: "crew", action: "begin" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByText(/We got your application/)).toBeInTheDocument();
    const sent = callApply.mock.calls[1][0];
    expect(sent).toMatchObject({ kind: "crew", action: "submit", draft_id: "d1", company_website: "" });
    expect(sent.payload).toEqual({
      name: "Casey Crew", email: "casey@example.test", phone: "555 010 2000", city: "Austin, TX",
      positions: ["Gaffer", "Hair and makeup (MUA)", "Drone pilot"], rates: "$650 / 10 hr day", notes: null,
    });
  });

  it("stops a missing answer before sending", async () => {
    callApply.mockResolvedValue({ ok: true, data: { draft_id: "d1" } });
    render(<PublicCrewApplyPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Casey" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("valid email");
    expect(callApply).toHaveBeenCalledTimes(1);
  });

  it("names a field the server refused", async () => {
    callApply.mockImplementation((body: { action: string }) => Promise.resolve(body.action === "begin" ? { ok: true, data: { draft_id: "d1" } } : { ok: false, reason: "invalid", field: "phone" }));
    render(<PublicCrewApplyPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("phone number");
  });
});

describe("the staff crew applications page", () => {
  const rows = [
    app("a1", "Casey Crew", { positions: ["Gaffer", "Grip"] }),
    app("a2", "Robin Already", { email: "Robin@Example.test", positions: ["Stylist"], submitted_at: "2026-12-03T00:00:00Z" }),
  ];

  it("lists applications with the link to send, flags people already on the crew list, and adds the rest", async () => {
    loadCrewApplications.mockResolvedValue({ rows, crew: [{ email: "robin@example.test" }] });
    createCrewMember.mockResolvedValue("new-id");
    render(<MemoryRouter><CrewApplicationsPage /></MemoryRouter>);
    const table = await screen.findByRole("table", { name: "Crew applications" });
    const names = within(table).getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(names[0]).toContain("Robin Already");
    expect(names[1]).toContain("Casey Crew");
    expect(screen.getByTestId("crew-apply-link")).toHaveTextContent(/\/crewapply$/);
    expect(within(screen.getByTestId("crew-application-a2")).getByText("On crew list")).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("crew-application-a1")).getByRole("button", { name: "Add to crew" }));
    await waitFor(() => expect(createCrewMember).toHaveBeenCalledWith(expect.objectContaining({ p_name: "Casey Crew", p_role: "Gaffer, Grip" })));
    expect(await screen.findByRole("status")).toHaveTextContent("Added Casey Crew");
    expect(loadCrewApplications).toHaveBeenCalledTimes(2);
  });

  it("filters by position", async () => {
    loadCrewApplications.mockResolvedValue({ rows, crew: [] });
    render(<MemoryRouter><CrewApplicationsPage /></MemoryRouter>);
    await screen.findByRole("table", { name: "Crew applications" });
    fireEvent.change(screen.getByLabelText("Position filter"), { target: { value: "Stylist" } });
    expect(screen.getByTestId("crew-applications-count")).toHaveTextContent("1 shown · 2 in total");
  });

  it("says so when nothing has come in", async () => {
    loadCrewApplications.mockResolvedValue({ rows: [], crew: [] });
    render(<MemoryRouter><CrewApplicationsPage /></MemoryRouter>);
    expect(await screen.findByText("No crew applications yet.")).toBeInTheDocument();
  });
});
