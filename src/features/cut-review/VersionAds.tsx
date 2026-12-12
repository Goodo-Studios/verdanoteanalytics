import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useBusy } from "@/hooks/useBusy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TaskVersion } from "@/lib/cutReview";

interface Candidate {
  id: string;
  name: string;
  account: string;
}

interface AdReview {
  decision: string | null;
  approvedAt: string | null;
  links: { id: string; name: string; current: boolean }[];
  matches: Candidate[];
}

// These new RPCs are absent from the generated client until the schema deploys.
interface VersionRpc {
  rpc(name: "os_version_ad_review" | "os_confirm_version_ad", args: Record<string, string | null>):
    PromiseLike<{ data: unknown; error: { code?: string } | null }>;
}
const db = supabase as unknown as VersionRpc;

async function review(versionId: string, search: string) {
  const { data, error } = await db.rpc("os_version_ad_review", {
    p_version_id: versionId, p_search: search,
  });
  const reviewData = data as AdReview | null;
  if (error || !Array.isArray(reviewData?.links) || !Array.isArray(reviewData?.matches)) {
    throw new Error("Ad links could not load.");
  }
  return reviewData;
}

export function VersionAds({ version }: { version: TaskVersion }) {
  const cache = useQueryClient();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [problem, setProblem] = useState("");
  const { busy, run } = useBusy();
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ["version-ads", version.id, search],
    queryFn: () => review(version.id, search),
    retry: false,
  });

  if (isError) return <button type="button" className="text-sm underline" onClick={() => void refetch()}>Ad links unavailable. Retry</button>;
  if (!data) return <p className="text-sm">Loading ad links…</p>;

  const confirm = async (ad: Candidate) => {
    setProblem("");
    const { error } = await db.rpc("os_confirm_version_ad", {
      p_version_id: version.id, p_decision_id: data.decision, p_ad_id: ad.id,
    });
    if (error) {
      setProblem(error.code === "23505"
        ? "This ad or approval is already linked elsewhere. Check the original link."
        : "Could not confirm the link. Check the approval and ad again.");
    } else {
      setInput("");
      setSearch("");
      await cache.invalidateQueries({ queryKey: ["ad-version", ad.account, ad.id] });
    }
    await cache.invalidateQueries({ queryKey: ["version-ads"] });
  };

  return (
    <section className="space-y-2 rounded-md border p-3 text-sm" aria-label="Ads for this cut">
      <p className="font-medium">Version {version.version_no} · Linked ads</p>
      {data.links.length === 0 && <p>No linked ad</p>}
      {data.links.map((ad) => (
        <p key={ad.id} className="break-words">{ad.name} · {ad.id}{!ad.current && " · Previous approval"}</p>
      ))}
      {data.decision && data.approvedAt ? (
        <>
          <form className="flex gap-2" onSubmit={(event) => {
            event.preventDefault();
            setProblem("");
            setSearch(input.trim());
          }}>
            <Input aria-label="Ad ID or exact code" placeholder="Ad ID or exact code" value={input} disabled={busy}
              onChange={(event) => { setInput(event.target.value); setSearch(""); setProblem(""); }} />
            <Button size="sm" type="submit" disabled={!input.trim() || busy || isFetching}>Find ad</Button>
          </form>
          {search && !isFetching && (
            <div className="space-y-2">
              {data.matches.length === 0 ? <p>No matching ad for this client.</p> : (
                <p>Check the cut against the client’s approval on {new Date(data.approvedAt).toLocaleDateString()}. Confirm only the ad that uses this version.</p>
              )}
              {data.matches.length > 20 && <p>Showing 20 matches. Enter an ad ID to narrow the results.</p>}
              {data.matches.slice(0, 20).map((ad) => (
                <div key={ad.id} className="space-y-1 break-words">
                  <p>{ad.name} · {ad.account} · {ad.id}</p>
                  {data.links.some((link) => link.id === ad.id) ? <p>Already linked</p> : (
                    <Button type="button" size="sm" variant="outline" disabled={busy}
                      onClick={() => void run(() => confirm(ad))}>Confirm version {version.version_no} for ad {ad.id}</Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      ) : <p className="text-muted-foreground">A current client approval for this cut is required.</p>}
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}
