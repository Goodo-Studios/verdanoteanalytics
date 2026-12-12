/**
 * US-041 bulk add to board and US-042 send to ClickUp, in the vault.
 *
 * - bulkAddToBoard puts every selected item on the board, skips and counts items already there,
 *   and never inserts a duplicate.
 * - The bulk modal adds the selected items to the picked board and says how many were skipped.
 * - The ClickUp send dialog sends the item to the picked client's list and shows the
 *   write guard's message when the list is not allowed.
 */
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";

let BOARD_ITEMS: { board_id: string; item_id: string }[] = [];
const upserts: { rows: { board_id: string; item_id: string }[]; opts: unknown }[] = [];
const BOARDS = [
  { id: "b-hook", name: "Hook Inspiration", user_id: "u1", created_at: "2026-12-01T00:00:00Z" },
  { id: "b-other", name: "Other", user_id: "u1", created_at: "2026-11-01T00:00:00Z" },
];
const CLIENTS = [{ slug: "bearaby", name: "Bearaby" }];
const invoke = vi.fn();

function builder(table: string) {
  const filters: Record<string, unknown> = {};
  let inFilter: string[] | null = null;
  let pendingUpsert: { board_id: string; item_id: string }[] | null = null;
  const b: Record<string, unknown> = {};
  b.select = vi.fn(() => b);
  b.order = vi.fn(() => b);
  b.eq = vi.fn((col: string, val: unknown) => {
    filters[col] = val;
    return b;
  });
  b.in = vi.fn((_col: string, vals: string[]) => {
    inFilter = vals;
    return b;
  });
  b.upsert = vi.fn((rows: { board_id: string; item_id: string }[], opts: unknown) => {
    upserts.push({ rows, opts });
    pendingUpsert = rows.filter((r) => !BOARD_ITEMS.some((x) => x.board_id === r.board_id && x.item_id === r.item_id));
    BOARD_ITEMS.push(...pendingUpsert);
    return b;
  });
  b.then = (resolve: (r: { data: unknown; error: null }) => unknown) => {
    let data: unknown = [];
    if (pendingUpsert) data = pendingUpsert.map((r) => ({ item_id: r.item_id }));
    else if (table === "boards") data = BOARDS;
    else if (table === "clients") data = CLIENTS;
    else if (table === "board_items") {
      data = BOARD_ITEMS.filter((r) => r.board_id === filters.board_id && (!inFilter || inFilter.includes(r.item_id)))
        .map((r) => ({ item_id: r.item_id }));
    }
    return Promise.resolve({ data, error: null }).then(resolve);
  };
  return b;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn((table: string) => builder(table)),
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
  },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1" } }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { bulkAddToBoard, bulkAddMessage } from "@/features/vault/bulkAddToBoard";
import { BulkAddToBoardModal } from "@/features/vault/components/BulkAddToBoardModal";
import { SendToClickUpDialog } from "@/features/vault/components/SendToClickUpDialog";

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  BOARD_ITEMS = [];
  upserts.length = 0;
  invoke.mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

describe("bulkAddToBoard", () => {
  it("adds every new item and ignores duplicates in the conflict", async () => {
    const result = await bulkAddToBoard("b-hook", ["i1", "i2", "i3", "i4"]);
    expect(result).toEqual({ added: 4, skipped: 0 });
    expect(BOARD_ITEMS.filter((r) => r.board_id === "b-hook")).toHaveLength(4);
    expect(upserts[0].opts).toEqual({ onConflict: "board_id,item_id", ignoreDuplicates: true });
  });

  it("skips and counts items already on the board", async () => {
    BOARD_ITEMS = [{ board_id: "b-hook", item_id: "i2" }];
    const result = await bulkAddToBoard("b-hook", ["i1", "i2", "i2", "i3"]);
    expect(result).toEqual({ added: 2, skipped: 1 });
    expect(upserts[0].rows.map((r) => r.item_id)).toEqual(["i1", "i3"]);
  });

  it("writes nothing when every item is already there", async () => {
    BOARD_ITEMS = [{ board_id: "b-hook", item_id: "i1" }];
    expect(await bulkAddToBoard("b-hook", ["i1"])).toEqual({ added: 0, skipped: 1 });
    expect(upserts).toHaveLength(0);
  });

  it("says what happened", () => {
    expect(bulkAddMessage({ added: 4, skipped: 0 }, "Hook Inspiration")).toBe("4 items added to Hook Inspiration");
    expect(bulkAddMessage({ added: 1, skipped: 2 }, "X")).toBe("1 item added to X (2 already there)");
    expect(bulkAddMessage({ added: 0, skipped: 3 }, "X")).toBe("All 3 items were already on X");
  });
});

