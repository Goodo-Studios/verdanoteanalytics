// Casting: staff page (consolidation step 5c, port of the old dashboard's
// /production/casting and its actor approval panel). Per production client:
// every actor cast on it by stage, with owner, follow-up date, notes and the
// booked shoot date; add actors from the roster, change stage, owner,
// follow-up and notes, take an actor off the client after a confirm. Below,
// the client's casting link: the live link (served by Verdanote) with
// copy and revoke, a new link when none is live (links never expire), the client's
// thumbs up and down, Apply decisions through apply_actor_approval_votes, and
// past links. Booking onto a shoot is on the Production calendar.
//
// This is the one talent and casting flow: Goodo OS talent profiles and talent
// approvals pointed at these same actors and casting links. The page a client
// opens (/cast/<token>) is served by Verdanote and reads this database; the
// votes here refresh on their own. Board/List (US-037): Board shows actors in stage columns and a
// card dragged to another column moves the actor to that stage (each card also has the stage
// picker, for the keyboard). Not ported: the casting follow-ups list (removed from the old
// dashboard).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useSelectedClientSlug } from "@/contexts/ClientSelectionContext";
import { PickClientPrompt } from "@/components/PickClientPrompt";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, ErrorState, LoadingState, PageHeader, PageShell, SelectField, TextField, useConfirm, type DataColumn } from "@/components/page-kit";
import { useRolePrefix } from "@/hooks/useRolePath";
import { DashboardError, loadBrandsAndTeam, type BrandOption } from "./api";
import { describeActivity, lastResponse } from "@/features/public-links/linkStats";
import { activeBoard, boardState } from "./approvalBoardsModel";
import { addActors, applyActorVotes, createCastingLink, loadActorOptions, loadCasting, removeCasting, revokeCastingLink, updateCasting, type CastingData, type CastingPatch } from "./castingApi";
import { addableActors, castingBoardStages, castingUrl, groupCastings, sortCastings, splitActorVotes, stageCounts, type ActorOption, type CastingRow } from "./castingModel";
import { ACTOR_STAGES, actorStageLabel } from "./rosterModel";
import { DraftEmailsDialog } from "./DraftEmailsDialog";
import { errorText, formatDay, type AppUser } from "./model";

const DRAG_TYPE = "application/x-verdanote-casting";

/** One stage column on the casting board. A card dropped here moves that actor to this stage. */
function BoardColumn({ stage, rows, onDropCasting, children }: { stage: string; rows: CastingRow[]; onDropCasting: (id: string, stage: string) => void; children: (r: CastingRow) => ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <section aria-label={actorStageLabel(stage)} data-testid={`casting-column-${stage}`}
      className={`w-60 shrink-0 rounded-lg p-2 ${over ? "bg-primary/10 ring-2 ring-primary/40" : "bg-muted"}`}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData(DRAG_TYPE) || e.dataTransfer.getData("text/plain"); if (id) onDropCasting(id, stage); }}>
      <h2 className="mb-2 text-xs font-semibold">{actorStageLabel(stage)} ({rows.length})</h2>
      <ul className="space-y-2">{rows.map(children)}</ul>
      {rows.length === 0 && <p className="rounded border border-dashed px-2 py-4 text-center text-xs text-muted-foreground">{over ? "Drop here" : "Empty"}</p>}
    </section>
  );
}

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return e.code === "P0002" ? "An actor on this link is no longer cast on the client. Nothing was applied." : errorText(e.code, e.message || fallback);
  return e instanceof Error ? e.message : fallback;
}

