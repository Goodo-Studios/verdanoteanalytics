/**
 * The shipment log on a creator's page (US-038): every shipment to the creator from the three
 * places one can be recorded (Shipments tracking records, the Tracking table's product and prop
 * cells, the Creator pipeline delivery fields), with status, dates and the US-021 carrier link.
 * Tracking numbers are made up in each carrier's format.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildShipmentLog, type LogAssignment, type LogProduction, type LogTracked } from "@/features/dashboard/creatorShipmentLogModel";

const loadCreatorShipments = vi.fn();
vi.mock("@/features/dashboard/creatorShipmentLogApi", () => ({ loadCreatorShipments: (...a: unknown[]) => loadCreatorShipments(...a) }));
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));

import { CreatorShipmentLog } from "@/features/dashboard/CreatorShipmentLog";

const UPS = "1Z999AA10123456784";
const USPS = "9400111899223344556677";
const TODAY = "2026-12-12";
const glow = { name: "Glow Co" };

const tracked = (over: Partial<LogTracked> = {}): LogTracked => ({
  id: "t1", client_slug: "glow", item: "product", description: null, carrier: null, tracking_number: UPS, status: "In transit",
  eta: "2026-12-15", delivered_at: null, created_at: "2026-12-10T18:00:00Z", creator_production_id: "p1", clients: glow,
  creator_productions: { month: "2026-12", asset_name: "Spring hook", product: "Lip oil", prop: "Mirror" }, ...over,
});
const production = (over: Partial<LogProduction> = {}): LogProduction => ({
  id: "p1", client_slug: "glow", month: "2026-12", asset_name: "Spring hook", product: "Lip oil", product_tracking: UPS, product_eta: "2026-12-15",
  product_stage: "In transit", prop: "Mirror", prop_tracking: `USPS ${USPS}`, clients: glow, ...over,
});
const assignment = (over: Partial<LogAssignment> = {}): LogAssignment => ({
  id: "a1", client_slug: "north", tracking_number: null, product_delivered_at: "2026-11-02", delivery_notes: "Left at the door",
  next_follow_up_at: null, clients: { name: "Northwind" }, ...over,
});

describe("buildShipmentLog", () => {
  it("lists a linked shipment once, the unlinked prop from the tracking row, and the pipeline delivery", () => {
    const log = buildShipmentLog([tracked()], [production()], [assignment()], TODAY);
    expect(log.map((e) => e.key)).toEqual(["shipment:t1", "production:p1:prop", "assignment:a1"]);
    const [ship, prop, pipeline] = log;
    expect(ship).toMatchObject({ clientName: "Glow Co", what: "Product: Lip oil (Spring hook)", status: "In transit", eta: "2026-12-15", added: "2026-12-10", source: "Shipments" });
    expect(ship.links).toEqual([expect.objectContaining({ number: UPS, carrier: "UPS" })]);
    expect(prop).toMatchObject({ what: "Prop: Mirror (Spring hook)", status: "Tracking added", month: "2026-12", source: "Tracking table" });
    expect(prop.links).toEqual([expect.objectContaining({ number: USPS, carrier: "USPS" })]);
    expect(pipeline).toMatchObject({ clientName: "Northwind", status: "Delivered", delivered: true, deliveredAt: "2026-11-02", notes: "Left at the door", source: "Creator pipeline" });
  });

  it("shows a creator-confirmed shipment with no tracking number as delivered, with its date", () => {
    const [e] = buildShipmentLog([tracked({ tracking_number: null, status: "Creator confirmed received", delivered_at: "2026-12-11" })], [], [], TODAY);
    expect(e).toMatchObject({ status: "Creator confirmed received", delivered: true, deliveredAt: "2026-12-11", links: [], trackingNote: null });
  });

  it("keeps a note typed in a tracking cell when there is no number in it", () => {
    const [e] = buildShipmentLog([], [production({ product_tracking: "Already has product", product_stage: null, product_eta: null, prop_tracking: null })], [], TODAY);
    expect(e).toMatchObject({ status: "Tracking added", links: [], trackingNote: "Already has product" });
  });

  it("skips tracking rows with nothing shipped yet", () => {
    expect(buildShipmentLog([], [production({ product_tracking: null, product_stage: null, product_eta: null, prop_tracking: "  " })], [], TODAY)).toEqual([]);
  });

  it("lists shipments still on the way first, then delivered ones, newest first", () => {
    const log = buildShipmentLog(
      [
        tracked({ id: "old", status: "Delivered", delivered_at: "2026-10-01", creator_production_id: null }),
        tracked({ id: "new", status: "Delivered", delivered_at: "2026-12-01", creator_production_id: null }),
        tracked({ id: "open", status: "No tracking yet", tracking_number: null, eta: null, creator_production_id: null }),
      ],
      [], [assignment({ product_delivered_at: null, tracking_number: USPS })], TODAY,
    );
    expect(log.map((e) => e.key)).toEqual(["shipment:open", "assignment:a1", "shipment:new", "shipment:old"]);
    expect(log[1].status).toBe("In transit");
  });
});

describe("Shipments section on the creator page", () => {
  beforeEach(() => loadCreatorShipments.mockReset());
  const renderLog = () => render(<MemoryRouter><CreatorShipmentLog creatorId="c1" /></MemoryRouter>);

  it("lists every shipment with status, dates and a carrier link", async () => {
    loadCreatorShipments.mockResolvedValue(buildShipmentLog([tracked()], [production()], [assignment()], TODAY));
    renderLog();
    const region = await screen.findByRole("region", { name: "Shipments" });
    await waitFor(() => expect(within(region).getByText("Shipments (3)")).toBeTruthy());
    expect(loadCreatorShipments).toHaveBeenCalledWith("c1");
    const row = within(region).getByTestId("shipment-log-shipment:t1");
    expect(within(row).getByText("In transit")).toBeTruthy();
    expect(within(row).getByRole("link", { name: `UPS ${UPS}` }).getAttribute("href")).toContain(UPS);
    const pipeline = within(region).getByTestId("shipment-log-assignment:a1");
    expect(within(pipeline).getByText("Delivered")).toBeTruthy();
    expect(within(pipeline).getByText("Left at the door")).toBeTruthy();
    expect(within(region).getByRole("link", { name: "Shipments" }).getAttribute("href")).toBe("/employee/production/shipments");
  });

  it("says so when nothing has been shipped", async () => {
    loadCreatorShipments.mockResolvedValue([]);
    renderLog();
    expect(await screen.findByText("Nothing has been shipped to this creator yet.")).toBeTruthy();
  });

  it("shows a failed load with Try again, without an empty list", async () => {
    loadCreatorShipments.mockRejectedValueOnce(new Error("permission denied for table shipment_tracking")).mockResolvedValue([]);
    renderLog();
    expect((await screen.findByRole("alert")).textContent).toMatch(/permission denied/);
    expect(screen.queryByText("Nothing has been shipped to this creator yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing has been shipped to this creator yet.")).toBeTruthy();
  });
});
