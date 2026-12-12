/**
 * Crew applications.
 *
 * - The public form at /crewapply starts a crew draft, checks the answers before sending, sends
 *   name, email, phone, city, positions (ticked plus typed) and rates, and thanks the applicant.
 * - A field the server refuses is named in plain words.
 * - An optional resume (PDF or Word, up to 10 MB) is checked before upload, sent to its signed
 *   address, and its path goes with the answers (US-027). Staff download it from the list.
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
const prepareUpload = vi.fn();
const resumeDownloadLink = vi.fn();
const loadCrewApplications = vi.fn();
const createCrewMember = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/features/public-links/applyApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/public-links/applyApi")>()),
  callApply: (...a: unknown[]) => callApply(...a),
  prepareUpload: (...a: unknown[]) => prepareUpload(...a),
}));
vi.mock("@/features/dashboard/crewApplicationsApi", () => ({
  loadCrewApplications: () => loadCrewApplications(),
  resumeDownloadLink: (...a: unknown[]) => resumeDownloadLink(...a),
}));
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
  safeHttpLink,
} from "@/features/dashboard/crewApplicationsModel";

const app = (id: string, name: string, extra: Partial<CrewApplication> = {}): CrewApplication => ({
  id, name, email: `${id}@example.test`, phone: "555-010-2000", city: "Austin, TX", positions: ["Gaffer"], rates: "$650/day",
  notes: null, gear: null, experience: null, experience_link: null, resume_path: null, resume_name: null, submitted_at: "2026-12-01T00:00:00Z", ...extra,
});

beforeEach(() => {
  callApply.mockReset();
  prepareUpload.mockReset();
  resumeDownloadLink.mockReset();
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
    expect(crewApplyProblem({ ...good, experienceLink: "https://example.test/reel" })).toBeNull();
    expect(crewApplyProblem({ ...good, experienceLink: "my reel" })).toMatch(/link/);
    expect(crewApplyProblem({ ...good, experienceLink: "javascript:alert(1)" })).toMatch(/link/);
  });

  it("only treats http(s) links as links", () => {
    expect(safeHttpLink(" https://imdb.example/name/1 ")).toBe("https://imdb.example/name/1");
    expect(safeHttpLink("http://reel.example/x")).toBe("http://reel.example/x");
    expect(safeHttpLink("javascript:alert(1)//x.y")).toBeNull();
    expect(safeHttpLink("data:text/html,hi.there")).toBeNull();
    expect(safeHttpLink("")).toBeNull();
    expect(safeHttpLink(null)).toBeNull();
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
    const args = applicationToCrewArgs(app("a", " Casey ", { positions: ["Gaffer", "Grip"], notes: "Has a truck", gear: "Aputure 600d", experience_link: "https://reel.example/casey" }));
    expect(args).toMatchObject({ p_name: "Casey", p_role: "Gaffer, Grip", p_rate_notes: "$650/day", p_phone: "555-010-2000", p_email: "a@example.test" });
    expect(args.p_notes).toContain("Austin, TX");
    expect(args.p_notes).toContain("Has a truck");
    expect(args.p_notes).toContain("Gear: Aputure 600d");
    expect(args.p_notes).toContain("Work: https://reel.example/casey");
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
      positions: ["Gaffer", "Hair and makeup (MUA)", "Drone pilot"], rates: "$650 / 10 hr day",
      gear: null, experience: null, experience_link: null, notes: null, resume_path: null, resume_name: null,
    });
  });

  it("sends gear, experience and the work link", async () => {
    callApply.mockImplementation((body: { action: string }) => Promise.resolve(body.action === "begin" ? { ok: true, data: { draft_id: "d1" } } : { ok: true, data: { ok: true } }));
    render(<PublicCrewApplyPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
    fill();
    expect(screen.getByLabelText(/^Any gear you own/)).toHaveAttribute("placeholder", "Camera bodies, lenses, lights, audio, grip");
    fireEvent.change(screen.getByLabelText(/^Any gear you own/), { target: { value: "Aputure 600d, two C-stands" } });
    fireEvent.change(screen.getByLabelText(/^Previous experience/), { target: { value: "5 years gaffing commercials" } });
    fireEvent.change(screen.getByLabelText(/^Portfolio, résumé, IMDb or reel link/), { target: { value: " https://reel.example/casey " } });
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByText(/We got your application/)).toBeInTheDocument();
    expect(callApply.mock.calls[1][0].payload).toMatchObject({
      gear: "Aputure 600d, two C-stands", experience: "5 years gaffing commercials", experience_link: "https://reel.example/casey",
    });
  });

  it("stops a link that is not a web address", async () => {
    callApply.mockResolvedValue({ ok: true, data: { draft_id: "d1" } });
    render(<PublicCrewApplyPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
    fill();
    fireEvent.change(screen.getByLabelText(/^Portfolio, résumé, IMDb or reel link/), { target: { value: "my reel" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("check the link");
    expect(callApply).toHaveBeenCalledTimes(1);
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

  it("shows gear, experience and a safe work link on each application", async () => {
    loadCrewApplications.mockResolvedValue({
      rows: [
        app("g1", "Casey Crew", { gear: "Aputure 600d", experience: "5 years gaffing", experience_link: "https://reel.example/casey" }),
        app("g2", "Bad Link", { experience_link: "javascript:alert(1)//x.y", submitted_at: "2026-11-01T00:00:00Z" }),
      ],
      crew: [],
    });
    render(<MemoryRouter><CrewApplicationsPage /></MemoryRouter>);
    await screen.findByRole("table", { name: "Crew applications" });
    const casey = screen.getByTestId("crew-application-g1");
    expect(casey).toHaveTextContent("Gear: Aputure 600d");
    expect(casey).toHaveTextContent("Experience: 5 years gaffing");
    expect(within(casey).getByRole("link", { name: "https://reel.example/casey" })).toHaveAttribute("href", "https://reel.example/casey");
    const bad = screen.getByTestId("crew-application-g2");
    expect(within(bad).queryByRole("link", { name: /javascript/ })).toBeNull();
    expect(bad).toHaveTextContent("None given");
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

describe("crew resume (US-027)", () => {
  const DRAFT = "11111111-1111-4111-8111-111111111111";
  const pdf = (name: string, type: string, size = 2048) => {
    const file = new File(["%PDF"], name, { type });
    Object.defineProperty(file, "size", { value: size });
    return file;
  };
  const fillCrew = () => {
    for (const [label, value] of [["Your name", "Casey"], ["Email", "casey@example.test"], ["Phone", "555 010 2000"], ["City", "Austin"]] as const) {
      fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } });
    }
    fireEvent.click(screen.getByLabelText("Gaffer"));
    fireEvent.change(screen.getByLabelText("Rates", { exact: false }), { target: { value: "$650" } });
  };

  it("checks the file first, uploads a PDF to its signed address, and sends its path and name", async () => {
    callApply.mockImplementation((b: { action: string }) => Promise.resolve(b.action === "begin" ? { ok: true, data: { draft_id: DRAFT } } : { ok: true, data: { ok: true } }));
    const path = `applications/${DRAFT}/resume/abc.pdf`;
    const sendFile = vi.fn((onProgress?: (f: number) => void) => { onProgress?.(1); return Promise.resolve(true); });
    prepareUpload.mockResolvedValue({ ok: true, data: { file: { path, name: "Casey CV.pdf", size: 2048, mime: "application/pdf" }, send: sendFile, abort: vi.fn() } });
    render(<PublicCrewApplyPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
    const input = screen.getByLabelText(/^Resume/);
    fireEvent.change(input, { target: { files: [pdf("cv.png", "image/png")] } });
    expect((await screen.findByRole("alert")).textContent).toBe("Please use a PDF or Word file for your resume.");
    fireEvent.change(input, { target: { files: [pdf("big.pdf", "application/pdf", 11 * 1024 * 1024)] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("That resume is over 10 MB. Please use a smaller file."));
    expect(prepareUpload).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [pdf("Casey CV.pdf", "application/pdf")] } });
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(prepareUpload).toHaveBeenCalledWith("crew", DRAFT, "resume", expect.any(File));
    expect(screen.getByLabelText(/^Resume: Casey CV.pdf/)).toBeTruthy();
    fillCrew();
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByText(/We got your application/)).toBeTruthy();
    const submit = callApply.mock.calls.map((c) => c[0]).find((b) => b.action === "submit");
    expect(submit.payload.resume_path).toBe(path);
    expect(submit.payload.resume_name).toBe("Casey CV.pdf");
  });

  it("sends no resume when none was added, and names a resume the server could not find", async () => {
    callApply.mockImplementation((b: { action: string }) => Promise.resolve(b.action === "begin" ? { ok: true, data: { draft_id: DRAFT } } : { ok: false, reason: "invalid", field: "resume" }));
    render(<PublicCrewApplyPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
    fillCrew();
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Your resume did not arrive. Please add it again.");
    const submit = callApply.mock.calls.map((c) => c[0]).find((b) => b.action === "submit");
    expect(submit.payload.resume_path).toBeNull();
  });

  it("gives staff a download for an application with a resume", async () => {
    loadCrewApplications.mockResolvedValue({ rows: [app("a1", "Casey", { resume_path: "applications/a1/resume/abc.pdf", resume_name: "Casey CV.pdf" }), app("a2", "Drew")], crew: [] });
    resumeDownloadLink.mockResolvedValue("https://signed.example/cv");
    render(<MemoryRouter><CrewApplicationsPage /></MemoryRouter>);
    const button = await screen.findByRole("button", { name: "Download resume (Casey CV.pdf)" });
    expect(screen.getAllByRole("button", { name: /Download resume/ })).toHaveLength(1);
    fireEvent.click(button);
    await waitFor(() => expect(resumeDownloadLink).toHaveBeenCalledWith("applications/a1/resume/abc.pdf", "Casey CV.pdf"));
  });
});
