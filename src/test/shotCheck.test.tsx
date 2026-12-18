import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShotCheck } from "@/features/public-links/ShotCheck";
import { loadChecks, readQueue, sendCheck, writeQueue, type PendingCheck, type ShotCheck as Check } from "@/features/public-links/shotCheckApi";
import { useShotChecks, type ShotChecksApi } from "@/features/public-links/useShotChecks";

const TOKEN = "t".repeat(48);
const SHOT = "11111111-1111-4111-8111-111111111111";
const PENDING: PendingCheck = { checkId: "22222222-2222-4222-8222-222222222222", shotId: SHOT, question: "Is this lens ok?", photo: null };

// The repo has no user-event package: these cover the three gestures the tests need.
const userEvent = {
  click: async (el: HTMLElement) => { fireEvent.click(el); },
  type: async (el: HTMLElement, text: string) => { fireEvent.change(el, { target: { value: text } }); },
  upload: async (el: HTMLElement, file: File) => { fireEvent.change(el, { target: { files: [file] } }); },
};

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const noWait = { sleep: () => Promise.resolve(), waits: [1, 1, 1] };

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

describe("sendCheck", () => {
  it("sends the check once when Slack takes it, with the same id and the photo", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(200, { ok: true, slack: "posted" }));
    const out = await sendCheck(TOKEN, { ...PENDING, photo: "QUJD" }, { fetchImpl, ...noWait });
    expect(out).toEqual({ kind: "sent" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body).toMatchObject({ token: TOKEN, action: "ask", shot_id: SHOT, check_id: PENDING.checkId, question: "Is this lens ok?", photo: "QUJD" });
  });

  it("says plainly when Slack is not set up", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(200, { ok: true, slack: "not_configured" }));
    expect(await sendCheck(TOKEN, PENDING, { fetchImpl, ...noWait })).toEqual({ kind: "not_configured" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps trying on a weak signal and sends the same check id every time", async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(reply(503, { error: "x" }))
      .mockResolvedValueOnce(reply(200, { ok: true, slack: "posted" }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    expect(await sendCheck(TOKEN, PENDING, { fetchImpl, sleep, waits: [1000, 3000, 8000] })).toEqual({ kind: "sent" });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 3000]);
    const ids = fetchImpl.mock.calls.map((c) => JSON.parse(c[1].body).check_id);
    expect(new Set(ids)).toEqual(new Set([PENDING.checkId]));
  });

  it("gives up as offline after the last try, and as not sent when the server answers but Slack does not", async () => {
    const down = vi.fn().mockRejectedValue(new TypeError("offline"));
    expect(await sendCheck(TOKEN, PENDING, { fetchImpl: down, ...noWait })).toEqual({ kind: "offline" });
    expect(down).toHaveBeenCalledTimes(4);
    const slackDown = vi.fn().mockResolvedValue(reply(200, { ok: true, slack: "failed" }));
    expect(await sendCheck(TOKEN, PENDING, { fetchImpl: slackDown, ...noWait })).toEqual({ kind: "not_sent" });
  });

  it("does not retry what the server refused", async () => {
    for (const [status, reason] of [[400, "invalid"], [404, "not_found"], [410, "revoked"]] as const) {
      const fetchImpl = vi.fn().mockResolvedValue(reply(status, { error: status === 410 ? "revoked" : "x" }));
      expect(await sendCheck(TOKEN, PENDING, { fetchImpl, ...noWait })).toEqual({ kind: "rejected", reason });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("retries a rate limit", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(reply(429, { error: "rate_limited" })).mockResolvedValueOnce(reply(200, { ok: true, slack: "posted" }));
    expect(await sendCheck(TOKEN, PENDING, { fetchImpl, ...noWait })).toEqual({ kind: "sent" });
  });
});

describe("loadChecks and the phone queue", () => {
  it("reads the list, and answers null when it cannot", async () => {
    const list: Check[] = [{ id: "a", shot_id: SHOT, question: "q", status: "open", reply: null, slack: "posted", created_at: "2026-12-20T10:00:00Z" }];
    expect(await loadChecks(TOKEN, vi.fn().mockResolvedValue(reply(200, { checks: list })))).toEqual(list);
    expect(await loadChecks(TOKEN, vi.fn().mockRejectedValue(new Error("x")))).toBeNull();
    expect(await loadChecks(TOKEN, vi.fn().mockResolvedValue(reply(404, { error: "not_found" })))).toBeNull();
  });

  it("keeps a check on the phone and drops junk", () => {
    writeQueue(TOKEN, [PENDING]);
    expect(readQueue(TOKEN)).toEqual([PENDING]);
    localStorage.setItem(`shot-check-queue:${TOKEN.slice(0, 12)}`, JSON.stringify([PENDING, { nope: 1 }, "x"]));
    expect(readQueue(TOKEN)).toEqual([PENDING]);
    writeQueue(TOKEN, []);
    expect(readQueue(TOKEN)).toEqual([]);
    localStorage.setItem(`shot-check-queue:${TOKEN.slice(0, 12)}`, "{not json");
    expect(readQueue(TOKEN)).toEqual([]);
  });
});

describe("ShotCheck on a shot row", () => {
  const view = (state: "sending" | "waiting_signal" | "not_sent" | "not_configured" | "rejected" | "open" | "answered", reply: string | null = null) => ({
    id: state, shotId: SHOT, question: `Question ${state}`, state, reply,
  });

  it("opens a form, sends the question with the shrunk photo, then closes", async () => {
    const ask = vi.fn().mockResolvedValue({ kind: "sent" });
    const prepare = vi.fn().mockResolvedValue("U0hSVU5L");
    render(<ShotCheck shotId={SHOT} checks={[]} ask={ask} prepare={prepare} />);
    await userEvent.click(screen.getByRole("button", { name: "Check with strategist" }));
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Question for the strategist"), "  Is this lens ok?  ");
    await userEvent.upload(screen.getByLabelText("Photo (optional)"), new File(["x"], "p.jpg", { type: "image/jpeg" }));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith(SHOT, "Is this lens ok?", "U0hSVU5L"));
    await waitFor(() => expect(screen.queryByLabelText("Question for the strategist")).not.toBeInTheDocument());
  });

  it("sends the question without the photo when the photo cannot be read", async () => {
    const ask = vi.fn().mockResolvedValue({ kind: "sent" });
    render(<ShotCheck shotId={SHOT} checks={[]} ask={ask} prepare={vi.fn().mockRejectedValue(new Error("bad"))} />);
    await userEvent.click(screen.getByRole("button", { name: "Check with strategist" }));
    await userEvent.type(screen.getByLabelText("Question for the strategist"), "Hi");
    await userEvent.upload(screen.getByLabelText("Photo (optional)"), new File(["x"], "p.jpg", { type: "image/jpeg" }));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith(SHOT, "Hi", null));
  });

  it("keeps the form and says why when the server refuses", async () => {
    const ask = vi.fn().mockResolvedValue({ kind: "rejected", reason: "revoked" });
    render(<ShotCheck shotId={SHOT} checks={[]} ask={ask} />);
    await userEvent.click(screen.getByRole("button", { name: "Check with strategist" }));
    await userEvent.type(screen.getByLabelText("Question for the strategist"), "Hi");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This call sheet link was turned off.");
    expect(screen.getByLabelText("Question for the strategist")).toHaveValue("Hi");
  });

  it("shows every state in plain words, and the strategist's answer", () => {
    render(
      <ShotCheck
        shotId={SHOT}
        ask={vi.fn()}
        checks={[view("sending"), view("waiting_signal"), view("not_sent"), view("not_configured"), view("open"), view("answered", "Go with the 35."), { ...view("open"), id: "other", shotId: "other-shot", question: "Not this shot" }]}
      />,
    );
    const text = document.body.textContent ?? "";
    for (const want of [
      "Sending...",
      "No signal. Saved on this phone",
      "has not reached Slack yet",
      "Slack is not set up yet, so nobody has been asked",
      "Sent to the strategist. Waiting for an answer.",
      "Strategist: Go with the 35.",
    ]) expect(text).toContain(want);
    expect(text).not.toContain("Not this shot");
    expect(screen.getAllByTestId("shot-check-item")).toHaveLength(6);
  });
});

