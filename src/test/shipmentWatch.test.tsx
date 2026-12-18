/**
 * Shipment watcher on the Shipments page (US-022): the changes the daily carrier check made,
 * the carrier error shown on a shipment, and the "Check carriers now" button. The check itself is
 * tested in supabase/functions/shipment-watch/index.test.ts; the database rules in
 * supabase/tests/shipment_watch_test.sql.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadStatusEvents: vi.fn(), loadWatchConfigured: vi.fn(), runShipmentWatch: vi.fn() }));
vi.mock("@/features/dashboard/shipmentWatchApi", () => api);

import { ShipmentWatchPanel } from "@/features/dashboard/ShipmentWatchPanel";
import { carrierErrorNote, runSummary, type StatusEvent } from "@/features/dashboard/shipmentWatchModel";

const EVENT: StatusEvent = {
  id: "e1", shipment_id: "s1", client_slug: "glow", client_name: "Glow Co", contents: "product: Serum kit", recipient: "Dana",
  old_status: "In transit", new_status: "Delivered", eta: null, slack_state: "posted", created_at: "2026-12-20T18:00:00Z",
};

beforeEach(() => {
  api.loadStatusEvents.mockReset().mockResolvedValue([EVENT]);
  api.loadWatchConfigured.mockReset().mockResolvedValue(true);
  api.runShipmentWatch.mockReset();
});

describe("shipment watch model", () => {
  it("words the run result", () => {
    expect(runSummary({ status: "not_configured" })).toMatch(/not set up/);
    expect(runSummary({ status: "done", checked: 3, changed: 1, errors: 1 })).toBe("Checked 3 shipments, 1 changed, 1 could not be checked.");
    expect(runSummary({ status: "done", checked: 1, changed: 0, stoppedEarly: true })).toBe("Checked 1 shipment, 0 changed, stopped early, run again for the rest.");
    expect(runSummary({})).toMatch(/did not finish/);
  });

  it("shows a carrier error only when there is one", () => {
    expect(carrierErrorNote({ carrier_check_error: "Carrier service refused the API key" })).toBe("Carrier check failed: Carrier service refused the API key");
    expect(carrierErrorNote({ carrier_check_error: null })).toBeNull();
    expect(carrierErrorNote({})).toBeNull();
  });
});

describe("ShipmentWatchPanel", () => {
  it("shows nothing, no button and no notice, while carrier tracking is not set up, and tells the page", async () => {
    api.loadWatchConfigured.mockResolvedValue(false);
    const onConfigured = vi.fn();
    const { container } = render(<ShipmentWatchPanel onConfigured={onConfigured} />);
    await waitFor(() => expect(onConfigured).toHaveBeenCalledWith(false));
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: "Check carriers now" })).toBeNull();
    expect(api.loadStatusEvents).not.toHaveBeenCalled();
  });

  it("tells the page once carrier tracking is set up", async () => {
    const onConfigured = vi.fn();
    render(<ShipmentWatchPanel onConfigured={onConfigured} />);
    await screen.findByTestId("watch-event-e1");
    expect(onConfigured).toHaveBeenCalledWith(true);
  });

  it("lists a status change with client, contents, old and new status and the Slack outcome", async () => {
    render(<ShipmentWatchPanel />);
    const row = await screen.findByTestId("watch-event-e1");
    expect(row).toHaveTextContent("Glow Co");
    expect(row).toHaveTextContent("Serum kit");
    expect(row).toHaveTextContent("In transit to Delivered");
    expect(row).toHaveTextContent("Posted to Slack");
  });

  it("says so when nothing has changed yet", async () => {
    api.loadStatusEvents.mockResolvedValue([]);
    render(<ShipmentWatchPanel />);
    expect(await screen.findByText("No status changes from the carrier check yet.")).toBeInTheDocument();
  });

  it("runs the check on the button, says what happened, and reloads", async () => {
    api.runShipmentWatch.mockResolvedValue({ ok: true, status: "done", checked: 2, changed: 1, errors: 0 });
    const onChecked = vi.fn();
    render(<ShipmentWatchPanel onChecked={onChecked} />);
    await screen.findByTestId("watch-event-e1");
    fireEvent.click(screen.getByRole("button", { name: "Check carriers now" }));
    expect(await screen.findByText("Checked 2 shipments, 1 changed.")).toBeInTheDocument();
    expect(api.loadStatusEvents).toHaveBeenCalledTimes(2);
    expect(onChecked).toHaveBeenCalled();
  });

  it("says plainly when carrier tracking is not set up", async () => {
    api.runShipmentWatch.mockResolvedValue({ ok: true, status: "not_configured" });
    render(<ShipmentWatchPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Check carriers now" }));
    expect(await screen.findByText(/not set up yet/)).toBeInTheDocument();
  });

  it("shows an error when the check cannot run", async () => {
    api.runShipmentWatch.mockRejectedValue(new Error("The carrier check could not be run."));
    render(<ShipmentWatchPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Check carriers now" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("could not be run"));
  });
});
