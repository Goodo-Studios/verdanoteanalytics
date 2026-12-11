import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() }, rpc: vi.fn() } }));

import { exportPath, periodStarts } from "./adStudioHistory";

describe("ad studio history helpers", () => {
  it("puts exports under the account's exports folder with the aspect in the name", () => {
    const p = exportPath("act_b", "4:5", new Date("2026-12-11T04:05:06.789Z"));
    expect(p).toMatch(/^act_b\/exports\/20261211T040506Z-4x5-[0-9a-f]{8}\.png$/);
  });

  it("starts weeks on Monday and months on the 1st, in UTC", () => {
    expect(periodStarts(new Date("2026-12-11T12:00:00Z"))).toEqual({ week: "2026-12-07", month: "2026-12-01" });
    expect(periodStarts(new Date("2026-12-07T00:30:00Z"))).toEqual({ week: "2026-12-07", month: "2026-12-01" });
    expect(periodStarts(new Date("2026-12-06T23:59:00Z"))).toEqual({ week: "2026-11-30", month: "2026-12-01" });
  });
});