function Harness({ api }: { api: ShotChecksApi }) {
  const { checks, ask } = useShotChecks(TOKEN, api);
  return (
    <div>
      <button onClick={() => void ask(SHOT, "Is this lens ok?", null)}>ask</button>
      <ul>{checks.map((c) => <li key={c.id} data-testid="check">{c.state}:{c.reply ?? ""}</li>)}</ul>
    </div>
  );
}

describe("useShotChecks", () => {
  const server = (over: Partial<Check> = {}): Check => ({ id: PENDING.checkId, shot_id: SHOT, question: "Is this lens ok?", status: "open", reply: null, slack: "posted", created_at: "2026-12-20T10:00:00Z", ...over });

  it("holds a check that found no signal, keeps it across a reload, and sends it when the phone is back online", async () => {
    let online = false;
    const send = vi.fn(async () => (online ? ({ kind: "sent" } as const) : ({ kind: "offline" } as const)));
    const load = vi.fn(async () => (online ? [server()] : []));
    const api: ShotChecksApi = { load, send };
    const first = render(<Harness api={api} />);
    await userEvent.click(screen.getByText("ask"));
    await waitFor(() => expect(screen.getByTestId("check")).toHaveTextContent("waiting_signal"));
    expect(readQueue(TOKEN)).toHaveLength(1);
    const checkId = readQueue(TOKEN)[0].checkId;
    first.unmount();

    // Reload the page with the signal still down: the question is still there.
    const again = render(<Harness api={api} />);
    await waitFor(() => expect(screen.getByTestId("check")).toHaveTextContent("waiting_signal"));
    again.unmount();
    render(<Harness api={api} />);
    await waitFor(() => expect(screen.getByTestId("check")).toHaveTextContent("waiting_signal"));

    online = true;
    load.mockResolvedValue([server({ id: checkId })]);
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(readQueue(TOKEN)).toHaveLength(0));
    await waitFor(() => expect(screen.getByTestId("check")).toHaveTextContent("open:"));
    // Every send used the same id the phone made.
    const ids = new Set(send.mock.calls.map((c) => (c as unknown as [string, PendingCheck])[1].checkId));
    expect(ids).toEqual(new Set([checkId]));
  });

  it("shows the strategist's answer once the server has it, and a Slack failure as not sent", async () => {
    const load = vi.fn().mockResolvedValue([server({ status: "answered", reply: "Go with the 35." })]);
    render(<Harness api={{ load, send: vi.fn() }} />);
    await waitFor(() => expect(screen.getByTestId("check")).toHaveTextContent("answered:Go with the 35."));
    cleanup();
    render(<Harness api={{ load: vi.fn().mockResolvedValue([server({ slack: "failed" })]), send: vi.fn() }} />);
    await waitFor(() => expect(screen.getByTestId("check")).toHaveTextContent("not_sent:"));
    cleanup();
    render(<Harness api={{ load: vi.fn().mockResolvedValue([server({ slack: "not_configured" })]), send: vi.fn() }} />);
    await waitFor(() => expect(screen.getByTestId("check")).toHaveTextContent("not_configured:"));
  });

  it("drops a check from the phone once the server refuses it for good", async () => {
    const send = vi.fn().mockResolvedValue({ kind: "rejected", reason: "invalid" });
    render(<Harness api={{ load: vi.fn().mockResolvedValue([]), send }} />);
    fireEvent.click(screen.getByText("ask"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(readQueue(TOKEN)).toHaveLength(0));
  });
});
