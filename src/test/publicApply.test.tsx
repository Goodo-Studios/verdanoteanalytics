/**
 * The public creator and actor application forms: states (valid, rate limited, expired, error,
 * success), the hidden field, file checks, resumable uploads with progress, retry and the screen
 * wake lock (US-032), and the creator YouTube field and category checkboxes (US-036).
 * The function and the database are covered in supabase/functions/public-apply and
 * supabase/tests/public_applications_test.sql.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const uploadToSignedUrl = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: () => ({ uploadToSignedUrl: (...a: unknown[]) => uploadToSignedUrl(...a) }) } },
}));

interface Created {
  bucket: string;
  path: string;
  token: string;
  contentType: string;
  onProgress?: (f: number) => void;
}
const created: Created[] = [];
const startCalls = vi.fn();
let startImpl: (o: Created) => Promise<void>;
vi.mock("@/lib/resumableUpload", () => ({
  createResumableUpload: (o: Created) => {
    created.push(o);
    return { start: () => { startCalls(o.path); return startImpl(o); }, abort: vi.fn() };
  },
  isResumableRouteUnavailable: (e: unknown) => !!e && (e as { routeMissing?: boolean }).routeMissing === true,
}));

import PublicApplyPage from "@/features/public-links/PublicApplyPage";
import { HONEYPOT_FIELD, checkFile } from "@/features/public-links/applyApi";
import { normalizeYouTube } from "@/features/public-links/creatorFields";

const DRAFT = "11111111-1111-4111-8111-111111111111";
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
let fetchMock: ReturnType<typeof vi.fn>;
let n = 0;
const bodies = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body));

beforeEach(() => {
  created.length = 0;
  startCalls.mockReset();
  startImpl = async (o) => o.onProgress?.(1);
  uploadToSignedUrl.mockReset().mockResolvedValue({ error: null });
  fetchMock = vi.fn();
  fetchMock.mockImplementation((_u: string, init: { body: string }) => {
    const b = JSON.parse(init.body);
    if (b.action === "begin") return reply(200, { draft_id: DRAFT });
    if (b.action === "upload_url") {
      n += 1;
      return reply(200, { path: `applications/${DRAFT}/${b.file_kind}/x${n}.${b.file_kind === "video" ? "mp4" : "jpg"}`, bucket: "creator-application-videos", token: "tok" });
    }
    return reply(200, { ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const file = (name: string, type: string, size = 1000) => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};
const fill = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
// The fields show at once, but the file pickers and Send stay disabled until the draft has
// started. A file pick or a click before then does nothing, so wait for Send to be enabled.
const formReady = async () => {
  await waitFor(() => expect(screen.getByRole("button", { name: "Send my application" })).toBeEnabled());
};
const addVideos = async (count: number) => {
  for (let i = 0; i < count; i++) {
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file(`v${i}.mp4`, "video/mp4")] } });
    await waitFor(() => expect(screen.getAllByText("Uploaded")).toHaveLength(i + 1));
  }
};
const send = () => fireEvent.click(screen.getByRole("button", { name: /Send my application|Uploading your files/ }));

describe("creator application form", () => {
  it("starts a draft, shows the form with no staff menu, and keeps the hidden field out of view", async () => {
    render(<PublicApplyPage kind="creator" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Apply to create with Goodo Studios" })).toBeTruthy();
    expect(bodies()[0]).toEqual({ kind: "creator", action: "begin" });
    expect(screen.queryByRole("navigation")).toBeNull();
    const trap = document.querySelector(`input[name="${HONEYPOT_FIELD}"]`) as HTMLInputElement;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest("[aria-hidden='true']")).toBeTruthy();
  });

  it("explains each way the form cannot start", async () => {
    fetchMock.mockImplementation(() => reply(429, { error: "rate_limited" }));
    render(<PublicApplyPage kind="creator" />);
    expect((await screen.findByRole("alert")).textContent).toContain("wait a minute");
    fetchMock.mockImplementation(() => reply(500, { error: "server_error" }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("try again in a moment"));
  });

  it("asks for what is missing before sending anything", async () => {
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Please add your name.");
    fill("Your name", "Pat");
    fill("Email", "nope");
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Please add a valid email address.");
    fill("Email", "pat@example.test");
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Please add at least 3 videos.");
    expect(bodies().some((b) => b.action === "submit")).toBe(false);
  });

  it("refuses a wrong type or an oversized file with a plain sentence and uploads nothing", async () => {
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("a.pdf", "application/pdf")] } });
    expect((await screen.findByRole("alert")).textContent).toBe("Please use an MP4, MOV or WebM video.");
    fireEvent.change(screen.getByLabelText(/^Photo of you/), { target: { files: [file("a.jpg", "image/jpeg", 6 * 1024 * 1024)] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("That photo is over 5 MB. Please use a smaller one."));
    expect(bodies().some((b) => b.action === "upload_url")).toBe(false);
    expect(created).toHaveLength(0);
  });

  it("sends each file as a resumable upload to its signed address and submits with the draft id, files and an empty hidden field", async () => {
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fill("Your name", "Pat");
    fill("Email", "pat@example.test");
    await addVideos(3);
    expect(created).toHaveLength(3);
    expect(created[0]).toMatchObject({ bucket: "creator-application-videos", path: expect.stringMatching(new RegExp(`^applications/${DRAFT}/video/x\\d+\\.mp4$`)), token: "tok", contentType: "video/mp4" });
    expect(uploadToSignedUrl).not.toHaveBeenCalled();
    send();
    expect(await screen.findByRole("heading", { level: 1, name: "Thank you" })).toBeTruthy();
    const submit = bodies().find((b) => b.action === "submit");
    expect(submit.draft_id).toBe(DRAFT);
    expect(submit[HONEYPOT_FIELD]).toBe("");
    expect(submit.payload.videos).toHaveLength(3);
    expect(submit.payload.videos[0].storage_path).toBe(created[0].path);
    expect(submit.payload.name).toBe("Pat");
  });

  it.each([
    [410, { error: "expired" }, "open a long time"],
    [429, { error: "rate_limited" }, "That was a lot of tries"],
    [500, { error: "server_error" }, "Something went wrong on our side"],
    [400, { error: "invalid", field: "files" }, "One of your files is missing"],
    [400, { error: "invalid", field: "youtube" }, "Please check the YouTube link"],
  ])("explains a %s answer to the submit", async (status, body, text) => {
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fill("Your name", "Pat");
    fill("Email", "pat@example.test");
    await addVideos(3);
    fetchMock.mockImplementation((_u: string, init: { body: string }) => (JSON.parse(init.body).action === "submit" ? reply(status, body) : reply(200, {})));
    send();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(text));
    expect(screen.queryByRole("heading", { name: "Thank you" })).toBeNull();
  });

  it("shows each file's progress while it sends, and waits for it before submitting", async () => {
    let finish: () => void = () => undefined;
    startImpl = (o) => new Promise<void>((resolve) => {
      o.onProgress?.(0.42);
      finish = () => { o.onProgress?.(1); resolve(); };
    });
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("big.mp4", "video/mp4", 200 * 1024 * 1024)] } });
    expect(await screen.findByText("Uploading 42%")).toBeTruthy();
    expect((screen.getByLabelText("big.mp4 upload progress") as HTMLProgressElement).value).toBe(42);
    fill("Your name", "Pat");
    fill("Email", "pat@example.test");
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Please wait for your files to finish uploading.");
    await act(async () => finish());
    expect(await screen.findByText("Uploaded")).toBeTruthy();
  });

  it("keeps a stopped file with a Retry button that continues the same upload, and blocks the submit until then", async () => {
    let fail = true;
    startImpl = async (o) => {
      o.onProgress?.(0.6);
      if (fail) throw new Error("offline");
      o.onProgress?.(1);
    };
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fill("Your name", "Pat");
    fill("Email", "pat@example.test");
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("a.mp4", "video/mp4")] } });
    expect(await screen.findByText("Stopped at 60%")).toBeTruthy();
    send();
    await waitFor(() => expect(screen.getAllByRole("alert").some((a) => a.textContent === "A file did not finish uploading. Press Retry on it, or remove it.")).toBe(true));
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry a.mp4" }));
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    // The same upload continued: one signed address, started twice.
    expect(created).toHaveLength(1);
    expect(startCalls).toHaveBeenCalledTimes(2);
    expect(bodies().filter((b) => b.action === "upload_url")).toHaveLength(1);
  });

  it("carries on with a stopped file when the phone comes back online", async () => {
    let fail = true;
    startImpl = async (o) => {
      if (fail) throw new Error("offline");
      o.onProgress?.(1);
    };
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("a.mp4", "video/mp4")] } });
    expect(await screen.findByText("Stopped at 0%")).toBeTruthy();
    fail = false;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(startCalls).toHaveBeenCalledTimes(2);
  });

  it("sends a stopped file once when Retry and coming back online happen together", async () => {
    let fail = true;
    let finish: () => void = () => undefined;
    startImpl = (o) => {
      if (fail) return Promise.reject(new Error("offline"));
      return new Promise<void>((resolve) => { finish = () => { o.onProgress?.(1); resolve(); }; });
    };
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("a.mp4", "video/mp4")] } });
    expect(await screen.findByText("Stopped at 0%")).toBeTruthy();
    fail = false;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry a.mp4" }));
      window.dispatchEvent(new Event("online"));
    });
    await act(async () => finish());
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(startCalls).toHaveBeenCalledTimes(2);
  });

  it("falls back to one plain upload on the same token when the resumable route is not there", async () => {
    startImpl = () => Promise.reject(Object.assign(new Error("404"), { routeMissing: true }));
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("a.mp4", "video/mp4")] } });
    expect(await screen.findByText("Uploaded")).toBeTruthy();
    expect(uploadToSignedUrl.mock.calls[0].slice(0, 2)).toEqual([created[0].path, "tok"]);
  });

  it("holds the screen wake lock while a file sends and lets it go after", async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release }));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    let finish: () => void = () => undefined;
    startImpl = () => new Promise<void>((resolve) => { finish = resolve; });
    try {
      render(<PublicApplyPage kind="creator" />);
      await formReady();
      fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("a.mp4", "video/mp4")] } });
      await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
      expect(release).not.toHaveBeenCalled();
      await act(async () => finish());
      await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    } finally {
      delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
    }
  });

  it("says so when the server will not take another file", async () => {
    fetchMock.mockImplementation((_u: string, init: { body: string }) => {
      const b = JSON.parse(init.body);
      if (b.action === "begin") return reply(200, { draft_id: DRAFT });
      return reply(400, { error: "too_many_files" });
    });
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fireEvent.change(screen.getByLabelText(/^Videos/), { target: { files: [file("a.mp4", "video/mp4")] } });
    expect((await screen.findByRole("alert")).textContent).toBe("That is the most files we can take.");
    expect(created).toHaveLength(0);
  });

  it("sends ticked categories, Other categories and a checked YouTube link", async () => {
    render(<PublicApplyPage kind="creator" />);
    await formReady();
    fill("Your name", "Pat");
    fill("Email", "pat@example.test");
    fireEvent.click(screen.getByLabelText("Beauty"));
    fireEvent.click(screen.getByLabelText("Pet"));
    fireEvent.click(screen.getByLabelText("Other"));
    fill(/^Other categories/, "ASMR, Pet");
    await addVideos(3);
    fill(/^YouTube channel link/, "vimeo.com/pat");
    send();
    expect((await screen.findByRole("alert")).textContent).toContain("Please check the YouTube link");
    expect(bodies().some((b) => b.action === "submit")).toBe(false);
    fill(/^YouTube channel link/, "youtube.com/@pat");
    send();
    expect(await screen.findByRole("heading", { level: 1, name: "Thank you" })).toBeTruthy();
    const submit = bodies().find((b) => b.action === "submit");
    expect(submit.payload.categories).toEqual(["Beauty", "Pet", "ASMR"]);
    expect(submit.payload.socials).toEqual({ instagram: null, tiktok: null, youtube: "https://youtube.com/@pat" });
  });
});

describe("actor application form", () => {
  it("needs gender and an age range, and needs one video", async () => {
    render(<PublicApplyPage kind="actor" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Apply to be on camera with Goodo Studios" })).toBeTruthy();
    await formReady();
    expect(screen.queryByLabelText(/^YouTube/)).toBeNull();
    fill("Your name", "Ari");
    fill("Email", "ari@example.test");
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Please choose an option for gender.");
    fill("Gender", "Woman");
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Please choose at least one age range.");
    fireEvent.click(screen.getByLabelText("25-34"));
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Please add at least 1 video.");
    await addVideos(1);
    fireEvent.click(screen.getByLabelText("Yes"));
    send();
    expect(await screen.findByRole("heading", { name: "Thank you" })).toBeTruthy();
    const submit = bodies().find((b) => b.action === "submit");
    expect(submit.kind).toBe("actor");
    expect(submit.payload.dog_owner).toBe(true);
    expect(submit.payload.age_range).toEqual(["25-34"]);
  });
});

describe("file checks", () => {
  it("accepts the allowed types and sizes only", () => {
    expect(checkFile({ type: "image/png", size: 10 }, "headshot")).toBeNull();
    expect(checkFile({ type: "video/quicktime", size: 10 }, "video")).toBeNull();
    expect(checkFile({ type: "image/gif", size: 10 }, "headshot")).toMatch(/JPG, PNG or WebP/);
    expect(checkFile({ type: "video/mp4", size: 500 * 1024 * 1024 }, "video")).toBeNull();
    expect(checkFile({ type: "video/mp4", size: 501 * 1024 * 1024 }, "video")).toMatch(/over 500 MB/);
    expect(checkFile({ type: "video/mp4", size: 0 }, "video")).toBe("That file is empty.");
  });

  it("takes a PDF or Word resume up to 10 MB, and reads the type from the name when the phone gives none", () => {
    expect(checkFile({ name: "cv.pdf", type: "application/pdf", size: 10 }, "resume")).toBeNull();
    expect(checkFile({ name: "cv.docx", type: "", size: 10 }, "resume")).toBeNull();
    expect(checkFile({ name: "cv.doc", type: "application/msword", size: 10 }, "resume")).toBeNull();
    expect(checkFile({ name: "cv.png", type: "image/png", size: 10 }, "resume")).toBe("Please use a PDF or Word file for your resume.");
    expect(checkFile({ name: "cv.pdf", type: "application/pdf", size: 11 * 1024 * 1024 }, "resume")).toBe("That resume is over 10 MB. Please use a smaller file.");
  });
});

describe("YouTube field", () => {
  it("takes youtube.com and youtu.be addresses only, adding https:// when it is left off", () => {
    expect(normalizeYouTube("")).toBeNull();
    expect(normalizeYouTube(" https://www.youtube.com/@pat ")).toBe("https://www.youtube.com/@pat");
    expect(normalizeYouTube("youtu.be/abc")).toBe("https://youtu.be/abc");
    expect(normalizeYouTube("m.youtube.com/channel/x")).toBe("https://m.youtube.com/channel/x");
    expect(normalizeYouTube("https://youtube.com.evil.example/x")).toBe(false);
    expect(normalizeYouTube("javascript:alert(1)")).toBe(false);
    expect(normalizeYouTube("@pat")).toBe(false);
  });
});