describe("BulkAddToBoardModal", () => {
  it("adds 4 selected items to Hook Inspiration and closes", async () => {
    const onDone = vi.fn();
    const onOpenChange = vi.fn();
    wrap(<BulkAddToBoardModal itemIds={["i1", "i2", "i3", "i4"]} open onOpenChange={onOpenChange} onDone={onDone} />);
    fireEvent.click(await screen.findByRole("option", { name: /Hook Inspiration/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add 4 items" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(BOARD_ITEMS.filter((r) => r.board_id === "b-hook").map((r) => r.item_id)).toEqual(["i1", "i2", "i3", "i4"]);
    expect(toast.success).toHaveBeenCalledWith("4 items added to Hook Inspiration");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("reports items that were already on the board", async () => {
    BOARD_ITEMS = [{ board_id: "b-hook", item_id: "i1" }];
    wrap(<BulkAddToBoardModal itemIds={["i1", "i2"]} open onOpenChange={() => {}} />);
    fireEvent.click(await screen.findByRole("option", { name: /Hook Inspiration/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add 2 items" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 item added to Hook Inspiration (1 already there)"));
  });

  it("cannot add until a board is picked", async () => {
    wrap(<BulkAddToBoardModal itemIds={["i1"]} open onOpenChange={() => {}} />);
    await screen.findByRole("option", { name: /Hook Inspiration/ });
    expect(screen.getByRole("button", { name: "Add 1 item" })).toBeDisabled();
  });
});

describe("SendToClickUpDialog", () => {
  const ITEM = "11111111-2222-4333-8444-555555555555";

  it("sends the item to the picked client's list as a new task", async () => {
    invoke.mockImplementation((_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.action === "vault_tasks") {
        return Promise.resolve({ data: { tasks: [{ id: "86bc00t12", name: "December Asset 12", status: "editing" }] }, error: null });
      }
      return Promise.resolve({
        data: { url: "https://app.clickup.com/t/86bcnew01", task_name: "December Asset 13 - Hook ref", mode: "task", recorded: true },
        error: null,
      });
    });
    const onSent = vi.fn();
    wrap(<SendToClickUpDialog open onOpenChange={() => {}} itemId={ITEM} itemTitle="Hook ref" onSent={onSent} />);
    const client = await screen.findByLabelText("Client");
    await screen.findByRole("option", { name: "Bearaby" });
    fireEvent.change(client, { target: { value: "bearaby" } });
    await screen.findByRole("option", { name: /Add link to: December Asset 12/ });
    expect(screen.getByLabelText("Short title")).toHaveValue("Hook ref");
    fireEvent.click(screen.getByRole("button", { name: "Send to ClickUp" }));
    await screen.findByText("Task created in ClickUp.");
    expect(invoke).toHaveBeenLastCalledWith("push-brief-to-clickup", {
      body: { action: "vault_send", client_slug: "bearaby", item_id: ITEM, target: "new", title: "Hook ref" },
    });
    expect(screen.getByRole("link", { name: /December Asset 13 - Hook ref/ })).toHaveAttribute("href", "https://app.clickup.com/t/86bcnew01");
    expect(onSent).toHaveBeenCalled();
  });

  it("adds the link to an existing task", async () => {
    invoke.mockImplementation((_fn: string, { body }: { body: Record<string, unknown> }) =>
      Promise.resolve(
        body.action === "vault_tasks"
          ? { data: { tasks: [{ id: "86bc00t12", name: "December Asset 12", status: "editing" }] }, error: null }
          : { data: { url: "https://app.clickup.com/t/86bc00t12", task_name: "December Asset 12", mode: "link" }, error: null },
      )
    );
    wrap(<SendToClickUpDialog open onOpenChange={() => {}} itemId={ITEM} itemTitle="Hook ref" />);
    await screen.findByRole("option", { name: "Bearaby" });
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "bearaby" } });
    await screen.findByRole("option", { name: /Add link to: December Asset 12/ });
    fireEvent.change(screen.getByLabelText("ClickUp task"), { target: { value: "86bc00t12" } });
    expect(screen.queryByLabelText("Short title")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send to ClickUp" }));
    await screen.findByText("Link added to the ClickUp task.");
    expect(invoke).toHaveBeenLastCalledWith("push-brief-to-clickup", {
      body: { action: "vault_send", client_slug: "bearaby", item_id: ITEM, target: "86bc00t12" },
    });
  });

  it("shows the write guard's message when the list is not allowed", async () => {
    const message = "ClickUp is read-only in this environment. Nothing was changed in ClickUp.";
    invoke.mockImplementation((_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.action === "vault_tasks") return Promise.resolve({ data: { tasks: [] }, error: null });
      const context = new Response(JSON.stringify({ error: message, read_only: true }), { status: 403 });
      return Promise.resolve({ data: null, error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { context }) });
    });
    wrap(<SendToClickUpDialog open onOpenChange={() => {}} itemId={ITEM} itemTitle="Hook ref" />);
    await screen.findByRole("option", { name: "Bearaby" });
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "bearaby" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Send to ClickUp" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Send to ClickUp" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });
});
