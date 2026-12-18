/**
 * US-054: the draft dialog. Preview shows gaps, creating is blocked until gaps are accepted or fixed,
 * Gmail must be connected, and there is no send control. The function is mocked.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftPreview } from "@/features/dashboard/emailDraftsApi";

const api = {
  gmailStatus: vi.fn(),
  loadEmailTemplates: vi.fn(),
  previewDrafts: vi.fn(),
  createDrafts: vi.fn(),
  gmailConnectUrl: vi.fn(),
};
vi.mock("@/features/dashboard/emailDraftsApi", () => ({
  gmailStatus: () => api.gmailStatus(),
  loadEmailTemplates: (k: string) => api.loadEmailTemplates(k),
  previewDrafts: (r: unknown) => api.previewDrafts(r),
  createDrafts: (r: unknown) => api.createDrafts(r),
  gmailConnectUrl: (p: string) => api.gmailConnectUrl(p),
}));

import { DraftEmailsDialog } from "@/features/dashboard/DraftEmailsDialog";
import { draftSummary, sharedFieldsFor } from "@/features/dashboard/emailDraftsModel";

const TEMPLATE = { id: "t1", kind: "availability", name: "Availability check", subject: "S {{client}}", body: "Hi {{first_name}} {{call_window}}" };
const draft = (id: string, name: string, gaps: string[] = []) => ({ personId: id, personName: name, to: `${name.toLowerCase()}@example.test`, subject: "S", body: gaps.length ? `Hi ${name} [[MISSING: ${gaps[0]}]]` : `Hi ${name} 9 to 5`, gaps });
const preview = (drafts: DraftPreview["drafts"]): DraftPreview => ({ drafts, blocked_by_gaps: drafts.some((d) => d.gaps.length > 0), can_accept_gaps: true, connected: true, email: "chloe@goodo.test" });

function open(props: Partial<React.ComponentProps<typeof DraftEmailsDialog>> = {}) {
  return render(<DraftEmailsDialog open onClose={() => undefined} kind="availability" title="Availability check" actorIds={["a1", "a2"]} returnPath="/x" {...props} />);
}

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.gmailStatus.mockResolvedValue({ configured: true, connected: true, email: "chloe@goodo.test" });
  api.loadEmailTemplates.mockResolvedValue([TEMPLATE]);
});

describe("draft model", () => {
  it("asks the availability details and summarises gaps", () => {
    expect(sharedFieldsFor("availability").map((f) => f.key)).toEqual(["client", "tentative_date", "call_window", "filters"]);
    expect(draftSummary([draft("a", "Ana"), draft("b", "Bo", ["x"])])).toBe("2 drafts, 1 with gaps");
    expect(draftSummary([draft("a", "Ana")])).toBe("1 draft");
  });
});

describe("DraftEmailsDialog", () => {
  it("has no send control, only Create Gmail drafts", async () => {
    api.previewDrafts.mockResolvedValue(preview([draft("a1", "Ana")]));
    open();
    await screen.findByRole("button", { name: "Create Gmail drafts" });
    expect(screen.queryByRole("button", { name: /^send/i })).toBeNull();
  });

  it("shows a visible gap and blocks creating until it is accepted", async () => {
    api.previewDrafts.mockResolvedValue(preview([draft("a1", "Ana", ["call_window"]), draft("a2", "Bo")]));
    api.createDrafts.mockResolvedValue({ created: [{ person_id: "a1", draft_id: "d1", thread_id: null }, { person_id: "a2", draft_id: "d2", thread_id: null }], email: "chloe@goodo.test" });
    open();
    const create = await screen.findByRole("button", { name: "Create Gmail drafts" });
    await screen.findByText("[[MISSING: call_window]]");
    expect(screen.getByText("Missing: call_window")).toBeTruthy();
    expect((create as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/Create the drafts anyway/));
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(create);
    await screen.findByTestId("draft-result");
    expect(api.createDrafts).toHaveBeenCalledWith(expect.objectContaining({ accept_gaps: true, actor_ids: ["a1", "a2"], template_id: "t1" }));
    expect(screen.getByTestId("draft-result").textContent).toContain("2 drafts created in chloe@goodo.test");
  });

  it("asks to connect Gmail first and does not allow creating before", async () => {
    api.gmailStatus.mockResolvedValue({ configured: true, connected: false, email: null });
    api.previewDrafts.mockResolvedValue({ ...preview([draft("a1", "Ana")]), connected: false });
    api.gmailConnectUrl.mockResolvedValue("https://accounts.google.com/x");
    open();
    const create = await screen.findByRole("button", { name: "Create Gmail drafts" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Connect Gmail" })).toBeTruthy();
  });

  it("says plainly when Gmail drafts are not set up", async () => {
    api.gmailStatus.mockResolvedValue({ configured: false, missing: ["GMAIL_TOKEN_KEY"], connected: false, email: null });
    open();
    expect((await screen.findByTestId("gmail-not-configured")).textContent).toContain("GMAIL_TOKEN_KEY");
  });

  it("shows a failed create as a visible error and keeps the dialog usable", async () => {
    api.previewDrafts.mockResolvedValue(preview([draft("a1", "Ana")]));
    api.createDrafts.mockRejectedValue(new Error("Gmail refused (create-draft, 503). 1 draft was already made; check Gmail before trying again."));
    open();
    const create = await screen.findByRole("button", { name: "Create Gmail drafts" });
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(create);
    expect((await screen.findByRole("alert")).textContent).toContain("Gmail refused");
  });
});
