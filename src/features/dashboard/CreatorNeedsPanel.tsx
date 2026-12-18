// Creators > Creators (US-048): what each client needs next month, from the strategists' answers to
// the monthly form. Shows who has answered, copies a client's form link, and copies the Slack post
// the Zapier workflow sends on the third Monday. Nothing is sent from here.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ensureNeedsLink, loadNeeds } from "./creatorNeedsApi";
import { disclosuresText, monthName, needsByClient, needsMonth, needsUrl, nextThirdMonday, slackPostText, type CreatorNeed } from "./creatorNeedsModel";

export interface NeedsClient {
  slug: string;
  name: string;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CreatorNeedsPanel({ clients }: { clients: NeedsClient[] }) {
  const now = useMemo(() => new Date(), []);
  const month = needsMonth(now);
  const [needs, setNeeds] = useState<CreatorNeed[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setNeeds(await loadNeeds(month));
      setError(null);
    } catch {
      setNeeds([]);
      setError("Could not load creator needs.");
    }
  }, [month]);
  useEffect(() => {
    void load();
  }, [load]);

  const byClient = needsByClient(needs ?? [], month);
  const answered = clients.filter((c) => byClient.has(c.slug)).length;

  const copyLink = async (c: NeedsClient) => {
    setNotice(null);
    setError(null);
    try {
      const url = needsUrl(await ensureNeedsLink(c.slug), month);
      setNotice((await copyText(url)) ? `${c.name} form link copied.` : `Copy the link: ${url}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The link could not be made.");
    }
  };

  const copyPost = async () => {
    setNotice(null);
    setError(null);
    try {
      const links = await Promise.all(clients.map(async (c) => ({ name: c.name, token: await ensureNeedsLink(c.slug) })));
      const text = slackPostText(month, links);
      setNotice((await copyText(text)) ? "Slack post copied." : `Copy the post: ${text}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The links could not be made.");
    }
  };

  return (
    <section aria-label="Creator needs" className="space-y-2 rounded-lg border p-3 text-sm" data-testid="creator-needs-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Creator needs for {monthName(month)}</h2>
        <span className="text-xs text-muted-foreground" data-testid="needs-progress">{answered} of {clients.length} clients answered. Next request: {nextThirdMonday(now)} (third Monday).</span>
      </div>
      {notice && <p role="status" className="text-xs">{notice}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <ul className="divide-y">
        {clients.map((c) => {
          const n = byClient.get(c.slug);
          return (
            <li key={c.slug} className="flex flex-wrap items-center justify-between gap-2 py-1" data-testid={`need-${c.slug}`}>
              <span>
                <span className="font-medium">{c.name}</span>{" "}
                {n ? (
                  <span data-testid={`need-answer-${c.slug}`}>
                    {n.creators_count} {n.creators_count === 1 ? "creator" : "creators"}{n.creator_type ? `, ${n.creator_type}` : ""}. Disclosures: {disclosuresText(n)}.{n.must_haves ? ` Must-haves: ${n.must_haves}` : ""}
                  </span>
                ) : <span className="text-muted-foreground">Not answered yet</span>}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => void copyLink(c)}>Copy form link</Button>
            </li>
          );
        })}
      </ul>
      {clients.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => void copyPost()}>Copy the Slack post</Button>}
    </section>
  );
}
