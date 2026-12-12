import { ClickUpConnectionSection } from "@/components/user-settings/ClickUpConnectionSection";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));

const ada = { clickup_user_id: "101", clickup_username: "Ada", connected_at: "2026-12-12T14:00:00Z" };

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

it("connects, replaces a token, and disconnects from the profile section", async () => {
  invoke
    .mockResolvedValueOnce({ data: { connection: null }, error: null })
    .mockResolvedValueOnce({ data: { connection: ada }, error: null })
    .mockResolvedValueOnce({ data: { connection: { ...ada, clickup_username: "Ada New" } }, error: null })
    .mockResolvedValueOnce({ data: { connection: null }, error: null });

  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ClickUpConnectionSection userId="fixture-user" />
    </QueryClientProvider>,
  );

  const connect = await screen.findByRole("button", { name: "Connect ClickUp" });
  const input = screen.getByLabelText("ClickUp personal API token");
  expect(input).toHaveAttribute("type", "password");
  fireEvent.change(input, { target: { value: "pk_fixture-example" } });
  fireEvent.click(connect);
  expect(await screen.findByText("Ada")).toBeInTheDocument();
  expect(input).toHaveValue("");
  expect(invoke).toHaveBeenNthCalledWith(2, "clickup-connection", {
    body: { action: "connect", token: "pk_fixture-example" },
  });

  fireEvent.change(input, { target: { value: "pk_fixture-replacement" } });
  fireEvent.click(screen.getByRole("button", { name: "Replace token" }));
  expect(await screen.findByText("Ada New")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByRole("button", { name: "Connect ClickUp" })).toBeInTheDocument();
  expect(invoke).toHaveBeenNthCalledWith(4, "clickup-connection", { body: { action: "disconnect" } });
});
