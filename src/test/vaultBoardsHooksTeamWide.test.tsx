/**
 * Boards and Hooks are the team's, like the Library. Staff read every vault item and (since
 * 20261221170003) every board, so neither page may narrow its list to what the signed-in person
 * created or saved. They used to filter by user_id, which left every other staff login looking at
 * empty Boards and Hooks tabs.
 */
import { render, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const eqCalls: [string, unknown][] = [];
const tableCalls: string[] = [];

function tableBuilder() {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = vi.fn(chain);
  builder.eq = vi.fn((col: string, val: unknown) => {
    eqCalls.push([col, val]);
    return builder;
  });
  builder.or = vi.fn(chain);
  builder.in = vi.fn(chain);
  builder.order = vi.fn(chain);
  builder.single = vi.fn(chain);
  builder.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
  return builder;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn((table: string) => {
      tableCalls.push(table);
      return tableBuilder();
    }),
    storage: { from: vi.fn(() => ({ createSignedUrls: vi.fn(async () => ({ data: [], error: null })) })) },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u2" } }) }));
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import BoardsPage from "@/features/vault/BoardsPage";
import HooksPage from "@/features/vault/HooksPage";

function renderPage(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  eqCalls.length = 0;
  tableCalls.length = 0;
});

describe("Vault Boards and Hooks are shared by staff", () => {
  it("Boards lists every board and never filters by the signed-in user", async () => {
    renderPage(<BoardsPage />);
    await waitFor(() => expect(tableCalls).toContain("boards"));
    expect(eqCalls.filter(([col]) => col === "user_id")).toEqual([]);
  });

  it("Hooks lists hooks from every saved ad and never filters by the signed-in user", async () => {
    renderPage(<HooksPage />);
    await waitFor(() => expect(tableCalls).toContain("inspiration_items"));
    expect(eqCalls.filter(([col]) => col === "user_id")).toEqual([]);
  });
});
