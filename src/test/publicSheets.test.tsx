/**
 * The pages opened from a location link and a call sheet link (no login, view only).
 * States: valid, wrong token, revoked, expired, rate limited, error, and retry.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicLocationBoardPage from "@/features/public-links/PublicLocationBoardPage";
import PublicCallSheetPage, { POLL_MS } from "@/features/public-links/PublicCallSheetPage";
import { readFontSize, runningOrder, writeFontSize } from "@/features/public-links/callSheetLive";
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
    // Talent are sections now (US-013); the crew table keeps its Phone column.
    expect(screen.getAllByRole("columnheader", { name: "Phone" }).length).toBe(1);
    expect(screen.getByRole("region", { name: "Ada" }).textContent).toContain("555-0100");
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

// ------------------------------------------------------------------ live call sheet (US-009 to US-014)

const UUID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const LIVE = {
  ...SHEET,
  updated_at: "2026-12-01T10:42:00Z",
  talent: [
    { name: "Ada", phone: "555-0100", email: "ada@example.test", person_number: 1, call_time: "09:00:00", wardrobe: "Blue denim", talent_notes: "Bring sneakers", asset_ids: [UUID(1)] },
    { name: "Bea", phone: null, email: "bea@example.test", person_number: null, call_time: null, wardrobe: null, talent_notes: null, asset_ids: [] },
  ],
  assets: [{ id: UUID(1), name: "December Asset 1", brief_token: "b".repeat(48) }, { id: UUID(2), name: "December Asset 2", brief_token: null }],
  shots: [1, 2, 3, 4, 5].map((n) => ({ id: UUID(n), asset_id: UUID(1), description: `Shot ${n}`, est_minutes: 10, got_it: n === 1, got_it_at: n === 1 ? "2026-12-01T09:05:00Z" : null })),
  scripts: [{ asset_id: UUID(1), body: "Hi, I'm Ada and this is my morning." }],
  notes: [{ id: UUID(7), kind: "change", body: "Wi-Fi is now Loft5G", created_at: "2026-12-01T10:40:00Z" }, { id: UUID(8), kind: "note", body: "Lunch at noon", created_at: "2026-12-01T08:00:00Z" }],
  roles: { director: "Slow push-ins", production: null, camera: "Bring the slider" },
};

describe("live public call sheet", () => {
  beforeEach(() => window.localStorage.clear());

  it("shows authored shot settings inside Camera/gear without changing earlier shots", async () => {
    fetchMock.mockImplementation(() => reply(200, {
      ...LIVE,
      shots: LIVE.shots.map((shot, i) => i === 1 ? { ...shot, lens: "25mm", support: "dolly", camera_motion: "push in" } : shot),
    }));
    renderAt("/call-sheet/tok");
    const camera = await screen.findByRole("region", { name: "Camera/gear" });
    const summary = within(camera).getByRole("list", { name: "Technical shot details" });
    expect(summary.textContent).toContain("2. Shot 2 · Lens 25mm · dolly · push in");
    expect(summary.textContent).not.toContain("Shot 1");
    expect(screen.getByLabelText("Got it: Shot 1")).toBeChecked();
  });

  it("shows a section per talent person with name, email, phone, wardrobe, person number, brief and invoice links", async () => {
    fetchMock.mockImplementation(() => reply(200, LIVE));
    renderAt("/call-sheet/tok");
    const ada = await screen.findByRole("region", { name: "Person 1: Ada" });
    for (const text of ["You're person 1", "ada@example.test", "555-0100", "Blue denim", "Bring sneakers", "9:00 AM"]) expect(ada.textContent).toContain(text);
    expect(within(ada).getByRole("link", { name: "December Asset 1" }).getAttribute("href")).toBe(`${window.location.origin}/brief/${"b".repeat(48)}`);
    expect(within(ada).getByRole("link", { name: "Send your invoice" }).getAttribute("href")).toBe(`${window.location.origin}/invoice`);
    const bea = screen.getByRole("region", { name: "Bea" });
    expect(bea.textContent).toContain("Details coming");
    expect(document.body.textContent).not.toMatch(/rate note|internal note|\$\d/i);
  });

  it("lists every section in the jump menu and opens the one picked", async () => {
    fetchMock.mockImplementation(() => reply(200, LIVE));
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderAt("/call-sheet/tok");
    const menu = within(await screen.findByRole("navigation", { name: "Jump to" })).getByRole("combobox");
    const labels = within(menu).getAllByRole("option").map((o) => o.textContent);
    expect(labels).toEqual(["Pick a section", "Location", "Schedule", "Shot list", "Script", "Person 1: Ada", "Bea", "Director", "Production/props", "Camera/gear", "Crew", "Notes and changes"]);
    const director = screen.getByRole("region", { name: "Director" });
    fireEvent.click(within(director).getByText("Director"));
    expect(director.querySelector("details")?.open).toBe(false);
    fireEvent.change(menu, { target: { value: "director" } });
    expect(director.querySelector("details")?.open).toBe(true);
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(director.textContent).toContain("Slow push-ins");
  });

  it("shows the role sections with checklists not generated yet", async () => {
    fetchMock.mockImplementation(() => reply(200, LIVE));
    renderAt("/call-sheet/tok");
    expect((await screen.findByRole("region", { name: "Production/props" })).textContent).toMatch(/Details coming.*Prop checklist: Not generated yet/);
    expect(screen.getByRole("region", { name: "Camera/gear" }).textContent).toMatch(/Bring the slider.*Gear checklist: Not generated yet/);
  });

  it("remembers which sections were closed on this link", async () => {
    fetchMock.mockImplementation(() => reply(200, LIVE));
    const first = renderAt("/call-sheet/tok");
    const crew = await screen.findByRole("region", { name: "Crew" });
    fireEvent.click(within(crew).getByText("Crew"));
    expect(crew.querySelector("details")?.open).toBe(false);
    first.unmount();
    renderAt("/call-sheet/tok");
    expect((await screen.findByRole("region", { name: "Crew" })).querySelector("details")?.open).toBe(false);
    expect(screen.getByRole("region", { name: "Director" }).querySelector("details")?.open).toBe(true);
  });

  it("shows the shot list in order with times and records a tick through the link", async () => {
    fetchMock.mockImplementation((_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      return body.action === "tick" ? reply(200, { ok: true }) : reply(200, LIVE);
    });
    renderAt("/call-sheet/tok");
    const shots = await screen.findByRole("region", { name: "Shot list" });
    expect(shots.textContent).toContain("1 of 5 got");
    expect(within(shots).getByTestId(`shot-${UUID(3)}`).textContent).toMatch(/3\. Shot 3.*December Asset 1.*8:20 AM.*about 10 min/);
    fireEvent.click(within(shots).getByLabelText("Got it: Shot 3"));
    expect((within(shots).getByLabelText("Got it: Shot 3") as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => JSON.parse(i.body).action === "tick")).toBe(true));
    const tick = fetchMock.mock.calls.map(([, i]) => JSON.parse(i.body)).find((b) => b.action === "tick");
    expect(tick).toEqual({ type: "call-sheet", action: "tick", token: "tok", shot_id: UUID(3), got_it: true });
  });

  it("lets someone on set ask the strategist about one shot through the shot-check function, and shows the answer (US-058)", async () => {
    const answered = { id: "c1", shot_id: UUID(3), question: "Is this lens ok?", status: "answered", reply: "Go with the 35.", slack: "posted", created_at: "2026-12-20T10:00:00Z" };
    fetchMock.mockImplementation((url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      if (String(url).endsWith("/functions/v1/shot-check")) return body.action === "ask" ? reply(200, { ok: true, slack: "posted" }) : reply(200, { checks: [answered] });
      return reply(200, LIVE);
    });
    renderAt("/call-sheet/tok");
    const shots = await screen.findByRole("region", { name: "Shot list" });
    // One button per shot, and the answer sits under the shot it is about.
    expect(within(shots).getAllByRole("button", { name: "Check with strategist" }).length).toBeGreaterThan(1);
    expect(await within(within(shots).getByTestId(`shot-${UUID(3)}`)).findByText(/Go with the 35\./)).toBeTruthy();
    expect(within(within(shots).getByTestId(`shot-${UUID(2)}`)).queryByText(/Go with the 35\./)).toBeNull();

    fireEvent.click(within(within(shots).getByTestId(`shot-${UUID(2)}`)).getByRole("button", { name: "Check with strategist" }));
    fireEvent.change(screen.getByLabelText("Question for the strategist"), { target: { value: "Move the light?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => JSON.parse(i.body).action === "ask")).toBe(true));
    const ask = fetchMock.mock.calls.map(([, i]) => JSON.parse(i.body)).find((b) => b.action === "ask");
    expect(ask).toMatchObject({ shot_id: UUID(2), question: "Move the light?" });
    expect(typeof ask.check_id).toBe("string");
  });

  it("puts a failed tick back and says so", async () => {
    fetchMock.mockImplementation((_url: string, init: { body: string }) => (JSON.parse(init.body).action === "tick" ? reply(429, { error: "rate_limited" }) : reply(200, LIVE)));
    renderAt("/call-sheet/tok");
    const box = await screen.findByLabelText("Got it: Shot 2");
    fireEvent.click(box);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Too many ticks/);
    expect((screen.getByLabelText("Got it: Shot 2") as HTMLInputElement).checked).toBe(false);
  });

  it("picks up staff edits within 30 seconds without a reload, with the Updated marker", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let current: Record<string, unknown> = { ...LIVE, location: null };
      fetchMock.mockImplementation(() => reply(200, current));
      renderAt("/call-sheet/tok");
      expect((await screen.findByRole("region", { name: "Location" })).textContent).toContain("Location details coming");
      current = { ...LIVE, location: { ...SHEET.location, wifi: "Loft5G / sunny" }, updated_at: "2026-12-01T10:43:00Z" };
      await vi.advanceTimersByTimeAsync(POLL_MS);
      await waitFor(() => expect(screen.getByRole("region", { name: "Location" }).textContent).toContain("Loft5G / sunny"));
      const polls = fetchMock.mock.calls.map(([, i]) => JSON.parse(i.body)).filter((b) => b.refresh === true);
      expect(polls.length).toBeGreaterThan(0);
      expect(POLL_MS).toBeLessThanOrEqual(30_000);
      expect(screen.getByTestId("updated-marker").textContent).toMatch(/^Updated /);
    } finally {
      vi.useRealTimers();
    }
  });

  it("links the address to a map", async () => {
    fetchMock.mockImplementation(() => reply(200, LIVE));
    renderAt("/call-sheet/tok");
    const link = within(await screen.findByRole("region", { name: "Location" })).getByRole("link", { name: "Open in Maps" });
    expect(link.getAttribute("href")).toBe("https://www.google.com/maps/search/?api=1&query=12%20Elm%20St");
  });

  it("shows the notes and changes log newest first with time and kind", async () => {
    fetchMock.mockImplementation(() => reply(200, LIVE));
    renderAt("/call-sheet/tok");
    const log = await screen.findByRole("region", { name: "Notes and changes" });
    const items = within(log).getAllByTestId(/^note-/);
    expect(items[0].textContent).toMatch(/Change.*Wi-Fi is now Loft5G/);
    expect(items[1].textContent).toMatch(/Note.*Lunch at noon/);
  });

  it("can be shared before anything is filled in", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...SHEET, talent: [], schedule: [], crew: [], location: null, general_notes: null }));
    renderAt("/call-sheet/tok");
    expect((await screen.findByRole("region", { name: "Location" })).textContent).toContain("Location details coming");
    for (const name of ["Schedule", "Shot list", "Script", "Talent", "Director", "Crew", "Notes and changes"]) {
      expect(screen.getByRole("region", { name }).textContent).toContain("Details coming");
    }
  });

  it("keeps the script text size after a reload, from 16 to 40 px, with no sideways scroll", async () => {
    fetchMock.mockImplementation(() => reply(200, LIVE));
    const first = renderAt("/call-sheet/tok");
    await screen.findByRole("region", { name: "Script" });
    expect(screen.getByTestId("script-size").textContent).toBe("20px");
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "Larger script text" }));
    expect(screen.getByTestId("script-text").style.fontSize).toBe("32px");
    first.unmount();
    renderAt("/call-sheet/tok");
    await screen.findByRole("region", { name: "Script" });
    expect(screen.getByTestId("script-text").style.fontSize).toBe("32px");
    for (let i = 0; i < 10; i++) fireEvent.click(screen.getByRole("button", { name: "Larger script text" }));
    expect(screen.getByTestId("script-size").textContent).toBe("40px");
    for (let i = 0; i < 10; i++) fireEvent.click(screen.getByRole("button", { name: "Smaller script text" }));
    expect(screen.getByTestId("script-size").textContent).toBe("16px");
    // Long words wrap instead of pushing the page sideways.
    expect(screen.getByTestId("script-text").className).toMatch(/whitespace-pre-wrap/);
    expect(screen.getByTestId("script-text").className).toMatch(/break-words/);
  });
});

describe("prop checklist on the shared sheet (US-015)", () => {
  beforeEach(() => window.localStorage.clear());
  it("says not generated until there is a list", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...LIVE, props: { generated: false, items: [] } }));
    renderAt("/call-sheet/tok");
    expect((await screen.findByRole("region", { name: "Production/props" })).textContent).toContain("Prop checklist: Not generated yet");
  });
  it("shows the list read only with sourcing and what is still missing", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...LIVE, props: { generated: true, items: [
      { id: "p1", item: "Notepad", quantity: 2, asset_id: UUID(1), sourcing: "buy_in_person", have_it: true },
      { id: "p2", item: "Glass of water", quantity: 1, asset_id: null, sourcing: null, have_it: false },
    ] } }));
    renderAt("/call-sheet/tok");
    const section = await screen.findByRole("region", { name: "Production/props" });
    expect(within(section).getByTestId("props-status").textContent).toBe("Do we have everything? Not yet. Missing: Glass of water");
    expect(section.textContent).toMatch(/2 x Notepad.*December Asset 1 · Buy in person/);
    expect(within(section).queryByRole("checkbox")).toBeNull();
  });
  it("is green when every prop is checked", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...LIVE, props: { generated: true, items: [{ id: "p1", item: "Notepad", quantity: 1, asset_id: null, sourcing: "shipped_to_studio", have_it: true }] } }));
    renderAt("/call-sheet/tok");
    expect((await screen.findByTestId("props-status")).textContent).toBe("Do we have everything? Yes, every prop is checked.");
  });
});

describe("gear checklist on the shared sheet (US-016)", () => {
  beforeEach(() => window.localStorage.clear());
  it("says not generated until there is a list", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...LIVE, gear: { generated: false, reviewed: false, reviewed_by: null, items: [] } }));
    renderAt("/call-sheet/tok");
    expect((await screen.findByRole("region", { name: "Camera/gear" })).textContent).toContain("Gear checklist: Not generated yet");
  });
  it("shows the list read only with packed count and who reviewed it", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...LIVE, gear: { generated: true, reviewed: true, reviewed_by: "Ricky", items: [
      { id: "g1", item: "Slider", quantity: 1, category: "support", packed: true },
      { id: "g2", item: "Camera batteries (charged)", quantity: 7, category: "power", packed: false },
    ] } }));
    renderAt("/call-sheet/tok");
    const section = await screen.findByRole("region", { name: "Camera/gear" });
    expect(within(section).getByTestId("gear-status").textContent).toBe("1 of 2 packed · Reviewed by Ricky");
    expect(section.textContent).toContain("7 x Camera batteries (charged)");
    expect(within(section).queryByRole("checkbox")).toBeNull();
  });
});

describe("live call sheet helpers", () => {
  it("plans the running order from the first block and places shots in blocks", () => {
    const blocks = [{ id: "b1", label: "A", start_time: "09:00:00", end_time: "09:20:00", location: null, notes: null, talent: [], crew: [] }, { id: "b2", label: "B", start_time: "09:20:00", end_time: "10:00:00", location: null, notes: null, talent: [], crew: [] }];
    const order = runningOrder([{ est_minutes: 15 }, { est_minutes: 10 }, { est_minutes: null }], blocks, "07:00");
    expect(order.map((o) => [o.index, o.start, o.blockId])).toEqual([[1, "09:00", "b1"], [2, "09:15", "b1"], [3, "09:25", "b2"]]);
    expect(runningOrder([{ est_minutes: 5 }], [], null)[0].start).toBeNull();
  });
  it("keeps per-link memory under a hash, never the token", () => {
    window.localStorage.clear();
    writeFontSize("secret-token-value", 28);
    expect(readFontSize("secret-token-value")).toBe(28);
    expect(readFontSize("another")).toBe(20);
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("secret-token-value");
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
