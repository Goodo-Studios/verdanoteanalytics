/**
 * The task modal shows everything ClickUp holds for a task and edits it in place: the brief (the
 * ClickUp description), due date, start date, priority, strategist / producer / editor, and every
 * ClickUp custom field (drop-down, link, text, number, date, checkbox edited; people shown as text).
 * Each field has its own Save button, says "Saved" or shows the error, and a read-only task shows
 * the values with no inputs. The existing sections stay. ClickUp is never called: the app only
 * writes to os_tasks and calls os_set_task_field; the database queues the write-back (off).
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const h = vi.hoisted(() => ({
  detail: null as unknown,
  staff: [] as unknown[],
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  writes: [] as Array<{ table: string; values: Record<string, unknown>; filter?: string }>,
  updateError: null as null | { message: string },
  rpcError: null as null | { message: string },
  commentError: null as null | { message: string },
  role: undefined as string | undefined,
  shootNotes: [] as unknown[],
  creators: [] as unknown[],
  deliveries: [] as { kind: string; state: string }[],
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = (result: () => unknown, write?: { filter?: string }): Record<string, unknown> => {
    const b: Record<string, unknown> = {
      eq: (c: string, v: string) => {
        if (write) write.filter = `${c}=${v}`;
        return b;
      },
      not: () => b,
      order: () => b,
      range: () => b,
      maybeSingle: () => chain(() => ({ data: null, error: null })),
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej),
    };
    return b;
  };
  return {
    supabase: {
      from: (table: string) => ({
        select: () => chain(() => ({ data: table === "app_users" ? h.staff : table === "creator_productions" ? h.creators : [], error: null })),
        update: (values: Record<string, unknown>) => {
          const w = { table, values } as { table: string; values: Record<string, unknown>; filter?: string };
          h.writes.push(w);
          return chain(() => ({ data: null, error: h.updateError }), w);
        },
      }),
      rpc: (fn: string, args: Record<string, unknown>) => {
        h.rpcs.push({ fn, args });
        if (fn === "os_set_task_field") return Promise.resolve({ data: null, error: h.rpcError });
        if (fn === "post_task_comment") return Promise.resolve({ data: h.commentError ? null : 1, error: h.commentError });
        if (fn === "os_task_status_options") return Promise.resolve({ data: [], error: null });
        if (fn === "list_task_shoot_notes") return Promise.resolve({ data: h.shootNotes, error: null });
        if (fn === "os_my_clickup_delivery") return Promise.resolve({ data: h.deliveries, error: null });
        return Promise.resolve({ data: [], error: null });
      },
    },
  };
});
vi.mock("@/hooks/useMyWork", () => ({
  useIsPhone: () => false,
  useTaskDetail: () => ({
    data: { detail: h.detail, comments: [], history: [{ id: 1, from_status: null, to_status: "editing", changed_at: "2026-12-01T10:00:00Z" }] },
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@/hooks/useTimer", () => ({ useTaskTimer: () => ({ runningTaskId: null, toggle: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, role: h.role }) }));
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/cut-review/CutReview", () => ({ CutReview: () => <div>cut review</div> }));

import { TaskSidePanel } from "@/features/home/TaskSidePanel";
import type { MyTaskRow } from "@/lib/myWork";

const TYPE_ID = "f58bc404-0076-4b16-8950-1fce77e04b2a";
const LINK_ID = "43b89e72-8575-49e6-bf6a-fc90f373291c";

const FIELDS = [
  { id: TYPE_ID, name: "Type of Content", type: "drop_down", display: "Hook", options: [{ id: "o1", name: "Hook" }, { id: "o2", name: "UGC" }] },
  { id: LINK_ID, name: "Link to Asset", type: "url", display: "https://files.example.test/a" },
  { id: "hook1", name: "Goodo Ad Name Hook 1", type: "short_text", display: "First hook" },
  { id: "due", name: "Brief due", type: "date", display: "2026-12-05" },
  { id: "rush", name: "Rush", type: "checkbox", display: "false" },
  { id: "budget", name: "Budget", type: "number", display: "5" },
  { id: "rev", name: "Reviewed By", type: "users", display: "sam@example.test" },
];

const DETAIL = {
  id: "t1",
  brief: null,
  description: "Plain brief",
  description_markdown: "**ClickUp** brief",
  asset_url: null,
  clickup_url: "https://app.clickup.com/t/abc",
  hooks: ["First hook"],
  qa_checklist: [{ item: "Overall Polish", result: "PASS" }],
  stuck_reason: null,
  content_type: "Hook",
  clickup_task_id: "abc",
  due_date: "2026-12-10",
  start_date: "2026-12-03",
  priority: "normal",
  strategist_id: "u-sam",
  producer_id: null,
  editor_id: "u-gone",
  raw_status: "Editing",
  clickup_list_name: "Bearaby Project View",
  assignees: [{ id: "11", username: "Pat Editor", email: "pat@example.test" }],
  clickup_tags: ["gifting", "q4"],
  clickup_created_at: "2026-11-01T12:00:00Z",
  clickup_creator: { username: "Pat Strategist", email: "pat.s@example.test" },
  time_estimate_ms: 5_400_000,
  clickup_fields: FIELDS,
};

const STAFF = [
  { auth_user_id: "u-sam", name: "Sam Strategist", email: "sam@example.test", active: true },
  { auth_user_id: "u-ava", name: "Ava Producer", email: "ava@example.test", active: true },
];

const baseTask = {
  id: "t1",
  title: "December Asset 1",
  client_slug: "bearaby",
  status: "editing",
  due_date: "2026-12-10",
  is_stuck: false,
  read_only: false,
  strategist_id: "u-sam",
  producer_id: null,
  editor_id: "u-gone",
  client: { name: "Bearaby" },
  status_info: { stage: "Editing" },
} as unknown as MyTaskRow;

function renderPanel(task: MyTaskRow = baseTask) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TaskSidePanel task={task} today="2026-12-01" onClose={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const row = (id: string) => screen.getByTestId(id);
const saveIn = (id: string) => within(row(id)).getByRole("button", { name: /^Save$/ });

beforeEach(() => {
  h.detail = { ...DETAIL };
  h.staff = STAFF;
  h.rpcs = [];
  h.writes = [];
  h.updateError = null;
  h.rpcError = null;
  h.commentError = null;
  h.deliveries = [];
});

/** Every value shows as text first; its pencil button opens the input. */
const open = (label: string) => fireEvent.click(screen.getByRole("button", { name: `Edit ${label.toLowerCase()}` }));
const showEmpty = () => fireEvent.click(screen.getByRole("button", { name: /^Show \d+ empty fields?$/ }));

