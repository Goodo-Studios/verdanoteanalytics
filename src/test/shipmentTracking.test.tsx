/**
 * Shipments > Tracking (US-021): carrier, tracking number, status, ETA and delivered date in one
 * place for creator and studio shipments.
 *
 * - Statuses: No tracking yet, In transit, Out for delivery, Delivered, Exception, Creator
 *   confirmed received; carriers USPS, FedEx, UPS, Other.
 * - "Creator confirmed received" needs no tracking number (the database dates it today and sets
 *   the linked tracking row's product stage to Delivered).
 * - "No tracking yet" for more than 3 days is listed first.
 * Row rules and the sync to creator_productions are in supabase/tests/shipment_tracking_test.sql.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadTracked: vi.fn(), saveTracked: vi.fn(), markCreatorConfirmed: vi.fn(), addTracked: vi.fn(), deleteTracked: vi.fn(), loadProductionChoices: vi.fn(), ensureClientLink: vi.fn() }));
vi.mock("@/features/dashboard/shipmentTrackingApi", () => api);
vi.mock("@/features/dashboard/api", () => ({}));

import { answerConfirm } from "@/test/productionConfirm";
import { ShipmentTrackingSection } from "@/features/dashboard/ShipmentTrackingSection";
import {
  shipmentLink, isStaleNoTracking, productStageFor, sortTracked, trackedValue, TRACKING_STATUSES, CARRIERS, type TrackedShipment,
} from "@/features/dashboard/shipmentTrackingModel";
import type { StudioShipment } from "@/features/dashboard/shipmentsModel";

const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * 86400000).toISOString();

const tracked = (id: string, extra: Partial<TrackedShipment> = {}): TrackedShipment => ({
  id, lane: "creator", client_slug: "glow", creator_production_id: `p-${id}`, item: "product", studio_shipment_id: null, description: null,
  carrier: null, tracking_number: null, status: "No tracking yet", eta: null, delivered_at: null, status_changed_at: ago(0), created_at: ago(0),
  creator_productions: { creator_name: `Creator ${id}`, asset_name: "December Asset 1", month: "2026-12" }, studio_shipments: null, ...extra,
});
const BOX: StudioShipment = {
  id: "s1", client_slug: "glow", actor_assignment_id: null, description: "Six candles", carrier: null, tracking_number: null, shipped_at: null,
  expected_delivery_at: null, delivered_at: null, delivery_notes: null, actor_assignments: null,
};

describe("shipment tracking model", () => {
  it("has the statuses and carriers from the story", () => {
    expect(TRACKING_STATUSES).toEqual(["No tracking yet", "In transit", "Out for delivery", "Delivered", "Exception", "Creator confirmed received"]);
    expect(CARRIERS).toEqual(expect.arrayContaining(["USPS", "FedEx", "UPS", "DHL", "OnTrac", "Amazon", "Other"]));
  });

  it("maps a status to the tracking row's product stage", () => {
    expect(productStageFor("No tracking yet")).toBe("Product Requested");
    expect(productStageFor("Out for delivery")).toBe("In transit");
    expect(productStageFor("Creator confirmed received")).toBe("Delivered");
    expect(productStageFor("Exception")).toBe("DELAY");
  });

  it("lists no tracking for more than 3 days first, then on the way by ETA, then delivered", () => {
    expect(isStaleNoTracking(tracked("a", { status_changed_at: ago(4) }), NOW)).toBe(true);
    expect(isStaleNoTracking(tracked("a", { status_changed_at: ago(2) }), NOW)).toBe(false);
    expect(isStaleNoTracking(tracked("a", { status: "In transit", status_changed_at: ago(9) }), NOW)).toBe(false);
    const rows = [
      tracked("done", { status: "Delivered", delivered_at: "2026-12-01" }),
      tracked("fresh", { status_changed_at: ago(1) }),
      tracked("eta", { status: "In transit", eta: "2026-12-14" }),
      tracked("old", { status_changed_at: ago(10) }),
      tracked("stale", { status_changed_at: ago(5) }),
    ];
    expect(sortTracked(rows, NOW).map((r) => r.id)).toEqual(["old", "stale", "eta", "fresh", "done"]);
  });

  it("checks typed values and links known carriers", () => {
    expect(trackedValue("tracking_number", "  ")).toBeNull();
    expect(() => trackedValue("eta", "12/20")).toThrow(/date/);
    expect(() => trackedValue("status", "")).toThrow(/status/);
    expect(shipmentLink({ carrier: null, tracking_number: "TBA312345678901" })).toEqual({ number: "TBA312345678901", carrier: "Amazon", url: "https://track.amazon.com/tracking/TBA312345678901" });
    expect(shipmentLink({ carrier: "Other", tracking_number: "1Z999AA10123456784" })?.carrier).toBe("UPS");
    expect(shipmentLink({ carrier: "UPS", tracking_number: null })).toBeNull();
  });
});

describe("Tracking box on Shipments", () => {
  beforeEach(() => {
    for (const f of Object.values(api)) f.mockReset();
    api.loadTracked.mockResolvedValue([
      tracked("new", { creator_productions: { creator_name: "Avery Stone", asset_name: "December Asset 1", month: "2026-12" }, status_changed_at: ago(1) }),
      tracked("stale", { creator_productions: { creator_name: "Blake Rivers", asset_name: null, month: "2026-12" }, status_changed_at: ago(5) }),
      tracked("studio", { lane: "studio", creator_production_id: null, studio_shipment_id: "s1", studio_shipments: { description: "Six candles" }, creator_productions: null, status: "In transit", carrier: null, tracking_number: "1Z999AA10123456784" }),
    ]);
    api.saveTracked.mockResolvedValue(undefined);
    api.markCreatorConfirmed.mockResolvedValue(undefined);
    api.addTracked.mockResolvedValue(undefined);
    api.deleteTracked.mockResolvedValue(undefined);
    api.loadProductionChoices.mockResolvedValue([{ id: "p9", month: "2026-12", creator_name: "Casey Moreno", asset_name: "December Asset 2" }]);
  });

  const renderBox = (lane: "creator" | "studio" = "creator") =>
    render(<ShipmentTrackingSection lane={lane} brands={[{ slug: "glow", name: "Glow Co", active: true, does_creators: true }]} studio={[BOX]} clientName={(s) => (s === "glow" ? "Glow Co" : s)} />);

  it("lists the shipment with no tracking for 5 days first, flagged", async () => {
    renderBox();
    await screen.findByTestId("tracked-stale");
    const rows = screen.getAllByTestId(/^tracked-/).map((el) => el.getAttribute("data-testid"));
    expect(rows).toEqual(["tracked-stale", "tracked-new"]);
    expect(screen.getByTestId("tracked-stale").getAttribute("data-stale")).toBe("true");
    expect(screen.getByText("No tracking for 5 days")).toBeTruthy();
    expect(screen.getByText(/1 with no tracking for more than 3 days/)).toBeTruthy();
  });

  it("shows a carrier error on the shipment it belongs to (US-022)", async () => {
    api.loadTracked.mockResolvedValue([
      tracked("bad", { status: "In transit", tracking_number: "BAD1", carrier_check_error: "Carrier service did not answer (network or timeout)" }),
      tracked("ok", { status: "In transit", tracking_number: "OK1" }),
    ]);
    const { unmount } = render(<ShipmentTrackingSection showCarrierErrors lane="creator" brands={[]} studio={[BOX]} clientName={(s) => s} />);
    expect(await screen.findByTestId("carrier-error-bad")).toHaveTextContent("Carrier check failed: Carrier service did not answer");
    expect(screen.queryByTestId("carrier-error-ok")).toBeNull();
    unmount();
    // Carrier tracking not set up: no error notice at all.
    renderBox();
    await screen.findByTestId("tracked-bad");
    expect(screen.queryByTestId("carrier-error-bad")).toBeNull();
  });

  it("copies the product request with the client's no-login tracking link, making the link when there is none (US-047)", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    api.ensureClientLink.mockResolvedValue("tok123");
    renderBox();
    const row = await screen.findByTestId("tracked-new");
    fireEvent.click(within(row).getByRole("button", { name: "Copy request" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(api.ensureClientLink).toHaveBeenCalledWith("new");
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain("Glow Co");
    expect(text).toContain("December Asset 1");
    expect(text).toMatch(/\/add-tracking\/tok123/);
    expect(await screen.findByRole("status")).toHaveTextContent("Product request copied");
  });

  it("uses the link already on the shipment, and has no request button on a studio shipment or a prop", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    api.loadTracked.mockResolvedValue([tracked("has", { client_token: "existing", client_added_at: ago(1) }), tracked("prop", { item: "prop" })]);
    renderBox();
    const row = await screen.findByTestId("tracked-has");
    expect(within(row).getByTestId("client-added-has")).toHaveTextContent("Client added it");
    fireEvent.click(within(row).getByRole("button", { name: "Copy request" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(api.ensureClientLink).not.toHaveBeenCalled();
    expect(writeText.mock.calls[0][0]).toContain("/add-tracking/existing");
    expect(within(screen.getByTestId("tracked-prop")).queryByRole("button", { name: "Copy request" })).toBeNull();
  });

  it("marks Creator confirmed received on a shipment with no tracking number", async () => {
    renderBox();
    const row = await screen.findByTestId("tracked-new");
    fireEvent.click(within(row).getByRole("button", { name: "Creator confirmed received" }));
    await waitFor(() => expect(api.markCreatorConfirmed).toHaveBeenCalledWith("new"));
    await waitFor(() => expect(api.loadTracked).toHaveBeenCalledTimes(2));
  });

  it("saves carrier, tracking number, status, ETA and delivered date in place", async () => {
    renderBox();
    await screen.findByTestId("tracked-new");
    fireEvent.change(screen.getByLabelText("Carrier for Avery Stone"), { target: { value: "FedEx" } });
    await waitFor(() => expect(api.saveTracked).toHaveBeenCalledWith("new", { carrier: "FedEx" }));
    const num = screen.getByLabelText("Tracking number for Avery Stone");
    fireEvent.change(num, { target: { value: " 7777 " } });
    fireEvent.blur(num);
    await waitFor(() => expect(api.saveTracked).toHaveBeenCalledWith("new", { tracking_number: "7777" }));
    fireEvent.change(screen.getByLabelText("Status for Avery Stone"), { target: { value: "Out for delivery" } });
    await waitFor(() => expect(api.saveTracked).toHaveBeenCalledWith("new", { status: "Out for delivery" }));
    fireEvent.change(screen.getByLabelText("ETA for Avery Stone"), { target: { value: "2026-12-20" } });
    await waitFor(() => expect(api.saveTracked).toHaveBeenCalledWith("new", { eta: "2026-12-20" }));
    fireEvent.change(screen.getByLabelText("Delivered date for Avery Stone"), { target: { value: "2026-12-21" } });
    await waitFor(() => expect(api.saveTracked).toHaveBeenCalledWith("new", { delivered_at: "2026-12-21" }));
  });

  it("tracks a new creator shipment against a creator tracking row", async () => {
    renderBox();
    await screen.findByTestId("tracked-new");
    fireEvent.change(screen.getByLabelText("Client for the new shipment"), { target: { value: "glow" } });
    await waitFor(() => expect(api.loadProductionChoices).toHaveBeenCalledWith("glow"));
    const pick = screen.getByLabelText("Creator tracking row");
    await within(pick).findByText("Casey Moreno - December Asset 2 (2026-12)");
    fireEvent.change(pick, { target: { value: "p9" } });
    fireEvent.change(screen.getByLabelText("Item shipped"), { target: { value: "prop" } });
    fireEvent.click(screen.getByRole("button", { name: "Track shipment" }));
    await waitFor(() => expect(api.addTracked).toHaveBeenCalledWith({ lane: "creator", client_slug: "glow", creator_production_id: "p9", item: "prop" }));
  });

  it("shows the studio lane with the same fields and no creator-confirmed option", async () => {
    renderBox("studio");
    const row = await screen.findByTestId("tracked-studio");
    expect(within(row).getByText("Six candles")).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Creator confirmed received" })).toBeNull();
    expect(within(screen.getByLabelText("Status for Goodo studio")).queryByText("Creator confirmed received")).toBeNull();
    // Only the number was typed: the carrier is detected, named and linked.
    expect(within(row).getByTestId("track-link-studio").textContent).toBe("UPS");
    expect(within(row).getByTestId("track-link-studio").getAttribute("href")).toBe("https://www.ups.com/track?loc=en_US&requester=ST&tracknum=1Z999AA10123456784");
    expect(within(row).getByText("Detected: UPS")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Client for the new shipment"), { target: { value: "glow" } });
    fireEvent.change(screen.getByLabelText("Studio shipment"), { target: { value: "s1" } });
    fireEvent.click(screen.getByRole("button", { name: "Track shipment" }));
    await waitFor(() => expect(api.addTracked).toHaveBeenCalledWith({ lane: "studio", client_slug: "glow", studio_shipment_id: "s1" }));
  });

  it("removes a tracking record after a confirm, and shows a failed save", async () => {
    api.saveTracked.mockRejectedValue(new Error("The change was not saved: the shipment is gone or you no longer have access."));
    renderBox();
    await screen.findByTestId("tracked-new");
    fireEvent.change(screen.getByLabelText("Status for Avery Stone"), { target: { value: "Exception" } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/not saved/);
    fireEvent.click(screen.getByLabelText("Stop tracking the shipment to Avery Stone"));
    await answerConfirm("Remove");
    await waitFor(() => expect(api.deleteTracked).toHaveBeenCalledWith("new"));
  });
});
