// The page crew and talent open from a call sheet link. View only.
//
// Traditional layout (Chloe, #03-production-planning, 2026-12-09: "lean to
// more traditional style so that when we make it to the big show, it's more
// familiar"): a header box with the date and the day's times, a location box,
// the schedule as a table, then Talent and Crew tables where each person has
// their own call time, phone and email. The location box shows what staff
// typed on the call sheet (migration 20261218060001), only the filled-in rows.
// Every sheet ends with the contractor invoice form (US-043), which replaced the Google Form.
import type { ReactNode } from "react";
import { useParams } from "react-router-dom";
import { PublicLinkFailure } from "./PublicLinkFailure";
import { PublicShell } from "./PublicShell";
import { usePublicLink } from "./usePublicLink";
import { invoiceFormLink } from "@/features/dashboard/invoicesModel";

interface Block { id: string; label: string; start_time: string; end_time: string; location: string | null; notes: string | null; talent: { name: string }[]; crew: { id: string; name: string }[] }

interface Sheet {
  call_time: string | null;
  wrap_time_estimate: string | null;
  general_notes: string | null;
  shoot_date: string | null;
  shoot_location: string | null;
  client_name: string;
  talent: { name: string; phone: string | null; email: string | null }[];
  location: { name: string | null; address: string | null; entry_instructions: string | null; parking_instructions: string | null; wifi: string | null; contact: string | null; nearest_hospital: string | null } | null;
  schedule: Block[];
  crew: { id: string; name: string; role: string | null; phone: string | null; email: string | null }[];
}

/** The location rows in the order the sheet prints them. The staff form uses the same labels. */
const LOCATION_ROWS = [
  ["name", "Location"],
  ["address", "Address"],
  ["entry_instructions", "Entry / access"],
  ["parking_instructions", "Parking"],
  ["wifi", "Wi-Fi"],
  ["contact", "On-site contact"],
  ["nearest_hospital", "Nearest hospital"],
] as const;

