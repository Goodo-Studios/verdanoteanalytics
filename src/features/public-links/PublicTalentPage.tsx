// The page one talent person opens from their own link (US-055, no login). It shows only that
// person's call time, location, parking, wardrobe, notes, scripts, brief links and time blocks:
// nothing about crew, other talent, rates or anyone's contact details (the database function and
// the public-link function both name every field). The link never expires and the page reads
// again every 20 seconds, so a change made after the link was sent shows without re-sending.
import { useParams } from "react-router-dom";
import { PublicLinkFailure } from "./PublicLinkFailure";
import { PublicShell } from "./PublicShell";
import { usePublicLink } from "./usePublicLink";
import { publicLinkUrl } from "./publicLinkApi";
import { clock, mapsUrl, updatedLabel } from "./callSheetLive";

const POLL_MS = 20_000;

interface TalentPage {
  first_name: string;
  person_number: number | null;
  client_name: string;
  shoot_date: string | null;
  call_time: string | null;
  wrap_time_estimate: string | null;
  wardrobe: string | null;
  talent_notes: string | null;
  updated_at: string | null;
  location: { name: string | null; address: string | null; entry_instructions: string | null; parking_instructions: string | null; nearest_hospital: string | null } | null;
  assets: { name: string; script: string | null; brief_token: string | null }[];
  schedule: { label: string | null; start_time: string | null; end_time: string | null; location: string | null; notes: string | null }[];
}

const dayLabel = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-base">{children}</dd>
    </div>
  );
}

export default function PublicTalentPage() {
  const { token = "" } = useParams();
  const { data, failure, reload } = usePublicLink<TalentPage>("talent", token, { pollMs: POLL_MS });
  if (failure && !data) return <PublicLinkFailure failure={failure} onRetry={() => void reload()} />;
  if (!data) return <PublicShell title="Loading"><p role="status" className="text-muted-foreground">Loading your page</p></PublicShell>;
  const loc = data.location;
  const updated = updatedLabel(data.updated_at);
  return (
    <PublicShell title={`Hi ${data.first_name || "there"}`}>
      <p className="mb-4 text-sm text-muted-foreground" data-testid="talent-intro">
        Your details for the {data.client_name ? `${data.client_name} ` : ""}shoot. {updated ? `Updated ${updated}.` : ""} This page stays current if anything changes.
      </p>
      <dl className="space-y-3 rounded-lg border p-4" data-testid="talent-basics">
        {data.shoot_date && <Row label="Date">{dayLabel(data.shoot_date)}</Row>}
        <Row label="Your call time"><span className="text-lg font-semibold tabular-nums">{clock(data.call_time) || "To be confirmed"}</span></Row>
        {data.wrap_time_estimate && <Row label="Estimated wrap">{data.wrap_time_estimate}</Row>}
        {data.person_number && <Row label="You are">Person {data.person_number}</Row>}
        {data.wardrobe && <Row label="Wardrobe">{data.wardrobe}</Row>}
        {data.talent_notes && <Row label="Notes for you"><span className="whitespace-pre-wrap">{data.talent_notes}</span></Row>}
      </dl>

      {loc && (
        <section aria-label="Location" className="mt-4 rounded-lg border p-4" data-testid="talent-location">
          <h2 className="mb-2 text-lg font-semibold">Location</h2>
          <dl className="space-y-3">
            {loc.name && <Row label="Place">{loc.name}</Row>}
            {loc.address && <Row label="Address">{loc.address} <a className="ml-1 whitespace-nowrap underline" href={mapsUrl(loc.address)} target="_blank" rel="noopener noreferrer">Open in Maps</a></Row>}
            {loc.parking_instructions && <Row label="Parking"><span className="whitespace-pre-wrap">{loc.parking_instructions}</span></Row>}
            {loc.entry_instructions && <Row label="Getting in"><span className="whitespace-pre-wrap">{loc.entry_instructions}</span></Row>}
            {loc.nearest_hospital && <Row label="Nearest hospital">{loc.nearest_hospital}</Row>}
          </dl>
        </section>
      )}

      {data.schedule.length > 0 && (
        <section aria-label="Your schedule" className="mt-4 rounded-lg border p-4" data-testid="talent-schedule">
          <h2 className="mb-2 text-lg font-semibold">Your schedule</h2>
          <ul className="space-y-2">
            {data.schedule.map((b, i) => (
              <li key={i} className="text-sm">
                <span className="font-medium tabular-nums">{clock(b.start_time)} to {clock(b.end_time)}</span> {b.label}
                {b.location ? ` · ${b.location}` : ""}
                {b.notes ? <span className="block text-muted-foreground">{b.notes}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.assets.length > 0 && (
        <section aria-label="Your scripts and briefs" className="mt-4 rounded-lg border p-4" data-testid="talent-assets">
          <h2 className="mb-2 text-lg font-semibold">Your videos</h2>
          <ul className="space-y-4">
            {data.assets.map((a, i) => (
              <li key={i}>
                <p className="font-medium">{a.name}</p>
                {a.brief_token && <a className="text-sm underline" href={publicLinkUrl("brief", a.brief_token)} target="_blank" rel="noopener noreferrer">Open the brief</a>}
                {a.script && <p className="mt-1 whitespace-pre-wrap text-base leading-relaxed">{a.script}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </PublicShell>
  );
}
