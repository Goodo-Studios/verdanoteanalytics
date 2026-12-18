/**
 * US-055: the talent-only page opened from a person's own link. It shows that person's details and
 * nothing about crew or other talent, and it says so plainly when the link is off.
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicTalentPage from "@/features/public-links/PublicTalentPage";
import { publicLinkUrl } from "@/features/public-links/publicLinkApi";

const PAGE = {
  first_name: "Ada", person_number: 2, client_name: "Glow Co", shoot_date: "2099-12-04", call_time: "09:00:00", wrap_time_estimate: "5 pm",
  wardrobe: "Blue denim", talent_notes: "Bring sneakers", updated_at: null,
  location: { name: "Loft", address: "12 Elm St", entry_instructions: "Ring twice", parking_instructions: "Street, no permit", nearest_hospital: null },
  assets: [{ name: "Studio demo", script: "Say hello", brief_token: "b".repeat(48) }],
  schedule: [{ label: "Hair", start_time: "08:00:00", end_time: "09:00:00", location: "Trailer", notes: null }],
};

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const open = () => render(
  <MemoryRouter initialEntries={["/talent-page/tok"]}>
    <Routes><Route path="/talent-page/:token" element={<PublicTalentPage />} /></Routes>
  </MemoryRouter>,
);

describe("public talent page", () => {
  it("shows the person's own call time, parking, wardrobe, script and brief link, with no staff menu", async () => {
    fetchMock.mockImplementation(() => reply(200, PAGE));
    open();
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Hi Ada");
    expect(screen.getByTestId("talent-basics").textContent).toContain("9:00 AM");
    expect(screen.getByTestId("talent-basics").textContent).toContain("Blue denim");
    expect(screen.getByTestId("talent-location").textContent).toContain("Street, no permit");
    expect(screen.getByTestId("talent-schedule").textContent).toContain("Hair");
    expect(screen.getByText("Say hello")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the brief" }).getAttribute("href")).toBe(publicLinkUrl("brief", "b".repeat(48)));
    expect(screen.queryByRole("navigation")).toBeNull();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body).toEqual({ type: "talent", action: "get", token: "tok" });
  });

  it("shows no crew, other-talent or rate wording", async () => {
    fetchMock.mockImplementation(() => reply(200, PAGE));
    open();
    await screen.findByTestId("talent-basics");
    const text = document.body.textContent ?? "";
    for (const bad of ["Crew", "Rate", "Internal", "phone", "Wi-Fi"]) expect(text).not.toContain(bad);
  });

  it("says plainly when the link is turned off or unknown", async () => {
    fetchMock.mockImplementation(() => reply(410, { error: "revoked" }));
    open();
    expect(await screen.findByText("This link has been turned off")).toBeTruthy();
  });
});
