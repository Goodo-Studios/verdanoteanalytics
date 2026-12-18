// The page a client opens from the add-tracking link in a product request (US-047). No login, no
// staff menu, nothing that links into the app. The client enters the tracking number (and the
// carrier if they know it) and it goes straight onto the shipment. It reads and writes only
// through the public-link function with the secret in the address, and it sees only the client's
// name, what is being shipped and the number already saved: no creator, address or other client.
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { lookupLink } from "@/lib/carrierTracking";
import { FAILURE_COPY, callPublicLink, type LinkFailure } from "./publicLinkApi";
import { PublicShell } from "./PublicShell";

interface Shipment {
  client_name: string;
  item: "product" | "prop";
  tracking_number: string | null;
  carrier: string | null;
  shipment_status: string;
  delivered: boolean;
}

export const TRACKING_CARRIERS = ["UPS", "USPS", "FedEx", "DHL", "OnTrac", "Amazon", "SPX", "CIRRO", "Canada Post", "Other"];

/** The same rule the database applies, so a typo is caught before the request. */
export function trackingProblem(raw: string): string | null {
  const t = raw.trim();
  if (!t) return "Enter the tracking number.";
  if (t.length < 6 || t.length > 100 || !/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(t)) return "That does not look like a tracking number. Copy it from the shipping confirmation.";
  return null;
}

export default function PublicTrackingPage() {
  const { token = "" } = useParams<{ token: string }>();
  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [failure, setFailure] = useState<LinkFailure | null>(null);
  const [number, setNumber] = useState("");
  const [carrier, setCarrier] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setFailure(null);
    const r = await callPublicLink<Shipment>({ type: "shipment", action: "get", token });
    if (r.ok) {
      setShipment(r.data);
      setNumber(r.data.tracking_number ?? "");
      setCarrier(r.data.carrier ?? "");
    } else {
      setFailure(r.reason);
    }
  }, [token]);
  useEffect(() => {
    setShipment(null);
    setSaved(false);
    setProblem(null);
    void load();
  }, [load]);

  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = trackingProblem(number);
    setProblem(p);
    if (p) return;
    setBusy(true);
    setSaved(false);
    const r = await callPublicLink<{ ok: true }>({ type: "shipment", action: "set", token, tracking_number: number.trim(), carrier: carrier || null });
    setBusy(false);
    if (r.ok) {
      setSaved(true);
      void load();
      return;
    }
    if (r.reason === "invalid") setProblem("That did not go through. Check the tracking number and try again.");
    else if (r.reason === "not_found" || r.reason === "revoked" || r.reason === "expired") setFailure(r.reason);
    else if (r.reason === "error") setProblem("Something went wrong on our side. Please try again in a moment.");
    else setProblem(`${FAILURE_COPY[r.reason].title}. ${FAILURE_COPY[r.reason].body}`);
  };

  if (failure && !shipment) {
    const copy = FAILURE_COPY[failure];
    return (
      <PublicShell title={copy.title}>
        <p role="alert" className="text-muted-foreground">{copy.body}</p>
        {(failure === "error" || failure === "rate_limited") && <Button type="button" className="mt-4" onClick={() => void load()}>Try again</Button>}
      </PublicShell>
    );
  }
  if (!shipment) return <PublicShell title="Loading"><p role="status" className="text-muted-foreground">Loading your page</p></PublicShell>;

  const savedLink = lookupLink(shipment.tracking_number, shipment.carrier === "Other" ? null : shipment.carrier);
  const title = shipment.client_name ? `Add tracking · ${shipment.client_name}` : "Add tracking";
  if (shipment.delivered) {
    return (
      <PublicShell title={title}>
        <p data-testid="delivered" className="text-muted-foreground">This shipment has already arrived. Nothing more is needed. Thank you!</p>
      </PublicShell>
    );
  }
  return (
    <PublicShell title={title}>
      <p className="text-muted-foreground">Please add the tracking number for the {shipment.item} you are sending. It goes straight to the Goodo team.</p>
      {shipment.tracking_number && <p className="mt-2 text-sm" data-testid="current">Saved so far: <strong>{savedLink ? <a href={savedLink.url} target="_blank" rel="noopener noreferrer" className="underline">{shipment.tracking_number}</a> : shipment.tracking_number}</strong>{shipment.carrier ? ` (${shipment.carrier})` : ""}. You can change it below.</p>}
      <form className="mt-4 space-y-3" onSubmit={(e) => void submit(e)} aria-label="Add tracking">
        <label className="block text-sm">
          Tracking number
          <input value={number} maxLength={100} onChange={(e) => setNumber(e.target.value)} className="mt-1 block h-11 w-full rounded-md border bg-background px-3" autoComplete="off" />
        </label>
        <label className="block text-sm">
          Carrier (optional)
          <select value={carrier} onChange={(e) => setCarrier(e.target.value)} className="mt-1 block h-11 w-full rounded-md border bg-background px-3">
            <option value="">Not sure</option>
            {TRACKING_CARRIERS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <div aria-live="polite" className="min-h-5 text-sm">
          {saved && <span data-testid="saved" className="text-muted-foreground">Saved. Thank you!</span>}
          {problem && <span role="alert" className="text-destructive">{problem}</span>}
        </div>
        <Button type="submit" size="lg" className="h-12 w-full" disabled={busy}>{busy ? "Saving..." : "Save tracking number"}</Button>
      </form>
    </PublicShell>
  );
}
