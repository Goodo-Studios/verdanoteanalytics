/**
 * Creators > Tracking (US-052): the creator stage drafts panel. The gmail-drafts function is a mock;
 * nothing reaches Google. Drafts only: there is no send button.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  gmailStatus: vi.fn(), gmailConnectUrl: vi.fn(), previewCreatorDrafts: vi.fn(), createCreatorDrafts: vi.fn(), loadCreatorDraftEvents: vi.fn(), saveClientContact: vi.fn(), gmailDisconnect: vi.fn(),
}));
vi.mock("@/features/dashboard/emailDraftsApi", () => api);
const brief = vi.hoisted(() => ({ ensureRowBriefLink: vi.fn() }));
vi.mock("@/features/public-links/briefLinkApi", () => brief);

import { CreatorDraftsPanel } from "@/features/dashboard/CreatorDraftsPanel";

const item = (over: Record<string, unknown> = {}) => ({
  production_id: "p1", stage_key: "approved", label: "Approved: contract", creator_name: "Ann Lee", client_name: "Glow Co", client_slug: "glow",
  to: "ann@example.test", subject: "S", body: "B", gaps: [], ready: true, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/dashboard/creators/tracking");
  api.gmailStatus.mockResolvedValue({ configured: true, connected: true, email: "ellie@goodo.test" });
  api.loadCreatorDraftEvents.mockResolvedValue([]);
  api.previewCreatorDrafts.mockResolvedValue({ items: [item()], older_reminders_skipped: 0, connected: true, email: "ellie@goodo.test" });
  brief.ensureRowBriefLink.mockResolvedValue({});
});

describe("creator drafts panel (US-052)", () => {
  it("says what is still needed when Gmail drafts are not set up", async () => {
    api.gmailStatus.mockResolvedValue({ configured: false, missing: ["GMAIL_TOKEN_KEY"], connected: false, email: null });
    render(<CreatorDraftsPanel />);
    expect(await screen.findByText(/not set up yet/i)).toBeTruthy();
    expect(screen.getByText(/GMAIL_TOKEN_KEY/)).toBeTruthy();
    expect(api.previewCreatorDrafts).not.toHaveBeenCalled();
  });

  it("offers to connect Gmail first", async () => {
    api.gmailStatus.mockResolvedValue({ configured: true, connected: false, email: null });
    render(<CreatorDraftsPanel />);
    expect(await screen.findByRole("button", { name: "Connect Gmail" })).toBeTruthy();
    expect(api.previewCreatorDrafts).not.toHaveBeenCalled();
  });

  it("lists each waiting stage and creates the ready drafts in Gmail", async () => {
    api.createCreatorDrafts.mockResolvedValue({ created: [{ production_id: "p1", stage_key: "approved", draft_id: "d1" }], held: 0, email: "ellie@goodo.test" });
    render(<CreatorDraftsPanel />);
    expect(await screen.findByTestId("creator-draft-p1-approved")).toHaveTextContent("Approved: Ann Lee, Glow Co");
    fireEvent.click(screen.getByRole("button", { name: "Create 1 draft in Gmail" }));
    await waitFor(() => expect(api.createCreatorDrafts).toHaveBeenCalledWith(false));
    expect(await screen.findByText(/1 draft created in ellie@goodo.test/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /send/i })).toBeNull();
  });

  it("makes the row's brief link before drafting a ready-for-creator email", async () => {
    api.previewCreatorDrafts
      .mockResolvedValueOnce({ items: [item({ stage_key: "ready", gaps: ["brief_link"], ready: false })], older_reminders_skipped: 0, connected: true, email: "e" })
      .mockResolvedValueOnce({ items: [item({ stage_key: "ready", gaps: [], ready: true })], older_reminders_skipped: 0, connected: true, email: "e" });
    render(<CreatorDraftsPanel />);
    expect(await screen.findByRole("button", { name: "Create 1 draft in Gmail" })).toBeTruthy();
    expect(brief.ensureRowBriefLink).toHaveBeenCalledWith("p1");
    expect(api.previewCreatorDrafts).toHaveBeenCalledTimes(2);
  });

  it("holds a stage with missing details and says which", async () => {
    api.previewCreatorDrafts.mockResolvedValue({ items: [item({ gaps: ["contract_link"], ready: false })], older_reminders_skipped: 0, connected: true, email: "e" });
    render(<CreatorDraftsPanel />);
    expect(await screen.findByText(/waiting: no SignWell contract link/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Create/ })).toBeNull();
  });

  it("takes the client's contact for a product request and saves it", async () => {
    api.previewCreatorDrafts.mockResolvedValue({ items: [item({ stage_key: "product_request", to: null, gaps: ["email", "client_contact_name"], ready: false })], older_reminders_skipped: 0, connected: true, email: "e" });
    api.saveClientContact.mockResolvedValue(undefined);
    render(<CreatorDraftsPanel />);
    fireEvent.change(await screen.findByLabelText("Client contact name"), { target: { value: "Pat" } });
    fireEvent.change(screen.getByLabelText("Client contact email"), { target: { value: "pat@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save contact" }));
    await waitFor(() => expect(api.saveClientContact).toHaveBeenCalledWith("glow", "Pat", "pat@example.test"));
  });

  it("shows recent drafts from the log", async () => {
    api.previewCreatorDrafts.mockResolvedValue({ items: [], older_reminders_skipped: 0, connected: true, email: "e" });
    api.loadCreatorDraftEvents.mockResolvedValue([{ id: "e1", production_id: "p1", stage_key: "tracking", status: "drafted", created_at: "2027-01-10T10:00:00Z", creator_productions: { creator_name: "Ann Lee", asset_name: "Asset A", client_slug: "glow" } }]);
    render(<CreatorDraftsPanel />);
    expect(await screen.findByTestId("creator-draft-log")).toHaveTextContent("Tracking added, Ann Lee (Asset A)");
  });

  it("says Gmail is connected, with a way to disconnect, when nothing is waiting", async () => {
    api.previewCreatorDrafts.mockResolvedValue({ items: [], older_reminders_skipped: 0, connected: true, email: "ellie@goodo.test" });
    api.gmailDisconnect.mockResolvedValue({ ok: true });
    render(<CreatorDraftsPanel />);
    expect(await screen.findByTestId("gmail-connected")).toHaveTextContent("Gmail connected as ellie@goodo.test");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(api.gmailDisconnect).toHaveBeenCalled());
  });

  it.each([
    ["connected", /Gmail connected\./],
    ["declined", /you declined/],
    ["error", /could not be connected\. Try again/],
  ])("reads ?gmail=%s once, says what happened and removes it from the address", async (flag, text) => {
    window.history.replaceState(null, "", `/dashboard/creators/tracking?month=2027-01&gmail=${flag}`);
    render(<CreatorDraftsPanel />);
    expect(await screen.findByTestId("gmail-flag")).toHaveTextContent(text);
    expect(window.location.search).toBe("?month=2027-01");
  });

  it("does not carry an old gmail flag into the connect return path", async () => {
    api.gmailStatus.mockResolvedValue({ configured: true, connected: false, email: null });
    api.gmailConnectUrl.mockResolvedValue("about:blank");
    window.history.replaceState(null, "", "/dashboard/creators/tracking?gmail=error");
    render(<CreatorDraftsPanel />);
    expect(await screen.findByTestId("gmail-flag")).toHaveTextContent("could not be connected");
    fireEvent.click(screen.getByRole("button", { name: "Connect Gmail" }));
    await waitFor(() => expect(api.gmailConnectUrl).toHaveBeenCalledWith("/dashboard/creators/tracking"));
  });
});
