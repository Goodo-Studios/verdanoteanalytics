import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useRolePrefix } from "@/hooks/useRolePath";
import type { Brief } from "@/hooks/useBriefsApi";
import { loadReviewedReferences, reviewedBriefUrl } from "./reviewedBrief";

export function ReviewedBriefControls({ brief, save, dirty, saving }: {
  brief: Brief & { vault_item_id: string };
  save: () => Promise<void>;
  dirty: boolean;
  saving: boolean;
}) {
  const navigate = useNavigate();
  const prefix = useRolePrefix();
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const productIds = brief.ad_studio_reference_ids ?? [];
  const { data: refs, isPending, isError } = useQuery({
    queryKey: ["brief-ad-studio-references", brief.vault_item_id, brief.account_id, productIds],
    queryFn: () => loadReviewedReferences(brief.vault_item_id, brief.account_id, productIds),
  });

  async function openAdStudio() {
    setOpening(true);
    setOpenError("");
    try {
      if (dirty) await save();
      navigate(reviewedBriefUrl(prefix, brief.id));
    } catch {
      setOpenError("Could not save your edits. Try again before opening Ad Studio.");
    } finally {
      setOpening(false);
    }
  }

  return (
    <section className="space-y-3 rounded-md border p-3" aria-label="Ad Studio references">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link className="text-sm underline underline-offset-2" to={`${prefix}/ad-library/${brief.vault_item_id}`}>View source Vault ad</Link>
        <Button size="sm" disabled={saving || opening} onClick={() => void openAdStudio()}>Generate in Ad Studio</Button>
      </div>
      {isPending && <p role="status" className="text-sm">Loading saved references…</p>}
      {isError && <p role="alert" className="text-sm">Could not load the saved references.</p>}
      {openError && <p role="alert" className="text-sm text-destructive">{openError}</p>}
      {!!refs?.length && (
        <ul className="flex flex-wrap gap-3">
          {refs.map((ref) => (
            <li key={ref.id} className="w-24 space-y-1">
              <img alt="" src={ref.dataUrl} className="size-24 rounded border object-cover" />
              <span className="block break-words text-xs">{ref.name}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