/** "8:00 AM" from "08:00" or "08:00:00". */
function clock(t: string | null | undefined): string {
  const m = t ? /^(\d{2}):(\d{2})/.exec(t) : null;
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? "PM" : "AM"}`;
}

/** A person's call: the start of the earliest block that names them, else the day's call time. */
function personCall(blocks: Block[], inBlock: (b: Block) => boolean, dayCall: string | null): string | null {
  const starts = blocks.filter(inBlock).map((b) => b.start_time).sort();
  return starts[0] ?? dayCall;
}

const day = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "");

function Box({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="mt-4 rounded-xl border bg-card p-4" aria-label={label}>
      <h2 className="mb-2 border-b-2 border-foreground/70 pb-1 text-sm font-semibold uppercase tracking-wide">{label}</h2>
      {children}
    </section>
  );
}

function Contact({ phone, email }: { phone: string | null; email: string | null }) {
  return (
    <>
      <td className="py-2 pr-3 align-top">{phone ? <a className="whitespace-nowrap underline" href={`tel:${phone}`}>{phone}</a> : "-"}</td>
      <td className="py-2 align-top">{email ? <a className="break-all underline" href={`mailto:${email}`}>{email}</a> : "-"}</td>
    </>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[540px] text-left text-sm">
        <thead>
          <tr className="border-b text-xs uppercase tracking-wide text-muted-foreground">
            {head.map((h) => <th key={h} scope="col" className="pb-2 pr-3 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  );
}

export default function PublicCallSheetPage() {
  const { token = "" } = useParams<{ token: string }>();
  const { data, failure, reload } = usePublicLink<Sheet>("call-sheet", token);
  if (failure && !data) return <PublicLinkFailure failure={failure} onRetry={() => void reload()} />;
  if (!data) return <PublicShell title="Loading"><p role="status" className="text-muted-foreground">Loading your page</p></PublicShell>;
  const loc = data.location;
  const rows = LOCATION_ROWS.filter(([key]) => loc?.[key]?.trim());
  const hasPlace = rows.some(([key]) => key === "name" || key === "address");
  const blocks = data.schedule;
  const crewOnBlocks = new Set(blocks.flatMap((b) => b.crew.map((c) => c.id)));
  const generalCrew = blocks.length ? data.crew.filter((c) => !crewOnBlocks.has(c.id)) : [];

  return (
    <PublicShell title={data.client_name ? `Call sheet for ${data.client_name}` : "Call sheet"}>
      <section className="overflow-hidden rounded-xl border-2 border-foreground/70 bg-card sm:grid sm:grid-cols-[1fr_auto]" aria-label="The day">
        <div className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{data.client_name} · Call sheet · Goodo Studios</p>
          <p className="text-xl font-semibold">{day(data.shoot_date) || "Shoot date TBD"}</p>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 border-t-2 border-foreground/70 bg-muted/30 p-4 sm:grid-cols-1 sm:border-l-2 sm:border-t-0">
          <div><dt className="text-xs uppercase tracking-wide text-muted-foreground">General call</dt><dd className="text-lg font-semibold tabular-nums">{clock(data.call_time) || "TBD"}</dd></div>
          <div><dt className="text-xs uppercase tracking-wide text-muted-foreground">Expected wrap</dt><dd className="text-lg font-semibold">{data.wrap_time_estimate || "TBD"}</dd></div>
        </dl>
      </section>

      <Box label="Location">
        {!hasPlace && <p className="mb-2">{data.shoot_location || "TBD"}</p>}
        {rows.length > 0 && (
          <dl className="divide-y">
            {rows.map(([key, label]) => (
              <div key={key} className="grid gap-1 py-2 first:pt-0 sm:grid-cols-[10rem_1fr] sm:gap-3">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
                <dd className="whitespace-pre-wrap break-words text-sm">{loc?.[key]}</dd>
              </div>
            ))}
          </dl>
        )}
      </Box>

      {blocks.length > 0 && (
        <Box label="Schedule">
          <Table head={["Time", "Block", "Who"]}>
            {blocks.map((b) => (
              <tr key={b.id}>
                <td className="whitespace-nowrap py-2 pr-3 align-top font-medium tabular-nums">{clock(b.start_time)} to {clock(b.end_time)}</td>
                <td className="py-2 pr-3 align-top">
                  <p className="font-medium">{b.label}</p>
                  {b.location && <p className="text-muted-foreground">{b.location}</p>}
                  {b.notes && <p className="whitespace-pre-wrap text-muted-foreground">{b.notes}</p>}
                </td>
                <td className="py-2 align-top text-muted-foreground">
                  {b.talent.length > 0 && <p>Talent: {b.talent.map((t) => t.name).join(", ")}</p>}
                  {b.crew.length > 0 && <p>Crew: {b.crew.map((c) => c.name).join(", ")}</p>}
                </td>
              </tr>
            ))}
            {generalCrew.length > 0 && (
              <tr>
                <td className="py-2 pr-3 align-top font-medium tabular-nums">{clock(data.call_time) || "TBD"}</td>
                <td className="py-2 pr-3 align-top font-medium">General call</td>
                <td className="py-2 align-top text-muted-foreground">Crew: {generalCrew.map((c) => c.name).join(", ")}</td>
              </tr>
            )}
          </Table>
        </Box>
      )}

      {data.talent.length > 0 && (
        <Box label="Talent">
          <Table head={["Name", "Call", "Phone", "Email"]}>
            {data.talent.map((t, i) => (
              <tr key={i}>
                <td className="py-2 pr-3 align-top font-medium">{t.name}</td>
                <td className="py-2 pr-3 align-top tabular-nums">{clock(personCall(blocks, (b) => b.talent.some((x) => x.name === t.name), data.call_time)) || "-"}</td>
                <Contact phone={t.phone} email={t.email} />
              </tr>
            ))}
          </Table>
        </Box>
      )}

      {data.crew.length > 0 && (
        <Box label="Crew">
          <Table head={["Role", "Name", "Call", "Phone", "Email"]}>
            {data.crew.map((c) => (
              <tr key={c.id}>
                <td className="py-2 pr-3 align-top text-muted-foreground">{c.role || "-"}</td>
                <td className="py-2 pr-3 align-top font-medium">{c.name}</td>
                <td className="py-2 pr-3 align-top tabular-nums">{clock(personCall(blocks, (b) => b.crew.some((x) => x.id === c.id), data.call_time)) || "-"}</td>
                <Contact phone={c.phone} email={c.email} />
              </tr>
            ))}
          </Table>
        </Box>
      )}

      {data.general_notes && (
        <Box label="Notes">
          <p className="whitespace-pre-wrap text-sm">{data.general_notes}</p>
        </Box>
      )}

      <Box label="Invoices">
        <p className="text-sm">
          Talent and crew: send your invoice for this shoot on our invoice form.{" "}
          <a className="break-all font-medium underline" href={invoiceFormLink()} target="_blank" rel="noopener noreferrer" data-testid="call-sheet-invoice-link">
            Submit your invoice
          </a>
        </p>
      </Box>
    </PublicShell>
  );
}
