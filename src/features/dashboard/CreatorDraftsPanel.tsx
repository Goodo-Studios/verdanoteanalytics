// Creators > Tracking (US-052): the next email for each creator stage, as Gmail drafts. When a
// tracking row reaches a stage (approved, product requested, ready for creator, tracking added,
// footage due) the draft appears here; one button makes the waiting drafts in the signed-in
// person's own Gmail. Nothing is ever sent: Ellie reviews and sends from Gmail.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ensureRowBriefLink } from "@/features/public-links/briefLinkApi";
import { GMAIL_FLAG_TEXT, gmailFlagFrom, withoutGmailFlag, type GmailFlag } from "./gmailFlag";
import {
  createCreatorDrafts,
  gmailConnectUrl,
  gmailDisconnect,
  gmailStatus,
  loadCreatorDraftEvents,
  previewCreatorDrafts,
  saveClientContact,
  type CreatorDraftEvent,
  type CreatorDraftItem,
  type GmailStatus,
} from "./emailDraftsApi";

const STAGE_NAMES: Record<string, string> = {
  approved: "Approved",
  product_request: "Product request",
  ready: "Ready for creator",
  tracking: "Tracking added",
  footage_3d: "Footage due in 3 days",
  footage_1d: "Footage due tomorrow",
  footage_today: "Footage due today",
};

const GAP_NAMES: Record<string, string> = {
  email: "no email address",
  contract_link: "no SignWell contract link",
  brief_link: "no brief link yet",
  upload_link: "no Rolka upload link",
  footage_due: "no footage due date",
  eta: "no ETA",
  tracking: "no tracking number",
  client_contact_name: "no client contact name",
  shipping_address: "no shipping address",
  product: "no product",
  asset_name: "no asset name",
};

const gapText = (g: string) => GAP_NAMES[g] ?? g.replace(/_/g, " ");

