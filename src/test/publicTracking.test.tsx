/**
 * The page a client opens from the add-tracking link (US-047), and the helpers behind the
 * product request message, the nudge and its two-business-day timing. The function and the
 * database are covered in supabase/functions/public-link/index.test.ts and
 * supabase/tests/client_tracking_links_test.sql.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicTrackingPage, { trackingProblem } from "@/features/public-links/PublicTrackingPage";
import { publicLinkUrl } from "@/features/public-links/publicLinkApi";
import { businessDaysSince, clientTrackingUrl, isNudgeDue, trackingNudgeMessage, trackingRequestMessage } from "@/features/dashboard/shipmentTrackingModel";

const SHIPMENT = { client_name: "Glow Co", item: "product", tracking_number: null, carrier: null, shipment_status: "No tracking yet", delivered: false };
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
let fetchMock: ReturnType<typeof vi.fn>;
const renderPage = () => render(
  <MemoryRouter initialEntries={["/add-tracking/tok"]}><Routes><Route path="/add-tracking/:token" element={<PublicTrackingPage />} /></Routes></MemoryRouter>,
);
const bodyOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("add tracking page", () => {
  it("asks for the shipment by token, shows the client and the form, with no staff menu", async () => {
    fetchMock.mockImplementation(() => reply(200, SHIPMENT));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Add tracking · Glow Co" })).toBeTruthy();
    expect(bodyOf(0)).toEqual({ type: "shipment", action: "get", token: "tok" });
    expect(screen.getByLabelText("Tracking number")).toBeTruthy();
    expect(screen.getByLabelText(/Carrier/)).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the saved number as a link that opens the carrier's page in a new tab, unknown formats on the universal lookup", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...SHIPMENT, tracking_number: "1Z999AA10123456784", carrier: null }));
    const known = renderPage();
    const link = await screen.findByRole("link", { name: "1Z999AA10123456784" });
    expect(link.getAttribute("href")).toMatch(/^https:\/\/www\.ups\.com\/track/);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    known.unmount();

    fetchMock.mockImplementation(() => reply(200, { ...SHIPMENT, tracking_number: "ZZ99887766554433", carrier: "Other" }));
    renderPage();
    const odd = await screen.findByRole("link", { name: "ZZ99887766554433" });
    expect(odd.getAttribute("href")).toBe("https://t.17track.net/en#nums=ZZ99887766554433");
    expect(odd.getAttribute("target")).toBe("_blank");
    expect(odd.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("saves the number and carrier, then shows the saved state", async () => {
    fetchMock.mockImplementation((_u: string, init: { body: string }) => (JSON.parse(init.body).action === "set" ? reply(200, { ok: true }) : reply(200, SHIPMENT)));
    renderPage();
    await screen.findByLabelText("Tracking number");
    fireEvent.change(screen.getByLabelText("Tracking number"), { target: { value: " 1Z999AA10123456784 " } });
    fireEvent.change(screen.getByLabelText(/Carrier/), { target: { value: "UPS" } });
    fireEvent.click(screen.getByRole("button", { name: "Save tracking number" }));
    expect(await screen.findByTestId("saved")).toBeTruthy();
    const set = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body)).find((b) => b.action === "set");
    expect(set).toEqual({ type: "shipment", action: "set", token: "tok", tracking_number: "1Z999AA10123456784", carrier: "UPS" });
  });

  it("catches a blank or odd number before sending anything", async () => {
    fetchMock.mockImplementation(() => reply(200, SHIPMENT));
    renderPage();
    await screen.findByLabelText("Tracking number");
    fireEvent.click(screen.getByRole("button", { name: "Save tracking number" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter the tracking number.");
    fireEvent.change(screen.getByLabelText("Tracking number"), { target: { value: "<b>hi</b>" } });
    fireEvent.click(screen.getByRole("button", { name: "Save tracking number" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("does not look like a tracking number");
    expect(fetchMock.mock.calls.every((c) => JSON.parse(c[1].body).action === "get")).toBe(true);
    expect(trackingProblem("1Z999AA10123456784")).toBeNull();
    expect(trackingProblem("abc")).not.toBeNull();
  });

  it("shows the number already saved, and says when the server refuses the one entered", async () => {
    fetchMock.mockImplementation((_u: string, init: { body: string }) => (JSON.parse(init.body).action === "set" ? reply(400, { error: "invalid" }) : reply(200, { ...SHIPMENT, tracking_number: "1Z999AA10123456784", carrier: "UPS" })));
    renderPage();
    expect(await screen.findByTestId("current")).toHaveTextContent("1Z999AA10123456784 (UPS)");
    fireEvent.click(screen.getByRole("button", { name: "Save tracking number" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check the tracking number");
  });

  it("says a delivered shipment needs nothing more, with no form", async () => {
    fetchMock.mockImplementation(() => reply(200, { ...SHIPMENT, delivered: true, shipment_status: "Delivered" }));
    renderPage();
    expect(await screen.findByTestId("delivered")).toBeTruthy();
    expect(screen.queryByLabelText("Tracking number")).toBeNull();
  });

  it.each([
    [404, { error: "not_found" }, "This link is not available"],
    [429, { error: "rate_limited" }, "That was a lot of tries"],
    [500, { error: "server_error" }, "Something went wrong on our side"],
  ])("explains a %s answer plainly and shows no form", async (status, body, title) => {
    fetchMock.mockImplementation(() => reply(status, body));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.queryByLabelText("Tracking number")).toBeNull();
  });

  it("gives a way to retry after a server error", async () => {
    fetchMock.mockImplementationOnce(() => reply(500, { error: "server_error" })).mockImplementation(() => reply(200, SHIPMENT));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByLabelText("Tracking number")).toBeTruthy());
  });
});

describe("tracking request, nudge and timing", () => {
  it("builds the address on its own path", () => {
    expect(clientTrackingUrl("abc", "https://www.verdanote.com")).toBe("https://www.verdanote.com/add-tracking/abc");
    expect(publicLinkUrl("shipment", "abc", "https://x.test/")).toBe("https://x.test/add-tracking/abc");
  });

  it("puts the link in the product request message, and in the nudge", () => {
    const p = { clientName: "Glow Co", assetName: "December Asset 1", link: "https://x.test/add-tracking/abc" };
    expect(trackingRequestMessage(p)).toContain("https://x.test/add-tracking/abc");
    expect(trackingRequestMessage(p)).toContain("December Asset 1");
    expect(trackingNudgeMessage(p)).toContain("https://x.test/add-tracking/abc");
    expect(trackingNudgeMessage({ ...p, assetName: null })).not.toContain("null");
  });

  it("counts business days after the request, skipping weekends", () => {
    const friday = new Date(2026, 11, 11, 15).toISOString();
    expect(businessDaysSince(friday, new Date(2026, 11, 11, 18))).toBe(0);
    expect(businessDaysSince(friday, new Date(2026, 11, 12, 9))).toBe(0);
    expect(businessDaysSince(friday, new Date(2026, 11, 14, 9))).toBe(1);
    expect(businessDaysSince(friday, new Date(2026, 11, 15, 9))).toBe(2);
    expect(businessDaysSince(new Date(2026, 11, 14, 9).toISOString(), new Date(2026, 11, 16, 9))).toBe(2);
  });

  it("is due a nudge only for a product shipment with no number after two business days", () => {
    const base = { lane: "creator" as const, item: "product" as const, status: "No tracking yet" as const, tracking_number: null, created_at: new Date(2026, 11, 14, 9).toISOString() };
    expect(isNudgeDue(base, new Date(2026, 11, 15, 9))).toBe(false);
    expect(isNudgeDue(base, new Date(2026, 11, 16, 9))).toBe(true);
    expect(isNudgeDue({ ...base, tracking_number: "1Z999AA10123456784" }, new Date(2026, 11, 20))).toBe(false);
    expect(isNudgeDue({ ...base, status: "In transit" }, new Date(2026, 11, 20))).toBe(false);
    expect(isNudgeDue({ ...base, item: "prop" }, new Date(2026, 11, 20))).toBe(false);
    expect(isNudgeDue({ ...base, lane: "studio" }, new Date(2026, 11, 20))).toBe(false);
    expect(isNudgeDue({ ...base, tracking_number: "   " }, new Date(2026, 11, 16, 9))).toBe(true);
  });
});