describe("what the modal shows", () => {
  it("warns staff before reposting a comment and distinguishes a pending status", async () => {
    h.role = "employee";
    h.deliveries = [{ kind: "comment", state: "failed" }, { kind: "status", state: "queued" }];
    try {
      renderPanel();
      expect(await screen.findByText(/Your comment could not be confirmed/)).toBeTruthy();
      expect(screen.getByText(/Your status change is waiting/)).toBeTruthy();
      expect(screen.getByRole("link", { name: "Check task in ClickUp" })).toHaveAttribute("href", "https://app.clickup.com/t/abc");
    } finally {
      h.role = undefined;
    }
  });

  it("shows the brief laid out, the details and the custom fields as text, not inputs", async () => {
    renderPanel();
    const brief = row("task-panel-brief");
    expect(within(brief).getByText("ClickUp").tagName).toBe("STRONG");
    // The only text boxes are the two comment boxes; no field is an input until it is opened.
    expect(screen.getAllByRole("textbox").map((t) => t.getAttribute("id"))).toEqual(["task-comment-internal", "task-comment-client"]);
    expect(screen.queryByRole("combobox")).toBeNull();

    expect(within(row("task-field-due")).getByText("Dec 10, 2026")).toBeInTheDocument();
    expect(within(row("task-field-start")).getByText("Dec 3, 2026")).toBeInTheDocument();
    expect(within(row("task-field-priority")).getByText("Normal")).toBeInTheDocument();
    await waitFor(() => expect(within(row("task-field-strategist")).getByText("Sam Strategist")).toBeInTheDocument());
    expect(within(row("task-field-producer")).getByText("Not set")).toBeInTheDocument();
    expect(within(row("task-field-assignees")).getByText("Pat Editor")).toBeInTheDocument();
    expect(within(row("task-field-tags")).getByText("gifting, q4")).toBeInTheDocument();
    expect(within(row("task-field-list")).getByText("Bearaby Project View")).toBeInTheDocument();
    expect(within(row("task-field-raw-status")).getByText("Editing")).toBeInTheDocument();
    expect(within(row("task-field-creator")).getByText("Pat Strategist")).toBeInTheDocument();
    expect(within(row("task-field-estimate")).getByText("1h 30m")).toBeInTheDocument();

    expect(within(row(`task-cf-${TYPE_ID}`)).getByText("Hook")).toBeInTheDocument();
    const link = within(row(`task-cf-${LINK_ID}`)).getByRole("link");
    expect(link).toHaveAttribute("href", "https://files.example.test/a");
    expect(link).toHaveTextContent("files.example.test");
    expect(within(row("task-cf-hook1")).getByText("First hook")).toBeInTheDocument();
    expect(within(row("task-cf-hook1")).getByRole("button", { name: "Copy goodo ad name hook 1" })).toBeInTheDocument();
    expect(within(row("task-cf-due")).getByText("Dec 5, 2026")).toBeInTheDocument();
    expect(within(row("task-cf-budget")).getByText("5")).toBeInTheDocument();
    // A people field is shown by the staff member's name, not as an input.
    await waitFor(() => expect(within(row("task-cf-rev")).getByText("Sam Strategist")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Edit reviewed by" })).toBeNull();
  });

  it("names a ClickUp person by ClickUp's own name when they have no Verdanote login", () => {
    h.detail = { ...DETAIL, clickup_fields: [...FIELDS, { id: "ed", name: "Editor", type: "users", display: "pat@example.test, nobody@example.test" }] };
    renderPanel();
    // Pat is a ClickUp assignee but not staff; the unknown email stays as it is.
    expect(within(row("task-cf-ed")).getByText("Pat Editor, nobody@example.test")).toBeInTheDocument();
  });

  it("groups the ClickUp fields and folds the empty ones away", () => {
    renderPanel();
    const groupOf = (id: string) => row(id).closest("[data-testid^='task-cf-group-']")?.getAttribute("data-testid");
    expect(groupOf(`task-cf-${LINK_ID}`)).toBe("task-cf-group-ad-names-and-links");
    expect(groupOf("task-cf-hook1")).toBe("task-cf-group-ad-names-and-links");
    expect(groupOf(`task-cf-${TYPE_ID}`)).toBe("task-cf-group-production");
    expect(groupOf("task-cf-due")).toBe("task-cf-group-dates");
    expect(groupOf("task-cf-rev")).toBe("task-cf-group-people");
    // The unticked checkbox is the one empty field.
    expect(screen.queryByTestId("task-cf-rush")).toBeNull();
    showEmpty();
    expect(within(row("task-cf-rush")).getByText("No")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide 1 empty field" })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the sections that were there before", () => {
    renderPanel();
    for (const id of ["task-panel-versions", "task-panel-comments", "task-panel-qa", "task-panel-history", "task-panel-files"]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.getByText("Overall Polish")).toBeInTheDocument();
    expect(screen.getByText("editing")).toBeInTheDocument();
  });

  it("says so when no ClickUp fields are stored yet, and still lists the hooks", () => {
    h.detail = { ...DETAIL, clickup_fields: [] };
    renderPanel();
    expect(screen.getByText(/No ClickUp fields stored for this task yet/)).toBeInTheDocument();
    expect(within(row("task-panel-brief")).getByText("First hook")).toBeInTheDocument();
  });

  it("opens a field for editing, shows Save only once the value changes, and Cancel puts it back", () => {
    renderPanel();
    open("Budget");
    expect(screen.getByLabelText("Budget")).toHaveValue(5);
    expect(screen.queryByRole("button", { name: /^Save$/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Budget"), { target: { value: "6" } });
    expect(saveIn("task-cf-budget")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Budget"), { target: { value: "5" } });
    expect(screen.queryByRole("button", { name: /^Save$/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Budget"), { target: { value: "9" } });
    fireEvent.click(within(row("task-cf-budget")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Budget")).toBeNull();
    expect(within(row("task-cf-budget")).getByText("5")).toBeInTheDocument();
    expect(h.rpcs.filter((r) => r.fn === "os_set_task_field")).toEqual([]);
  });
});

describe("editing the brief and the details", () => {
  it("opens the brief as markdown text and saves it to both forms of the ClickUp description", async () => {
    renderPanel();
    open("Brief");
    expect(screen.getByLabelText("Brief")).toHaveValue("**ClickUp** brief");
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "A new brief" } });
    fireEvent.click(saveIn("task-panel-brief-editor"));
    expect(await within(row("task-panel-brief-editor")).findByText("Saved")).toBeInTheDocument();
    expect(h.writes).toEqual([{ table: "os_tasks", values: { description_markdown: "A new brief", description: "A new brief" }, filter: "id=t1" }]);
    expect(screen.queryByRole("button", { name: /^Save$/ })).toBeNull();
    // Back to the laid-out brief.
    expect(screen.queryByLabelText("Brief")).toBeNull();
  });

  it("saves the brief of a task made in the app to its own brief column", async () => {
    h.detail = { ...DETAIL, clickup_task_id: null, brief: "App brief", description_markdown: null, description: null, clickup_fields: [] };
    renderPanel();
    expect(within(row("task-panel-brief")).getByText("App brief")).toBeInTheDocument();
    open("Brief");
    expect(screen.getByLabelText("Brief")).toHaveValue("App brief");
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Changed" } });
    fireEvent.click(saveIn("task-panel-brief-editor"));
    await within(row("task-panel-brief-editor")).findByText("Saved");
    expect(h.writes[0].values).toEqual({ brief: "Changed" });
  });

  it("clearing the brief writes nulls", async () => {
    renderPanel();
    open("Brief");
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "" } });
    fireEvent.click(saveIn("task-panel-brief-editor"));
    await within(row("task-panel-brief-editor")).findByText("Saved");
    expect(h.writes[0].values).toEqual({ description_markdown: null, description: null });
  });

  it("saves the due date, start date and priority; clearing a date writes null", async () => {
    renderPanel();
    open("Due date");
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-20" } });
    fireEvent.click(saveIn("task-field-due"));
    await within(row("task-field-due")).findByText("Saved");
    expect(within(row("task-field-due")).getByText("Dec 20, 2026")).toBeInTheDocument();
    open("Start date");
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "" } });
    fireEvent.click(saveIn("task-field-start"));
    await within(row("task-field-start")).findByText("Saved");
    open("Priority");
    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "urgent" } });
    fireEvent.click(saveIn("task-field-priority"));
    await within(row("task-field-priority")).findByText("Saved");
    expect(h.writes.map((w) => w.values)).toEqual([{ due_date: "2026-12-20" }, { start_date: null }, { priority: "urgent" }]);
    expect(h.writes.every((w) => w.table === "os_tasks" && w.filter === "id=t1")).toBe(true);
  });

  it("offers the active staff for the three roles and saves the login id", async () => {
    renderPanel();
    await waitFor(() => expect(within(row("task-field-strategist")).getByText("Sam Strategist")).toBeInTheDocument());
    open("Producer");
    expect(within(screen.getByLabelText("Producer")).getByText("Ava Producer")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Producer"), { target: { value: "u-ava" } });
    fireEvent.click(saveIn("task-field-producer"));
    await within(row("task-field-producer")).findByText("Saved");
    expect(within(row("task-field-producer")).getByText("Ava Producer")).toBeInTheDocument();
    open("Strategist");
    fireEvent.change(screen.getByLabelText("Strategist"), { target: { value: "" } });
    fireEvent.click(saveIn("task-field-strategist"));
    await within(row("task-field-strategist")).findByText("Saved");
    expect(h.writes.map((w) => w.values)).toEqual([{ producer_id: "u-ava" }, { strategist_id: null }]);
  });

  it("shows the error, keeps the field open and shows no Saved message when the save is refused", async () => {
    h.updateError = { message: "new row violates row-level security policy" };
    renderPanel();
    open("Due date");
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-20" } });
    fireEvent.click(saveIn("task-field-due"));
    const alert = await within(row("task-field-due")).findByRole("alert");
    expect(alert).toHaveTextContent("Could not save due date: new row violates row-level security policy");
    expect(within(row("task-field-due")).queryByText("Saved")).toBeNull();
    expect(saveIn("task-field-due")).toBeEnabled();
    expect(screen.getByLabelText("Due date")).toHaveValue("2026-12-20");
  });
});

describe("editing ClickUp fields", () => {
  it("saves a drop-down choice by its name through os_set_task_field", async () => {
    renderPanel();
    open("Type of Content");
    expect(within(screen.getByLabelText("Type of Content")).getAllByRole("option").map((o) => o.textContent)).toEqual(["None", "Hook", "UGC"]);
    fireEvent.change(screen.getByLabelText("Type of Content"), { target: { value: "UGC" } });
    fireEvent.click(saveIn(`task-cf-${TYPE_ID}`));
    await within(row(`task-cf-${TYPE_ID}`)).findByText("Saved");
    expect(within(row(`task-cf-${TYPE_ID}`)).getByText("UGC")).toBeInTheDocument();
    expect(h.rpcs.filter((r) => r.fn === "os_set_task_field")).toEqual([
      { fn: "os_set_task_field", args: { p_task_id: "t1", p_field_id: TYPE_ID, p_value: "UGC" } },
    ]);
    expect(h.writes).toEqual([]);
  });

  it("saves a link, a hook text, a date, a number and a checkbox", async () => {
    renderPanel();
    open("Link to Asset");
    fireEvent.change(screen.getByLabelText("Link to Asset"), { target: { value: "https://files.example.test/b" } });
    fireEvent.click(saveIn(`task-cf-${LINK_ID}`));
    await within(row(`task-cf-${LINK_ID}`)).findByText("Saved");
    open("Goodo Ad Name Hook 1");
    fireEvent.change(screen.getByLabelText("Goodo Ad Name Hook 1"), { target: { value: "Second hook" } });
    fireEvent.click(saveIn("task-cf-hook1"));
    await within(row("task-cf-hook1")).findByText("Saved");
    open("Brief due");
    fireEvent.change(screen.getByLabelText("Brief due"), { target: { value: "2026-12-12" } });
    fireEvent.click(saveIn("task-cf-due"));
    await within(row("task-cf-due")).findByText("Saved");
    open("Budget");
    fireEvent.change(screen.getByLabelText("Budget"), { target: { value: "7.5" } });
    fireEvent.click(saveIn("task-cf-budget"));
    await within(row("task-cf-budget")).findByText("Saved");
    showEmpty();
    open("Rush");
    fireEvent.click(screen.getByLabelText("Rush"));
    fireEvent.click(saveIn("task-cf-rush"));
    await within(row("task-cf-rush")).findByText("Saved");
    expect(h.rpcs.filter((r) => r.fn === "os_set_task_field").map((r) => [r.args.p_field_id, r.args.p_value])).toEqual([
      [LINK_ID, "https://files.example.test/b"],
      ["hook1", "Second hook"],
      ["due", "2026-12-12"],
      ["budget", "7.5"],
      ["rush", "true"],
    ]);
  });

  it("clearing a field sends an empty value", async () => {
    renderPanel();
    open("Goodo Ad Name Hook 1");
    fireEvent.change(screen.getByLabelText("Goodo Ad Name Hook 1"), { target: { value: "" } });
    fireEvent.click(saveIn("task-cf-hook1"));
    await within(row("task-cf-hook1")).findByText("Saved");
    expect(h.rpcs.find((r) => r.fn === "os_set_task_field")!.args).toEqual({ p_task_id: "t1", p_field_id: "hook1", p_value: "" });
  });

  it("shows the database's refusal on that field only", async () => {
    h.rpcError = { message: "Podcast is not a choice of this field" };
    renderPanel();
    open("Type of Content");
    fireEvent.change(screen.getByLabelText("Type of Content"), { target: { value: "UGC" } });
    fireEvent.click(saveIn(`task-cf-${TYPE_ID}`));
    const alert = await within(row(`task-cf-${TYPE_ID}`)).findByRole("alert");
    expect(alert).toHaveTextContent("Could not save type of content: Podcast is not a choice of this field");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});

describe("a read-only task (an ended client)", () => {
  it("shows every value as text with no inputs and no edit or Save buttons", () => {
    renderPanel({ ...baseTask, read_only: true } as MyTaskRow);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    expect(within(row("task-panel-brief")).getByText("ClickUp").tagName).toBe("STRONG");
    expect(within(row("task-field-priority")).getByText("Normal")).toBeInTheDocument();
    expect(within(row("task-field-due")).getByText("Dec 10, 2026")).toBeInTheDocument();
    expect(within(row(`task-cf-${TYPE_ID}`)).getByText("Hook")).toBeInTheDocument();
    expect(within(row(`task-cf-${LINK_ID}`)).getByRole("link")).toHaveAttribute("href", "https://files.example.test/a");
    showEmpty();
    expect(within(row("task-cf-rush")).getByText("No")).toBeInTheDocument();
    expect(h.writes).toEqual([]);
    expect(h.rpcs.filter((r) => r.fn === "os_set_task_field")).toEqual([]);
  });

  it("shows the app brief message when a read-only task has none", () => {
    h.detail = { ...DETAIL, description: null, description_markdown: null };
    renderPanel({ ...baseTask, read_only: true } as MyTaskRow);
    expect(screen.getByText("No brief yet.")).toBeInTheDocument();
  });
});

describe("posting comments", () => {
  it("posts an internal note and a client comment through post_task_comment, then clears the box", async () => {
    renderPanel();
    const internal = screen.getByLabelText("Internal comment");
    const post = (id: string) => within(row(id)).getByRole("button", { name: "Post" });
    expect(post("task-panel-thread-internal")).toBeDisabled();
    fireEvent.change(internal, { target: { value: "  Cut 2 is up  " } });
    fireEvent.click(post("task-panel-thread-internal"));
    await waitFor(() => expect(internal).toHaveValue(""));
    const client = screen.getByLabelText("Comment to the client");
    fireEvent.change(client, { target: { value: "Here is v2" } });
    fireEvent.keyDown(client, { key: "Enter", metaKey: true });
    await waitFor(() => expect(client).toHaveValue(""));
    expect(h.rpcs.filter((r) => r.fn === "post_task_comment").map((r) => r.args)).toEqual([
      { p_task_id: "t1", p_thread: "internal", p_body: "Cut 2 is up", p_mentions: [] },
      { p_task_id: "t1", p_thread: "client", p_body: "Here is v2", p_mentions: [] },
    ]);
  });

  it("keeps the text and shows the error when the comment is refused", async () => {
    h.commentError = { message: "this client has ended" };
    renderPanel();
    const internal = screen.getByLabelText("Internal comment");
    fireEvent.change(internal, { target: { value: "Hello" } });
    fireEvent.click(within(row("task-panel-thread-internal")).getByRole("button", { name: "Post" }));
    const alert = await within(row("task-panel-thread-internal")).findByRole("alert");
    expect(alert).toHaveTextContent("Could not post the comment: this client has ended");
    expect(internal).toHaveValue("Hello");
  });

  it("offers no comment box on a read-only task", () => {
    renderPanel({ ...baseTask, read_only: true } as MyTaskRow);
    expect(screen.queryByLabelText("Internal comment")).toBeNull();
    expect(screen.queryByLabelText("Comment to the client")).toBeNull();
  });
});

describe("a brief made from the ClickUp template", () => {
  it("shows the script as a table, without <br> tags or the empty template rows", () => {
    h.detail = {
      ...DETAIL,
      description_markdown: [
        "### Goal / Angle",
        "Enemy: the abandoned tub.",
        "",
        "### Examples",
        "",
        "### Brief",
        "",
        "| | Script | Visual |",
        "| --- | --- | --- |",
        "| Hook | Half-used tub?<br><br> | Cabinet opens.<br> |",
        "| Body | | |",
      ].join("\n"),
    };
    renderPanel();
    const view = screen.getByTestId("task-panel-brief-view");
    expect(within(view).getByRole("heading", { name: "Goal / Angle" })).toBeInTheDocument();
    expect(within(view).queryByRole("heading", { name: "Examples" })).toBeNull();
    expect(within(view).getByRole("heading", { name: "Brief" })).toBeInTheDocument();
    const table = within(view).getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["", "Script", "Visual"]);
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByText("Half-used tub?")).toBeInTheDocument();
    expect(view.textContent).not.toMatch(/<br>|\||---|###/);
  });
});

describe("task modal: brief link (US-007)", () => {
  beforeEach(() => {
    h.detail = DETAIL;
    h.staff = STAFF;
    h.rpcs = [];
  });

  it("shows staff 'Copy brief link' for a ClickUp asset", async () => {
    h.role = "employee";
    renderPanel();
    const section = await screen.findByTestId("task-panel-brief-link");
    expect(within(section).getByRole("button", { name: "Copy brief link" })).toBeTruthy();
    h.role = undefined;
  });

  it("shows tagged notes with their author and timestamp in the shared asset panel", async () => {
    h.role = "employee";
    h.shootNotes = [{ id: "n1", body: "Use the tight takes.", kind: "change", author_name: "Chloe", created_at: "2026-12-12T17:00:00Z" }];
    try {
      renderPanel();
      const section = await screen.findByTestId("task-panel-shoot-notes");
      expect(within(section).getByRole("heading", { name: "From the shoot" })).toBeInTheDocument();
      expect(within(section).getByText("Use the tight takes.")).toBeInTheDocument();
      expect(within(section).getByText(/Chloe/)).toBeInTheDocument();
      expect(section.querySelector("time")).toHaveAttribute("datetime", "2026-12-12T17:00:00Z");
      expect(h.rpcs).toContainEqual({ fn: "list_task_shoot_notes", args: { p_task_id: baseTask.id } });
    } finally {
      h.role = undefined;
      h.shootNotes = [];
    }
  });

  it("does not show it to a non-staff login or for a task with no ClickUp id", async () => {
    h.role = "client";
    const { unmount } = renderPanel();
    await screen.findByTestId("task-panel-brief");
    expect(screen.queryByTestId("task-panel-brief-link")).toBeNull();
    unmount();
    h.role = "builder";
    h.detail = { ...DETAIL, clickup_task_id: null };
    renderPanel();
    await screen.findByTestId("task-panel-brief");
    expect(screen.queryByTestId("task-panel-brief-link")).toBeNull();
    h.role = undefined;
  });
});

describe("task modal: creator link (US-050)", () => {
  beforeEach(() => {
    h.detail = DETAIL;
    h.staff = STAFF;
    h.rpcs = [];
  });

  it("shows the creator as a link to the creator page, once per creator, and leaves the asset name alone", async () => {
    h.role = "employee";
    h.creators = [
      { creator_id: "c1", creator_name: "Avery", dashboard_creators: { name: "Avery Stone" } },
      { creator_id: "c1", creator_name: "Avery", dashboard_creators: { name: "Avery Stone" } },
    ];
    try {
      renderPanel();
      const section = await screen.findByTestId("task-panel-creators");
      expect(within(section).getByRole("heading", { name: "Creator" })).toBeInTheDocument();
      const link = within(section).getByRole("link", { name: "Avery Stone" });
      expect(link).toHaveAttribute("href", "/employee/creators/c1");
      expect(within(section).getAllByRole("link")).toHaveLength(1);
      expect(h.writes.filter((w) => w.values && "task_name" in w.values || w.values && "title" in w.values)).toHaveLength(0);
    } finally {
      h.role = undefined;
      h.creators = [];
    }
  });

  it("shows no creator section when the asset has no tracking row with a creator", async () => {
    h.role = "employee";
    try {
      renderPanel();
      await screen.findByTestId("task-panel-brief-link");
      expect(screen.queryByTestId("task-panel-creators")).toBeNull();
    } finally {
      h.role = undefined;
    }
  });

  it("is staff only", async () => {
    h.role = "client";
    h.creators = [{ creator_id: "c1", creator_name: "Avery", dashboard_creators: null }];
    try {
      renderPanel();
      await screen.findByTestId("task-panel-brief");
      expect(screen.queryByTestId("task-panel-creators")).toBeNull();
    } finally {
      h.role = undefined;
      h.creators = [];
    }
  });
});