export function CreatorDraftsPanel() {
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [items, setItems] = useState<CreatorDraftItem[] | null>(null);
  const [recent, setRecent] = useState<CreatorDraftEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flag, setFlag] = useState<GmailFlag | null>(null);
  const [contact, setContact] = useState<Record<string, { name: string; email: string }>>({});

  const load = useCallback(async () => {
    try {
      const s = await gmailStatus();
      setStatus(s);
      setRecent(await loadCreatorDraftEvents().catch(() => []));
      if (s.configured && s.connected) {
        let preview = await previewCreatorDrafts();
        // A ready-for-creator draft needs the row's brief link: make it now, then look again.
        const needLink = preview.items.filter((i) => i.stage_key === "ready" && i.gaps.includes("brief_link"));
        if (needLink.length) {
          const made = await Promise.all(needLink.map((i) => ensureRowBriefLink(i.production_id).then(() => true, () => false)));
          if (made.some(Boolean)) preview = await previewCreatorDrafts();
        }
        setItems(preview.items);
      } else setItems([]);
      setError(null);
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : "The creator drafts could not be checked.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // The callback's ?gmail= flag: read once, say what happened, then take it out of the address.
  useEffect(() => {
    const f = gmailFlagFrom(window.location.search);
    if (!f) return;
    setFlag(f);
    window.history.replaceState(window.history.state, "", window.location.pathname + withoutGmailFlag(window.location.search) + window.location.hash);
  }, []);

  const connect = async () => {
    try {
      window.location.href = await gmailConnectUrl(window.location.pathname + withoutGmailFlag(window.location.search));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gmail could not be connected.");
    }
  };

  const create = async () => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const r = await createCreatorDrafts(false);
      setNotice(`${r.created.length} draft${r.created.length === 1 ? "" : "s"} created in ${r.email}. Open Gmail to review and send them yourself.${r.held ? ` ${r.held} waiting on missing details.` : ""}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The drafts could not be created.");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setError(null);
    setNotice(null);
    try {
      await gmailDisconnect();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gmail could not be disconnected.");
    }
  };

  const flagNote = flag && (
    <p role={flag === "connected" ? "status" : "alert"} className={flag === "connected" ? "text-xs text-green-700" : "text-xs text-destructive"} data-testid="gmail-flag">
      {GMAIL_FLAG_TEXT[flag]}
    </p>
  );

  const saveContact = async (slug: string) => {
    const c = contact[slug];
    if (!c) return;
    setError(null);
    try {
      await saveClientContact(slug, c.name.trim() || null, c.email.trim() || null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The contact could not be saved.");
    }
  };

  if (!status) return null;
  if (!status.configured) {
    return (
      <section aria-label="Creator email drafts" className="rounded-lg border p-3 text-sm" data-testid="creator-drafts">
        <h2 className="font-semibold">Creator email drafts</h2>
        <p className="text-xs text-muted-foreground">Gmail drafts are not set up yet, so stage emails cannot be drafted. Still needed: {(status.missing ?? []).join(", ") || "the Google Gmail settings"}.</p>
        {flagNote}
      </section>
    );
  }
  if (!status.connected) {
    return (
      <section aria-label="Creator email drafts" className="rounded-lg border p-3 text-sm" data-testid="creator-drafts">
        <h2 className="font-semibold">Creator email drafts</h2>
        <p className="text-xs text-muted-foreground">Connect your Gmail and the next email for each creator stage will wait here as a draft for you to send.</p>
        {flagNote}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Button size="sm" className="mt-2" onClick={() => void connect()}>Connect Gmail</Button>
      </section>
    );
  }

  const ready = (items ?? []).filter((i) => i.ready);
  const waiting = (items ?? []).filter((i) => !i.ready);
  if (!items?.length && !recent.length && !error && !notice) {
    return (
      <section aria-label="Creator email drafts" className="rounded-lg border p-3 text-sm" data-testid="creator-drafts">
        {flagNote}
        <p className="text-xs text-muted-foreground" data-testid="gmail-connected">
          Gmail connected as {status.email}. No creator drafts are waiting.{" "}
          <button type="button" className="underline" onClick={() => void disconnect()}>Disconnect</button>
        </p>
      </section>
    );
  }
  return (
    <section aria-label="Creator email drafts" className="rounded-lg border p-3 text-sm" data-testid="creator-drafts">
      <h2 className="font-semibold">Creator email drafts ({ready.length} ready{waiting.length ? `, ${waiting.length} waiting on details` : ""})</h2>
      <p className="text-xs text-muted-foreground">Drafts go to {status.email}. Verdanote never sends them: open Gmail, check each one and send it yourself.{" "}
        <button type="button" className="underline" onClick={() => void disconnect()}>Disconnect</button>
      </p>
      {flagNote}
      {notice && <p role="status" className="text-xs">{notice}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <ul className="mt-1">
        {(items ?? []).map((i) => {
          const slug = i.client_slug ?? "";
          const needsContact = i.stage_key === "product_request" && slug && (i.gaps.includes("email") || i.gaps.includes("client_contact_name"));
          return (
            <li key={`${i.production_id}:${i.stage_key}`} className="border-t py-1" data-testid={`creator-draft-${i.production_id}-${i.stage_key}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{STAGE_NAMES[i.stage_key] ?? i.label}</strong>: {i.creator_name ?? "Creator"}{i.client_name ? `, ${i.client_name}` : ""}
                </span>
                <span className={i.ready ? "text-xs text-green-700" : "text-xs text-amber-700"}>{i.ready ? "ready" : `waiting: ${i.gaps.map(gapText).join(", ")}`}</span>
              </div>
              {needsContact && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  <input aria-label="Client contact name" placeholder="Client contact name" className="h-8 rounded border px-2" value={contact[slug]?.name ?? ""} onChange={(e) => setContact({ ...contact, [slug]: { name: e.target.value, email: contact[slug]?.email ?? "" } })} />
                  <input aria-label="Client contact email" placeholder="Client contact email" className="h-8 rounded border px-2" value={contact[slug]?.email ?? ""} onChange={(e) => setContact({ ...contact, [slug]: { name: contact[slug]?.name ?? "", email: e.target.value } })} />
                  <Button size="sm" variant="outline" onClick={() => void saveContact(slug)}>Save contact</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {ready.length > 0 && (
        <Button size="sm" className="mt-2" disabled={busy} onClick={() => void create()}>
          {busy ? "Creating..." : `Create ${ready.length} draft${ready.length === 1 ? "" : "s"} in Gmail`}
        </Button>
      )}
      {recent.length > 0 && (
        <details className="mt-2 text-xs" data-testid="creator-draft-log">
          <summary className="cursor-pointer">Recently drafted ({recent.length})</summary>
          <ul>
            {recent.map((e) => (
              <li key={e.id}>
                {new Date(e.created_at).toLocaleDateString()}: {STAGE_NAMES[e.stage_key] ?? e.stage_key}, {e.creator_productions?.creator_name ?? "creator"}{e.creator_productions?.asset_name ? ` (${e.creator_productions.asset_name})` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