export default function CastingPage() {
  const prefix = useRolePrefix();
  // The client comes from the one switcher at the top of the app (or the client hub address).
  const brand = useSelectedClientSlug();
  const [brands, setBrands] = useState<BrandOption[] | null>(null);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [actors, setActors] = useState<ActorOption[]>([]);
  const [data, setData] = useState<CastingData | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [view, setView] = useState<"list" | "board">("list");
  const [toAdd, setToAdd] = useState("");
  // US-054: actors ticked for an availability check.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const togglePicked = (actorId: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(actorId); else n.delete(actorId); return n; });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  useEffect(() => {
    loadBrandsAndTeam().then((b) => { setBrands(b.brands); setUsers(b.users); }, (e) => setError(e instanceof Error ? e.message : "Could not load clients."));
    loadActorOptions().then(setActors, () => setActors([]));
  }, []);

  const load = useCallback(async () => {
    if (!brand) {
      setData(null);
      return;
    }
    try {
      setData(await loadCasting(brand));
      setLoadError(null);
    } catch (e) {
      setLoadError(messageOf(e, "Could not load castings."));
    }
  }, [brand]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const brandName = brands?.find((b) => b.slug === brand)?.name ?? brand;
  const rows = useMemo(() => sortCastings(data?.castings ?? [], showClosed), [data, showClosed]);
  const counts = useMemo(() => stageCounts(data?.castings ?? []), [data]);
  const addable = useMemo(() => addableActors(actors, data?.castings ?? []), [actors, data]);
  const live = data ? activeBoard(data.boards) : null;
  const past = (data?.boards ?? []).filter((b) => b.id !== live?.id);
  const liveVotes = useMemo(() => (live ? (data?.votes ?? []).filter((v) => v.board_id === live.id) : []), [data, live]);
  const responses = useMemo(() => splitActorVotes(liveVotes, data?.castings ?? []), [liveVotes, data]);
  const activeUsers = users.filter((u) => u.active);

  // Votes arrive while staff watch: look again every 15 seconds while a link is live.
  const hasLive = !!live;
  useEffect(() => {
    if (!hasLive) return;
    const t = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(t);
  }, [hasLive, load]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await fn());
    } catch (e) {
      setError(messageOf(e, "The change could not be saved."));
    }
    setBusy(false);
    await load();
  };
  const removeActor = async (r: CastingRow) => {
    const who = r.actors?.name ?? "this actor";
    if (!(await confirm({ title: `Take ${who} off ${brandName}?`, description: "Their votes on casting links go too.", actionLabel: "Remove" }))) return;
    void run(async () => { await removeCasting(r.id); return `${r.actors?.name ?? "Actor"} taken off ${brandName}.`; });
  };
  const revokeLink = async (id: string) => {
    if (!(await confirm({ title: `Revoke the ${brandName} casting link?`, description: "It stops working, and a new one can be made after.", actionLabel: "Revoke" }))) return;
    void run(async () => { await revokeCastingLink(id); return "Link revoked."; });
  };
  const applyDecisions = async (up: number, down: number, payload: { assignment_id: string; vote: "up" | "down" }[]) => {
    if (!(await confirm({ title: `Apply the client's decisions for ${brandName}?`, description: `${up} move to Client Approved and ${down} to Declined.`, actionLabel: "Apply", tone: "default" }))) return;
    void run(async () => { const n = await applyActorVotes(brand, payload); return `Applied ${n} decision${n === 1 ? "" : "s"}: ${up} approved, ${down} declined.`; });
  };
  const patch = (r: CastingRow, p: CastingPatch, what: string) => void run(async () => { await updateCasting(r.id, p); return `${r.actors?.name ?? "Actor"}: ${what}.`; });
  const boardStages = useMemo(() => castingBoardStages(showClosed), [showClosed]);
  const grouped = useMemo(() => groupCastings(data?.castings ?? [], boardStages), [data, boardStages]);
  const moveTo = (id: string, stage: string) => {
    const r = data?.castings.find((c) => c.id === id);
    if (!r || r.stage === stage || busy) return;
    patch(r, { stage }, `moved to ${actorStageLabel(stage)}`);
  };
  const boardCard = (r: CastingRow) => {
    const name = r.actors?.name ?? "Unknown actor";
    return (
      <li key={r.id} draggable={!busy} data-testid={`casting-card-${r.id}`} aria-label={`${name}, ${actorStageLabel(r.stage)}`}
        className="cursor-grab rounded-md border bg-card p-2 text-xs active:cursor-grabbing"
        onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, r.id); e.dataTransfer.setData("text/plain", r.id); e.dataTransfer.effectAllowed = "move"; }}>
        <label className="float-right"><input type="checkbox" aria-label={`Select ${name} for availability check`} checked={picked.has(r.actor_id)} onChange={(e) => togglePicked(r.actor_id, e.target.checked)} /></label>
        <Link to={`${prefix}/actors/${r.actor_id}`} className="font-medium underline">{name}</Link>
        <div className="text-muted-foreground">{[r.actors?.gender, ...(r.actors?.age_range ?? [])].filter(Boolean).join(" · ")}</div>
        {r.actors?.do_not_use_again && <span className="rounded bg-muted px-1 font-medium">Do not use</span>}
        {r.scheduled_shoot_date && <div className="text-muted-foreground">Shoot {formatDay(r.scheduled_shoot_date)}</div>}
        <SelectField label={`Stage for ${name}`} hideLabel className="mt-1" inputClassName="h-8 text-xs" value={r.stage} disabled={busy} onChange={(e) => moveTo(r.id, e.target.value)} options={ACTOR_STAGES.map((st) => ({ value: st.value, label: st.label }))} />
      </li>
    );
  };

  const columns: DataColumn<CastingRow>[] = [
    {
      key: "pick",
      header: "Select",
      srOnlyHeader: true,
      className: "w-8",
      cell: (r) => <input type="checkbox" aria-label={`Select ${r.actors?.name ?? r.id} for availability check`} checked={picked.has(r.actor_id)} onChange={(e) => togglePicked(r.actor_id, e.target.checked)} />,
    },
    {
      key: "actor",
      header: "Actor",
      cell: (r) => (
        <>
          <Link to={`${prefix}/actors/${r.actor_id}`} className="font-medium underline">{r.actors?.name ?? "Unknown actor"}</Link>
          <div className="text-xs text-muted-foreground">{[r.actors?.gender, ...(r.actors?.age_range ?? [])].filter(Boolean).join(" · ")}</div>
          {r.actors?.do_not_use_again && <span className="rounded bg-muted px-1 text-xs font-medium">Do not use</span>}
        </>
      ),
    },
    {
      key: "stage",
      header: "Stage",
      cell: (r) => <SelectField label={`Stage for ${r.actors?.name ?? r.id}`} hideLabel value={r.stage} disabled={busy} onChange={(e) => { const v = e.target.value; patch(r, { stage: v }, `moved to ${actorStageLabel(v)}`); }} options={ACTOR_STAGES.map((st) => ({ value: st.value, label: st.label }))} />,
    },
    {
      key: "owner",
      header: "Owner",
      cell: (r) => <SelectField label={`Owner for ${r.actors?.name ?? r.id}`} hideLabel value={r.owner_id ?? ""} disabled={busy} onChange={(e) => { const v = e.target.value || null; patch(r, { owner_id: v }, "owner changed"); }} placeholder="No owner" options={users.filter((u) => u.active || u.id === r.owner_id).map((u) => ({ value: u.id, label: `${u.name}${u.active ? "" : " (inactive)"}` }))} />,
    },
    {
      key: "follow",
      header: "Follow up",
      cell: (r) => <TextField label={`Follow up for ${r.actors?.name ?? r.id}`} hideLabel type="date" value={r.next_follow_up_at ?? ""} disabled={busy} onChange={(e) => { const v = e.target.value || null; patch(r, { next_follow_up_at: v }, v ? `follow up ${formatDay(v)}` : "follow-up cleared"); }} />,
    },
    { key: "shoot", header: "Shoot", cell: (r) => `${r.scheduled_shoot_date ? formatDay(r.scheduled_shoot_date) : ""}${r.shoot_id ? "" : r.scheduled_shoot_date ? " (not on a shoot)" : ""}` },
    {
      key: "notes",
      header: "Notes",
      cell: (r) => (
        <>
          {r.notes ?? ""}
          <Button type="button" variant="link" size="sm" className="ml-1 h-auto p-0" disabled={busy} onClick={() => { const v = window.prompt(`Notes for ${r.actors?.name ?? "this actor"}`, r.notes ?? ""); if (v !== null) patch(r, { notes: v.trim() || null }, "notes saved"); }}>edit</Button>
        </>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      srOnlyHeader: true,
      cell: (r) => <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void removeActor(r)}>Remove</Button>,
    },
  ];

  return (
    <PageShell wide data-testid="casting-page">
      <PageHeader title="Casting" description="Actors cast per production client, and the casting link the client uses to approve them." />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {brand && <Link to={`${prefix}/clients/${encodeURIComponent(brand)}`} className="underline">Client page</Link>}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="old-dashboard-note">
        Clients open this link on Verdanote with no login. Revoke stops it at once, and answers show here as they come in.
      </p>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <DraftEmailsDialog
        open={availabilityOpen}
        onClose={() => setAvailabilityOpen(false)}
        kind="availability"
        title="Availability check"
        actorIds={[...picked]}
        clientSlug={brand}
        initialShared={{ client: brandName ?? "" }}
        returnPath={`${window.location.pathname}${window.location.search}`}
        onCreated={(n) => { setNotice(`${n} availability draft${n === 1 ? "" : "s"} created in Gmail.`); setPicked(new Set()); }}
      />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {!brand ? <PickClientPrompt what="its castings" /> : loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState label="Loading castings" />
      ) : (
        <>
          <p className="text-xs text-muted-foreground" data-testid="stage-counts">
            {ACTOR_STAGES.filter((s) => counts.get(s.value)).map((s) => `${s.label} ${counts.get(s.value)}`).join(" · ") || "No actors cast yet."}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <SelectField label="Actor to add" hideLabel value={toAdd} onChange={(e) => setToAdd(e.target.value)} placeholder="Add an actor from the roster..." options={addable.map((a) => ({ value: a.id, label: a.name }))} />
            <Button type="button" size="sm" variant="outline" disabled={busy || !toAdd} onClick={() => { const id = toAdd; setToAdd(""); void run(async () => { await addActors(brand, [id]); return `${actors.find((a) => a.id === id)?.name ?? "Actor"} added to ${brandName} as Sourced.`; }); }}>Add</Button>
            <Button type="button" size="sm" variant="outline" disabled={busy || picked.size === 0} onClick={() => setAvailabilityOpen(true)}>Availability check{picked.size ? ` (${picked.size})` : ""}</Button>
            <label><input type="checkbox" checked={showClosed}onChange={(e) => setShowClosed(e.target.checked)} /> Show declined and passed</label>
            <div role="group" aria-label="View" className="ml-auto flex gap-1">
              {(["board", "list"] as const).map((v) => (
                <Button key={v} type="button" size="sm" variant={view === v ? "secondary" : "outline"} aria-pressed={view === v} onClick={() => setView(v)}>{v === "board" ? "Board" : "List"}</Button>
              ))}
            </div>
          </div>

          {view === "board" ? (
            <>
              <div className="flex gap-3 overflow-x-auto pb-2" aria-label="Casting board">
                {boardStages.map((stage) => (
                  <BoardColumn key={stage} stage={stage} rows={grouped.get(stage) ?? []} onDropCasting={moveTo}>{boardCard}</BoardColumn>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Drag a card to another column to change the actor&apos;s stage, or pick the stage on the card.</p>
            </>
          ) : rows.length === 0 ? (
            <EmptyState title="No castings to show." />
          ) : (
            <DataTable label="Castings" columns={columns} rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `casting-${r.id}`} minWidthClass="min-w-[56rem]" />
          )}
          {activeUsers.length === 0 && <p className="text-xs text-muted-foreground">No one is on the dashboard team list, so owners cannot be set yet.</p>}

          <section aria-label="Casting link" className="rounded-lg border p-3 text-sm">
            <h2 className="font-semibold">Casting link</h2>
            {live ? (
              <div className="mt-1 flex flex-wrap items-center gap-2" data-testid="live-link">
                <a href={castingUrl(live.token)} target="_blank" rel="noopener noreferrer" className="break-all underline">{castingUrl(live.token)}</a>
                <span className="text-xs text-muted-foreground">open until revoked</span>
                <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(castingUrl(live.token)).then(() => setNotice("Link copied."), () => setNotice(`Copy the link: ${castingUrl(live.token)}`))}>Copy link</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void revokeLink(live.id)}>Revoke</Button>
                <p className="w-full text-xs text-muted-foreground" data-testid="link-activity">{describeActivity(data?.stats?.[live.id], lastResponse(liveVotes), formatDay)}</p>
              </div>
            ) : (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">No live casting link for {brandName}.</span>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
                  void run(async () => { await createCastingLink(brand); return `New casting link created for ${brandName}.`; });
                }}>Create link</Button>
              </div>
            )}
            {live && (
              <div className="mt-2 space-y-2">
                {liveVotes.length === 0 ? <p className="text-muted-foreground">No responses yet.</p> : (
                  <>
                    <div className="flex flex-wrap gap-3">
                      {(["approved", "passed"] as const).map((k) => (
                        <section key={k} aria-label={k === "approved" ? "Approved" : "Passed on"} className="flex-1 rounded border p-2">
                          <h3 className="text-xs font-semibold">{k === "approved" ? "Approved" : "Passed on"} ({responses[k].length})</h3>
                          <ul className="text-xs">
                            {responses[k].map((v) => (
                              <li key={v.id} data-testid={`vote-${v.id}`}>
                                {v.row ? <Link to={`${prefix}/actors/${v.row.actor_id}`} className="underline">{v.row.actors?.name ?? "Actor"}</Link> : "Actor no longer cast"}
                                <span className="text-muted-foreground"> · {formatDay(v.voted_at)}{v.voted_by ? ` · ${v.voted_by} (name typed by the reviewer)` : ""}</span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      ))}
                    </div>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void applyDecisions(responses.approved.length, responses.passed.length, liveVotes.map((v) => ({ assignment_id: v.assignment_id, vote: v.vote })))}>Apply decisions</Button>
                  </>
                )}
              </div>
            )}
            <h3 className="mt-2 text-xs font-semibold">Past links ({past.length})</h3>
            <ul className="text-xs">
              {past.map((b) => (
                <li key={b.id} data-testid={`past-${b.id}`}>
                  Made {formatDay(b.created_at)}, {boardState(b) === "revoked" ? "revoked" : (
                    <>
                      still open{" "}
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void revokeLink(b.id)}>Revoke</Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {dialog}
    </PageShell>
  );
}
