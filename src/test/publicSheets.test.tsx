/**
 * The pages opened from a location link and a call sheet link (no login, view only).
 * States: valid, wrong token, revoked, expired, rate limited, error, and retry.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicLocationBoardPage from "@/features/public-links/PublicLocationBoardPage";
import PublicCallSheetPage from "@/features/public-links/PublicCallSheetPage";
import { describeOpens } from "@/features/public-links/linkStats";
import { publicLinkUrl } from "@/features/public-links/publicLinkApi";

const BOARD = {
  label: "Spring options", client_name: "Glow Co",
  locations: [{ location_id: "l1", name: "Loft", neighborhood: "Mission", rental_type: "house", listing_url: "https://www.airbnb.com/rooms/1", rooms: ["Kitchen"], attributes: ["Bright"], photos: [{ id: "p1", caption: "Front", url: "https://signed.example/p1.jpg" }, { id: "p2", caption: null, url: null }] }],
};
const SHEET = {
  call_time: "08:00:00", wrap_time_estimate: "5 pm", general_notes: "Bring ID", shoot_date: "2026-12-01", shoot_location: "Loft", client_name: "Glow Co",
  talent: [{ name: "Ada", phone: "555-0100", email: null }],
  location: { name: "Loft", address: "12 Elm St", entry_instructions: "Side door", parking_instructions: "Street", wifi: "net / guestpass", contact: "Host", nearest_hospital: null },
  schedule: [{ id: "b1", label: "Setup", start_time: "08:00:00", end_time: "09:00:00", location: null, notes: null, talent: [{ name: "Ada" }], crew: [{ id: "c1", name: "Bo" }] }],
  crew: [{ id: "c1", name: "Bo", role: "DP", phone: "555-0101", email: null }],
};

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const renderAt = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/locations-board/:token" element={<PublicLocationBoardPage />} />
      <Route path="/call-sheet/:token" element={<PublicCallSheetPage />} />
    </Routes>
  </MemoryRouter>,
);

describe("public location board page", () => {
  it("shows the shared locations and photos with no staff menu, and asks for the location type", async () => {
    fetchMock.mockImplementation(() => reply(200, BOARD));
    renderAt("/locations-board/tok");
    expect(await screen.findByText("Loft")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Spring options");
    expect(screen.getByAltText("Front").getAttribute("src")).toBe("https://signed.example/p1.jpg");
    expect(screen.queryByRole("navigation")).toBeNull();
    const listing = screen.getByRole("link", { name: "View listing" });
    expect(listing.getAttribute("href")).toBe("https://www.airbnb.com/rooms/1");
    expect(listing.getAttribute("target")).toBe("_blank");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ type: "location", action: "get", token: "tok" });
  });
  it.each([
    [404, { error: "not_found" }, "This link is not available"],
    [410, { error: "revoked" }, "This link has been turned off"],
    [410, { error: "expired" }, "This link has expired"],
    [429, { error: "rate_limited" }, "That was a lot of tries"],
    [500, { error: "server_error" }, "Something went wrong on our side"],
  ])("explains a %s answer plainly", async (status, body, title) => {
    fetchMock.mockImplementation(() => reply(status, body));
    renderAt("/locations-board/tok");
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.queryByText("Loft")).toBeNull();
  });
  it("shows no listing link when there is none or it is not a web address", async () => {
    const board = { ...BOARD, locations: [{ ...BOARD.locations[0], listing_url: "javascript:alert(1)" }, { ...BOARD.locations[0], location_id: "l2", name: "Barn", listing_url: null }] };
    fetchMock.mockImplementation(() => reply(200, board));
    renderAt("/locations-board/tok");
    expect(await screen.findByText("Barn")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "View listing" })).toBeNull();
  });
  it("retries after an error", async () => {
    fetchMock.mockImplementationOnce(() => reply(500, {})).mockImplementation(() => reply(200, BOARD));
    renderAt("/locations-board/tok");
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Loft")).toBeTruthy();
  });
});

describe("public call sheet page", () => {
  it("shows the day, location, schedule, talent and crew", async () => {
    fetchMock.mockImplementation(() => reply(200, SHEET));
    renderAt("/call-sheet/tok");
    expect(await screen.findByRole("heading", { level: 1, name: "Call sheet for Glow Co" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "The day" }).textContent).toContain("8:00 AM");
    // Typed on the sheet (Chloe, 2026-12-09): each filled box prints under its label, empty ones do not.
    const location = screen.getByRole("region", { name: "Location" }).textContent ?? "";
    expect(location).toContain("Entry / accessSide door");
    expect(location).toContain("Address12 Elm St");
    expect(location).not.toContain("Nearest hospital");
    expect(screen.getByRole("region", { name: "Schedule" }).textContent).toContain("Setup");
    // Traditional tables: one row per person with role, name, own call time, phone, email.
    const boRow = within(screen.getByRole("region", { name: "Crew" })).getByText("Bo").closest("tr");
    expect(boRow?.textContent).toContain("DP");
    expect(boRow?.textContent).toContain("8:00 AM");
    expect(boRow?.textContent).toContain("555-0101");
    expect(screen.getAllByRole("columnheader", { name: "Phone" }).length).toBe(2);
    // The invoice link points at the Verdanote invoice form, not the old Google Form.
    const invoice = within(screen.getByRole("region", { name: "Invoices" })).getByRole("link", { name: "Submit your invoice" });
    expect(invoice.getAttribute("href")).toBe(`${window.location.origin}/invoice`);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ type: "call-sheet", action: "get", token: "tok" });
  });
  it.each([
    [404, { error: "not_found" }, "This link is not available"],
    [410, { error: "revoked" }, "This link has been turned off"],
    [410, { error: "expired" }, "This link has expired"],
    [429, { error: "rate_limited" }, "That was a lot of tries"],
    [500, { error: "server_error" }, "Something went wrong on our side"],
  ])("explains a %s answer plainly", async (status, body, title) => {
    fetchMock.mockImplementation(() => reply(status, body));
    renderAt("/call-sheet/tok");
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
  });
});

describe("link helpers for part 2", () => {
  it("builds both links on this site with the old dashboard paths", () => {
    expect(publicLinkUrl("location", "abc", "https://app.example")).toBe("https://app.example/locations-board/abc");
    expect(publicLinkUrl("call-sheet", "abc", "https://app.example")).toBe("https://app.example/call-sheet/abc");
  });
  it("describes how often a link was opened", () => {
    const f = (iso: string) => iso.slice(0, 10);
    expect(describeOpens(undefined, f)).toBe("Not opened yet.");
    expect(describeOpens({ open_count: 2, last_opened_at: "2026-11-09T00:00:00Z" }, f)).toBe("Opened 2 times, last on 2026-11-09.");
  });
});
