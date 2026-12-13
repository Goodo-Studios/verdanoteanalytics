/**
 * The Vault library is the team's. Staff read every item (database row rules), so the page must
 * not narrow the list to the ads the signed-in person saved. It used to filter by user_id, which
 * left every other staff member (and any second login) looking at "No inspiration saved yet"
 * while the library held more than a thousand ads.
 */
import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Saved by u1. The person looking at the page is u2.
const ROWS = [
  {
    id: "it1", user_id: "u1", status: "ready", platform: "facebook_ad", title: "Saved by someone else",
    thumbnail_path: null, file_path: "a/file1.mp4", thumbnail_url: null, video_url: null,
    creator_handle: null, brand_name: null, error_message: null, is_featured: false,
    created_at: "2026-08-01T00:00:00Z", inspiration_transcripts: [], inspiration_frameworks: [],
  },
];

const eqCalls: [string, unknown][] = [];
const tableCalls: string[] = [];

function tableBuilder(rows: unknown[]) {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = vi.fn(chain);
  builder.eq = vi.fn((col: string, val: unknown) => {
    eqCalls.push([col, val]);
    return builder;
  });
  builder.in = vi.fn(chain);
  builder.order = vi.fn(chain);
  builder.range = vi.fn(chain);
  builder.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
  return builder;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn((table: string) => {
      tableCalls.push(table);
      return table === "inspiration_items" ? tableBuilder(ROWS) : tableBuilder([]);
    }),
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: vi.fn(),
        createSignedUrls: vi.fn(async (paths: string[]) => ({
          data: paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${p}`, error: null })),
          error: null,
        })),
      })),
    },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u2" } }) }));
vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import LibraryPage from "@/features/vault/LibraryPage";

beforeEach(() => {
  eqCalls.length = 0;
  tableCalls.length = 0;
});

describe("Vault library is shared by staff", () => {
  it("lists ads saved by someone else and never filters by the signed-in user", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <LibraryPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.queryByText("No inspiration saved yet.")).toBeNull());
    expect(tableCalls).toContain("inspiration_items");
    expect(eqCalls.filter(([col]) => col === "user_id" || col === "inspiration_items.user_id")).toEqual([]);
  });
});
