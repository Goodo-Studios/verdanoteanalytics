/**
 * Production > Overview (US-039): every active client's production status on one page.
 *
 * - One row per active client: next shoot date, assets linked to upcoming shoots, open call
 *   sheets, and creators not green in this month's tracking.
 * - Each number links to the page it counts, filtered to that client.
 */
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadProductionOverview: vi.fn() }));
const loadBrandsAndTeam = vi.fn();
vi.mock("@/features/dashboard/productionOverviewApi", () => api);
vi.mock("@/features/dashboard/api", () => ({ loadBrandsAndTeam: () => loadBrandsAndTeam() }));
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/builder" }));

import ProductionOverviewPage from "@/features/dashboard/ProductionOverviewPage";
import { currentMonth, isoDay, type TrackingRow } from "@/features/dashboard/creatorTrackingModel";
import { overviewLinks, overviewRows, shootInvolvesClient, type OverviewShoot } from "@/features/dashboard/productionOverviewModel";

const shoot = (id: string, date: string, extra: Partial<OverviewShoot> = {}): OverviewShoot => ({ id, client_slug: "bearaby", shoot_date: date, call_sheets: [], shoot_assets: [], ...extra });
const row = (id: string, extra: Partial<TrackingRow> = {}): TrackingRow => ({
  id, month: "2026-12", client_slug: "bearaby", clickup_task_id: null, asset_name: null, creator_id: null, creator_name: `Creator ${id}`,
  creator_email: null, shipping_address: null, contract_link: null, contract_start: null, contract_stage: null, gusto_status: null, theme: null,
  product: null, product_tracking: null, product_eta: null, product_stage: null, prop: null, prop_tracking: null, brief_sent: false,
  upload_link: null, upload_link_sent: false, upload_link_sent_at: null, brief_opened_at: null, footage_due: null, footage_received: null, reminder_3d: null, reminder_1d: null, reminder_today: null, status: null,
  payment: null, completed: false, position: 0, created_at: "2026-12-01T00:00:00Z", ...extra,
});
const GREEN: Partial<TrackingRow> = {
  contract_stage: "Contracted", gusto_status: "In Gusto", product_stage: "Delivered", brief_sent: true, upload_link_sent: true,
  footage_due: "2026-12-05", footage_received: "2026-12-04", status: "footage approved", payment: "Paid",
};
const CLIENTS = [
  { slug: "bearaby", name: "Bearaby", active: true },
  { slug: "natural-dog", name: "Natural Dog Company", active: true },
  { slug: "smokeshow", name: "Smokeshow", active: true },
  { slug: "gone", name: "Gone Brand", active: false },
];
const TODAY = "2026-12-12";

