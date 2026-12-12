// Crew applications: staff page under Production. What freelance crew sent on the public form
// (/crewapply), newest first, with search and a position filter. The page shows the link to send
// out. "Add to crew" copies an application onto the Crew page; an applicant whose email is
// already on the crew list is flagged instead.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, ErrorState, FilterBar, LoadingState, PageHeader, PageShell, SelectField, type DataColumn } from "@/components/page-kit";
import { DashboardError } from "./api";
import { createCrewMember } from "./crewApi";
import { loadCrewApplications, resumeDownloadLink, type CrewApplicationsData } from "./crewApplicationsApi";
import {
  DEFAULT_CREW_APPLICATION_FILTERS,
  applicationToCrewArgs,
  crewApplyLink,
  crewEmails,
  filterCrewApplications,
  formatApplied,
  isOnCrewList,
  positionOptions,
  safeHttpLink,
  type CrewApplication,
  type CrewApplicationFilters,
} from "./crewApplicationsModel";
import { mailHref, telHref } from "./crewModel";
import { errorText } from "./model";

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return errorText(e.code, e.message || fallback);
  return e instanceof Error ? e.message : fallback;
}

export default function CrewApplicationsPage() {
  const [data, setData] = useState<CrewApplicationsData | null>(null);
  const [filters, setFilters] = useState<CrewApplicationFilters>(DEFAULT_CREW_APPLICATION_FILTERS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const link = crewApplyLink();

  const load = useCallback(async () => {
    try {
      setData(await loadCrewApplications());
      setLoadError(null);
    } catch (e) {
      setLoadError(messageOf(e, "Could not load crew applications."));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const shown = useMemo(() => filterCrewApplications(rows, filters), [rows, filters]);
  const positions = useMemo(() => positionOptions(rows), [rows]);
  const onCrew = useMemo(() => crewEmails(data?.crew ?? []), [data]);
  const set = (patch: Partial<CrewApplicationFilters>) => setFilters((f) => ({ ...f, ...patch }));

  const openResume = async (a: CrewApplication) => {
    if (!a.resume_path) return;
    setError(null);
    try {
      window.location.assign(await resumeDownloadLink(a.resume_path, a.resume_name));
    } catch (e) {
      setError(messageOf(e, "The resume could not be opened."));
    }
  };

  const copyLink = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Link copied.");
    } catch (e) {
      console.error("Copying the crew application link failed", e);
      setError("Could not copy. Select the link and copy it by hand.");
    }
  };

  const addToCrew = async (a: CrewApplication) => {
    setBusy(a.id);
    setError(null);
    setNotice(null);
    try {
      await createCrewMember(applicationToCrewArgs(a));
      setNotice(`Added ${a.name} to the crew list.`);
    } catch (e) {
      setError(messageOf(e, `Could not add ${a.name}.`));
    }
    setBusy(null);
    await load();
  };

  const columns: DataColumn<CrewApplication>[] = [
    {
      key: "name",
      header: "Name",
      cell: (a) => (
        <>
          <div className="font-medium">{a.name}</div>
          <div className="text-xs text-muted-foreground">{a.city}</div>
          {a.notes && <div className="text-xs text-muted-foreground">{a.notes}</div>}
        </>
      ),
    },
    { key: "positions", header: "Positions", cell: (a) => a.positions.join(", ") },
    { key: "rates", header: "Rates", cell: (a) => a.rates },
    {
      key: "experience",
      header: "Gear & experience",
      cell: (a) => {
        const link = safeHttpLink(a.experience_link);
        if (!a.gear && !a.experience && !link && !a.resume_path) return <span className="text-xs text-muted-foreground">None given</span>;
        return (
          <div className="max-w-xs space-y-1 text-xs">
            {a.gear && <div className="whitespace-pre-line"><span className="font-medium">Gear: </span>{a.gear}</div>}
            {a.experience && <div className="whitespace-pre-line"><span className="font-medium">Experience: </span>{a.experience}</div>}
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="block break-all text-primary underline">
                {link}
              </a>
            )}
            {a.resume_path && (
              <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy !== null} onClick={() => void openResume(a)}>
                Download resume{a.resume_name ? ` (${a.resume_name})` : ""}
              </Button>
            )}
          </div>
        );
      },
    },
    {
      key: "contact",
      header: "Contact",
      cell: (a) => {
        const tel = telHref(a.phone);
        const mail = mailHref(a.email);
        return (
          <>
            <div>{mail ? <a href={mail} className="underline">{a.email}</a> : a.email}</div>
            <div>{tel ? <a href={tel} className="underline">{a.phone}</a> : a.phone}</div>
          </>
        );
      },
    },
    { key: "applied", header: "Applied", cell: (a) => formatApplied(a.submitted_at) },
    {
      key: "actions",
      header: "Actions",
      srOnlyHeader: true,
      cell: (a) =>
        isOnCrewList(a, onCrew) ? (
          <span className="rounded bg-muted px-1 text-xs">On crew list</span>
        ) : (
          <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={busy !== null} onClick={() => void addToCrew(a)}>
            {busy === a.id ? "Adding..." : "Add to crew"}
          </Button>
        ),
    },
  ];

  return (
    <PageShell wide data-testid="crew-applications-page">
      <PageHeader title="Crew applications" description="Freelance crew who applied on the public form. Send them this link to apply." />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Application link:</span>
        <a href={link} target="_blank" rel="noreferrer" className="break-all underline" data-testid="crew-apply-link">{link}</a>
        <Button type="button" size="sm" variant="outline" onClick={() => void copyLink()}>Copy link</Button>
      </div>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <FilterBar search={{ value: filters.search, onChange: (v) => set({ search: v }), label: "Search crew applications", placeholder: "Search name, city, rates, email, phone" }}>
        <SelectField label="Position filter" hideLabel value={filters.position} onChange={(e) => set({ position: e.target.value })} placeholder="Any position" options={positions.map((p) => ({ value: p, label: p }))} />
      </FilterBar>

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState label="Loading crew applications" />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" data-testid="crew-applications-count">
            {shown.length} shown · {rows.length} in total
          </p>
          {shown.length === 0 ? (
            <EmptyState title={rows.length === 0 ? "No crew applications yet." : "No applications match these filters."} />
          ) : (
            <DataTable label="Crew applications" columns={columns} rows={shown} rowKey={(a) => a.id} rowTestId={(a) => `crew-application-${a.id}`} />
          )}
        </>
      )}
    </PageShell>
  );
}
