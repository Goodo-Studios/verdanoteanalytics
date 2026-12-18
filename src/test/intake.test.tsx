/**
 * US-056: the pre-pro intake form. Required fields, red markers, prefill that never overwrites,
 * and the page opening on the filled form. The form's fields come from one config file.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_INTAKE_FIELDS, INTAKE_FORM } from "@/features/dashboard/intakeFormConfig";
import { cleanAnswers, intakeStatus, linkLines, missingSummary, planIsEmpty, planSummary, prefillPlan, splitLines } from "@/features/dashboard/intakeModel";

const api = { loadIntakeShoots: vi.fn(), saveIntake: vi.fn(), previewPrefill: vi.fn(), applyPrefill: vi.fn() };
vi.mock("@/features/dashboard/intakeApi", () => ({
  loadIntakeShoots: (d: string) => api.loadIntakeShoots(d),
  saveIntake: (...a: unknown[]) => api.saveIntake(...a),
  previewPrefill: (...a: unknown[]) => api.previewPrefill(...a),
  applyPrefill: (...a: unknown[]) => api.applyPrefill(...a),
}));

import PreProPage from "@/features/dashboard/PreProPage";

const required = ALL_INTAKE_FIELDS.filter((f) => f.required);
const allRequired = Object.fromEntries(required.map((f) => [f.key, "x"]));

describe("intake config", () => {
  it("has Chloe's and Ricky's sections, unique keys, and select options", () => {
    expect(INTAKE_FORM.map((s) => s.id)).toEqual(["chloe", "ricky"]);
    const keys = ALL_INTAKE_FIELDS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const f of ALL_INTAKE_FIELDS.filter((x) => x.type === "select")) expect((f.options ?? []).length).toBeGreaterThan(1);
  });

  it("keeps every key the first release stored answers under", () => {
    const keys = ALL_INTAKE_FIELDS.map((f) => f.key);
    for (const k of ["location_type", "location_must_haves", "location_address", "talent_spec", "talent_skills", "talent_pets", "hours_needed", "props", "wardrobe", "special_requests", "product", "product_quantity",
      "vibe", "mood", "references", "shot_list", "deliverables", "aspect_ratios", "schedule_constraints"]) expect(keys).toContain(k);
  });

  it("covers what Chloe and Ricky asked for on the call, in the order they asked", () => {
    const chloe = INTAKE_FORM[0].fields.map((f) => f.key);
    const ricky = INTAKE_FORM[1].fields.map((f) => f.key);
    for (const k of ["talent_gender", "talent_age", "talent_count", "talent_skills", "talent_pets", "location_type", "location_must_haves", "hours_needed", "props", "wardrobe", "special_requests", "product", "product_quantity", "tentative_date", "talent_block"]) expect(chloe).toContain(k);
    for (const k of ["vibe", "visuals", "mood", "references", "shot_list", "deliverables", "aspect_ratios", "location_look", "schedule_constraints", "gear_requests", "crew_requests"]) expect(ricky).toContain(k);
    // Chloe: location, then talent, then hours, then props, then special requests.
    const order = ["location_type", "talent_gender", "hours_needed", "props", "special_requests"].map((k) => chloe.indexOf(k));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Ricky: the look first, then shots, then deliverables, then schedule.
    const lookFirst = ["vibe", "mood", "shot_list", "deliverables", "schedule_constraints"].map((k) => ricky.indexOf(k));
    expect(lookFirst).toEqual([...lookFirst].sort((a, b) => a - b));
  });

  it("gives every question a short plain hint and marks both lists as drafts", () => {
    for (const f of ALL_INTAKE_FIELDS) {
      expect(f.help, f.key).toBeTruthy();
      expect((f.help ?? "").length, f.key).toBeLessThanOrEqual(200);
      expect(f.help, f.key).not.toContain("\u2014");
    }
    expect(INTAKE_FORM.every((s) => s.draft === true)).toBe(true);
  });

  it("has a select label that is safe to use as a pattern for every required select", () => {
    for (const f of ALL_INTAKE_FIELDS.filter((x) => x.required && x.type === "select")) expect(f.label).toMatch(/^[A-Za-z ]+$/);
  });
});

describe("intake status", () => {
  it("lists missing required answers and is complete only when every required one is filled", () => {
    expect(intakeStatus({}).empty).toBe(true);
    expect(missingSummary(intakeStatus({}))).toBe("Pre-pro form not started");
    const partial = intakeStatus({ vibe: "Warm", mood: "  " });
    expect(partial.empty).toBe(false);
    expect(partial.missing.map((f) => f.key)).not.toContain("vibe");
    expect(partial.missing.map((f) => f.key)).toContain("mood");
    expect(missingSummary(partial)).toMatch(/^Pre-pro form: \d+ required answers? missing$/);
    expect(intakeStatus(allRequired).complete).toBe(true);
    expect(missingSummary(intakeStatus(allRequired))).toBe("Pre-pro form complete");
  });

  it("optional fields never count as missing", () => {
    const optional = ALL_INTAKE_FIELDS.filter((f) => !f.required);
    expect(optional.length).toBeGreaterThan(0);
    expect(intakeStatus(allRequired).missing).toEqual([]);
  });

  it("cleans stored answers to short strings", () => {
    expect(cleanAnswers({ a: "x", b: 5, c: { no: 1 }, d: null, e: "y".repeat(5000) })).toEqual({ a: "x", b: "5", e: "y".repeat(4000) });
    expect(cleanAnswers(null)).toEqual({});
    expect(cleanAnswers([1])).toEqual({});
  });

  it("splits lines and keeps only web links", () => {
    expect(splitLines("- one\n2) two\n\n  three ")).toEqual(["one", "two", "three"]);
    expect(linkLines("https://a.example\nnot a link\nHTTP://b.example")).toEqual(["https://a.example", "HTTP://b.example"]);
  });
});

describe("prefill plan", () => {
  const answers = { hours_needed: "8 hours", special_requests: "Quiet set\nNo flash", wardrobe: "Blue denim", props: "Mug\n- Notepad\nmug", shot_list: "Wide of kitchen\nClose-up of label", location_address: "12 Elm St" };
  const empty = { general_notes: null, location_address: null, props: [] as string[], shotCount: 0 };

  it("fills notes, address, props (deduplicated) and shots on an empty call sheet", () => {
    const plan = prefillPlan(answers, empty);
    expect(plan.general_notes).toContain("Hours needed on set: 8 hours");
    expect(plan.general_notes).toContain("Special requests: Quiet set; No flash");
    expect(plan.general_notes).toContain("Wardrobe: Blue denim");
    expect(plan.location_address).toBe("12 Elm St");
    expect(plan.props).toEqual(["Mug", "Notepad"]);
    expect(plan.shots).toEqual(["Wide of kitchen", "Close-up of label"]);
    expect(planSummary(plan)).toBe("Fills general notes, the address, 2 props, 2 shots.");
  });

  it("never overwrites what a person already wrote", () => {
    const plan = prefillPlan(answers, { general_notes: "Bring ID", location_address: "99 Oak Ave", props: ["Mug", "notepad"], shotCount: 3 });
    expect(plan.general_notes).toBeUndefined();
    expect(plan.location_address).toBeUndefined();
    expect(plan.props).toEqual([]);
    expect(plan.shots).toEqual([]);
    expect(planIsEmpty(plan)).toBe(true);
    expect(planSummary(plan)).toContain("Nothing new");
  });

  it("adds only the props that are not already listed", () => {
    expect(prefillPlan(answers, { ...empty, props: ["MUG"] }).props).toEqual(["Notepad"]);
  });

  it("does nothing for an empty form", () => {
    expect(planIsEmpty(prefillPlan({}, empty))).toBe(true);
  });
});

const shoot = (id: string, name: string, answers: Record<string, string> = {}) => ({ id, client_slug: name.toLowerCase(), client_name: name, shoot_date: "2099-12-04", location: null, answers });

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
});

const renderPage = (path = "/production/pre-pro") => render(<MemoryRouter initialEntries={[path]}><PreProPage /></MemoryRouter>);

describe("PreProPage", () => {
  it("opens on the next shoot's filled form with required gaps in red", async () => {
    api.loadIntakeShoots.mockResolvedValue([shoot("s1", "Harbor", { vibe: "Warm and eclectic", mood: "Cozy" }), shoot("s2", "Pine")]);
    renderPage();
    const view = await screen.findByTestId("meeting-view");
    expect(within(view).getByText("Warm and eclectic")).toBeTruthy();
    expect(screen.getByTestId("prepro-status").textContent).toMatch(/required answers? missing/);
    expect(screen.getByTestId("prepro-missing").textContent).toContain("Deliverables");
    expect(within(view).getAllByText("Missing").length).toBeGreaterThan(0);
    expect(screen.getByTestId("prepro-shoot-s2").textContent).toContain("not started");
    // Both lists are drafts until Chloe and Ricky confirm them, and the page says so.
    expect(within(view).getByText("Draft: Chloe to confirm")).toBeTruthy();
    expect(within(view).getByText("Draft: Ricky to confirm")).toBeTruthy();
  });

  it("edits the form, saves every answer and clears the red marker when complete", async () => {
    api.loadIntakeShoots.mockResolvedValue([shoot("s1", "Harbor")]);
    api.saveIntake.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Edit form" }));
    for (const f of required) {
      const el = screen.queryByTestId(`intake-${f.key}`) as HTMLInputElement | null;
      if (el) fireEvent.change(el, { target: { value: f.type === "number" ? "2" : "filled" } });
      else fireEvent.change(screen.getByLabelText(new RegExp(`^${f.label}`)), { target: { value: f.options?.[0] ?? "filled" } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Save answers" }));
    await waitFor(() => expect(api.saveIntake).toHaveBeenCalledTimes(1));
    expect(api.saveIntake.mock.calls[0][0]).toBe("s1");
    expect(Object.keys(api.saveIntake.mock.calls[0][1] as object).sort()).toEqual(required.map((f) => f.key).sort());
    await waitFor(() => expect(screen.getByTestId("prepro-status").textContent).toBe("Pre-pro form complete"));
  });

  it("previews and applies the prefill, and says when the shoot has no call sheet", async () => {
    api.loadIntakeShoots.mockResolvedValue([shoot("s1", "Harbor", { props: "Mug" })]);
    api.previewPrefill.mockResolvedValueOnce({ sheetId: null, plan: null }).mockResolvedValueOnce({ sheetId: "cs1", plan: { props: ["Mug"], shots: [] } });
    api.applyPrefill.mockResolvedValue(true);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "See what it would fill" }));
    expect((await screen.findByTestId("prefill-preview")).textContent).toContain("no call sheet yet");
    fireEvent.click(screen.getByRole("button", { name: "See what it would fill" }));
    await waitFor(() => expect(screen.getByTestId("prefill-preview").textContent).toBe("Fills 1 prop."));
    fireEvent.click(screen.getByRole("button", { name: "Prefill call sheet" }));
    await screen.findByText("Call sheet filled from the form.");
    expect(api.applyPrefill).toHaveBeenCalledWith("s1", { props: "Mug" });
  });

  it("shows an error state when shoots cannot load", async () => {
    api.loadIntakeShoots.mockRejectedValue(new Error("down"));
    renderPage();
    expect(await screen.findByText("down")).toBeTruthy();
  });
});
