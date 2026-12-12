import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ReviewedBriefControls } from "@/features/ad-studio/ReviewedBriefControls";
import { reviewedBriefText } from "@/features/ad-studio/reviewedBrief";
import type { Brief } from "@/hooks/useBriefsApi";

vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/employee" }));
vi.mock("@/features/ad-studio/reviewedBrief", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/ad-studio/reviewedBrief")>(),
  loadReviewedReferences: async () => [
    { id: "vault-v1", name: "Vault reference", dataUrl: "https://assets.test/source.png" },
    { id: "library-r1", name: "Client blanket", dataUrl: "https://assets.test/blanket.png" },
  ],
}));

it("shows the saved references and waits for edited copy to save before opening Ad Studio", async () => {
  const brief = { id: "b1", account_id: "act_bearaby", vault_item_id: "v1", ad_studio_reference_ids: ["r1"] } as Brief & { vault_item_id: string };
  let resolveSave!: () => void;
  const save = vi.fn(() => new Promise<void>((resolve) => { resolveSave = resolve; }));
  function StudioDestination() { return <p>{useLocation().search}</p>; }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ReviewedBriefControls brief={brief} dirty saving={false} save={save} />} />
          <Route path="/employee/ad-studio" element={<StudioDestination />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Client blanket")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View source Vault ad" })).toHaveAttribute("href", "/employee/ad-library/v1");
  fireEvent.click(screen.getByRole("button", { name: "Generate in Ad Studio" }));
  expect(save).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("?brief=b1")).toBeNull();
  resolveSave();
  expect(await screen.findByText("?brief=b1")).toBeInTheDocument();
  expect(reviewedBriefText({ angle_goal: "Reviewed goal", brief: "Edited hook and copy" })).toBe("Reviewed goal\n\nEdited hook and copy");
});