describe("production overview model", () => {
  const shoots = [
    shoot("past", "2026-12-08", { call_sheets: [{ id: "old", revoked: false }] }),
    shoot("dec15", "2026-12-15", {
      call_sheets: [{ id: "cs1", revoked: false }, { id: "cs0", revoked: true }],
      shoot_assets: [{ clickup_task_id: "b1", client_slug: "bearaby" }, { clickup_task_id: "b2", client_slug: "bearaby" }, { clickup_task_id: "n1", client_slug: "natural-dog" }],
    }),
    shoot("jan", "2027-01-09", { client_slug: "smokeshow", call_sheets: [{ id: "cs2", revoked: false }], shoot_assets: [{ clickup_task_id: "b1", client_slug: "bearaby" }] }),
  ];

  it("counts a shoot for a client when it is theirs or shoots one of their assets", () => {
    expect(shootInvolvesClient(shoots[1], "natural-dog")).toBe(true);
    expect(shootInvolvesClient(shoots[1], "smokeshow")).toBe(false);
  });

  it("gives each active client its next shoot, upcoming assets, open call sheets and rows not green", () => {
    const rows = overviewRows(CLIENTS, shoots, [row("late", { footage_due: "2026-12-01" }), row("ok", GREEN), row("ndc", { client_slug: "natural-dog" })], TODAY);
    expect(rows.map((r) => r.slug)).toEqual(["bearaby", "natural-dog", "smokeshow"]);
    expect(rows[0]).toEqual({ slug: "bearaby", name: "Bearaby", nextShoot: "2026-12-15", assets: 2, assetsMonth: "2026-12", openCallSheets: 1, notGreen: 1 });
    expect(rows[1]).toMatchObject({ nextShoot: "2026-12-15", assets: 1, openCallSheets: 0, notGreen: 1 });
    expect(rows[2]).toMatchObject({ nextShoot: "2027-01-09", assets: 0, assetsMonth: null, openCallSheets: 1, notGreen: 0 });
  });

  it("puts clients with no shoot booked last, by name", () => {
    const rows = overviewRows(CLIENTS, [shoot("x", "2026-12-20", { client_slug: "smokeshow" })], [], TODAY);
    expect(rows.map((r) => [r.slug, r.nextShoot])).toEqual([["smokeshow", "2026-12-20"], ["bearaby", null], ["natural-dog", null]]);
  });

  it("links each number to its page filtered to the client", () => {
    const [r] = overviewRows(CLIENTS, shoots, [], TODAY);
    expect(overviewLinks(r, "/builder", "2026-12")).toEqual({
      nextShoot: "/builder/production/calendar?view=day&day=2026-12-15&only=bearaby",
      assets: "/builder/production/calendar?view=list&month=2026-12&only=bearaby",
      callSheets: "/builder/production/call-sheets?only=bearaby",
      notGreen: "/builder/talent/tracking?month=2026-12&client=bearaby&notgreen=1",
    });
  });
});

describe("Production overview page", () => {
  const today = isoDay(new Date());
  const month = currentMonth(new Date());
  const soon = (() => { const d = new Date(); d.setDate(d.getDate() + 3); return isoDay(d); })();

  beforeEach(() => {
    api.loadProductionOverview.mockReset();
    loadBrandsAndTeam.mockReset();
    loadBrandsAndTeam.mockResolvedValue({ brands: CLIENTS, users: [] });
    api.loadProductionOverview.mockResolvedValue({
      shoots: [shoot("s", soon, { call_sheets: [{ id: "cs", revoked: false }], shoot_assets: [{ clickup_task_id: "b1", client_slug: "bearaby" }] })],
      tracking: [row("r", { month, footage_due: "2000-01-01" })],
    });
  });

  const renderPage = () => render(
    <MemoryRouter initialEntries={["/x"]}><Routes><Route path="/x" element={<ProductionOverviewPage />} /></Routes></MemoryRouter>,
  );

  it("shows Bearaby's next shoot date, and each number links to the filtered page", async () => {
    renderPage();
    const bearaby = await screen.findByTestId("overview-row-bearaby");
    expect(api.loadProductionOverview).toHaveBeenCalledWith(today, month);
    const next = within(screen.getByTestId("next-shoot-bearaby")).getByRole("link");
    const [y, m, d] = soon.split("-").map(Number);
    expect(next.textContent).toContain(String(d));
    expect(next.textContent).toContain(new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }));
    expect(next.getAttribute("href")).toBe(`/builder/production/calendar?view=day&day=${soon}&only=bearaby`);
    expect(within(bearaby).getByRole("link", { name: "1 Bearaby assets on upcoming shoots" }).getAttribute("href")).toContain("/builder/production/calendar?view=list");
    expect(within(bearaby).getByRole("link", { name: "1 open Bearaby call sheets" }).getAttribute("href")).toBe("/builder/production/call-sheets?only=bearaby");
    expect(within(bearaby).getByRole("link", { name: "1 Bearaby creator rows not green" }).getAttribute("href")).toBe(`/builder/talent/tracking?month=${month}&client=bearaby&notgreen=1`);
    expect(within(screen.getByTestId("next-shoot-smokeshow")).getByText("None booked")).toBeTruthy();
    expect(screen.queryByTestId("overview-row-gone")).toBeNull();
  });

  it("shows a load error", async () => {
    api.loadProductionOverview.mockRejectedValueOnce(new Error("permission denied"));
    renderPage();
    expect(await screen.findByText(/permission denied/)).toBeTruthy();
  });
});
