/**
 * Roster bulk actions (US-034, port of the old dashboard's AddToBrandDialog,
 * creatorsBulkActions, AgeBandFilterMenu and SortableColumnHeader).
 *
 * - Both rosters have row checkboxes and "Select all on page".
 * - "Add to brand" adds the selection to one client (casting for actors, the
 *   Creator pipeline for creators) and says how many were already there.
 * - "Mark do not use" asks first, then flags the selection and names anyone
 *   the database did not change.
 * - Age-band and profile-gap (no headshot, no video, no email) filters narrow
 *   the list and live in the address.
 * - Column headers sort the whole filtered list, ascending then descending.
 * The database side of addToBrand and bulkMarkDoNotUse is in rosterBulkApi.test.ts.
 */
import type { ReactElement } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RosterActor, RosterCreator } from "@/features/dashboard/rosterModel";

const loadCreatorRoster = vi.fn();
const loadActorRoster = vi.fn();
const loadBrandsAndTeam = vi.fn();
const addToBrand = vi.fn();
const bulkMarkDoNotUse = vi.fn();

vi.mock("@/hooks/useRolePath", () => ({ useRolePrefix: () => "/builder" }));
vi.mock("@/features/dashboard/rosterApi", () => ({
  loadCreatorRoster: () => loadCreatorRoster(),
  loadActorRoster: () => loadActorRoster(),
  createCreator: vi.fn(),
  createActor: vi.fn(),
  loadCreatorDetail: vi.fn(() => new Promise(() => {})),
  loadActorDetail: vi.fn(() => new Promise(() => {})),
  addToBrand: (...a: unknown[]) => addToBrand(...a),
  bulkMarkDoNotUse: (...a: unknown[]) => bulkMarkDoNotUse(...a),
}));
vi.mock("@/features/dashboard/api", () => ({
  DashboardError: class extends Error { code?: string },
  loadBrandsAndTeam: () => loadBrandsAndTeam(),
}));

import CreatorsPage from "@/features/dashboard/CreatorsPage";
import ActorsPage from "@/features/dashboard/ActorsPage";
import {
  ACTOR_SORT_DIRS,
  CREATOR_SORT_DIRS,
  DEFAULT_ACTOR_FILTERS,
  DEFAULT_CREATOR_FILTERS,
  actorFiltersFromParams,
  actorFiltersToParams,
  addToBrandSummary,
  ageBandOptions,
  cleanAgeBand,
  creatorFiltersFromParams,
  creatorFiltersToParams,
  doNotUseSummary,
  filterActors,
  filterCreators,
  matchesAgeBands,
  nextSort,
  sortCreators,
  splitForBrand,
  toggleAgeBand,
} from "@/features/dashboard/rosterModel";

const creator = (id: string, name: string, extra: Partial<RosterCreator> = {}): RosterCreator => ({
  id, name, email: `${id}@example.test`, gender: "Female", scale: 3, categories: [], age_range: ["25-34"], location: "Austin",
  trialed: false, do_not_use_again: false, categories_needs_review: false, source: "manual", headshot_path: `${id}/head.jpg`,
  created_at: "2026-01-01T00:00:00Z", ...extra,
});
const CREATORS = [
  creator("c1", "Avery Stone", { age_range: ["18-24", "25-34"], gender: "Female" }),
  creator("c2", "Blake Rowe", { gender: "Male", age_range: ["35-44"], email: null }),
  creator("c3", "Casey Lin", { gender: null, age_range: [], headshot_path: null }),
  creator("c4", "Drew Park", { gender: "Nonbinary", age_range: ["45-54"] }),
];
const actor = (id: string, name: string, extra: Partial<RosterActor> = {}): RosterActor => ({
  id, name, email: `${id}@example.test`, phone: null, gender: "Female", age_range: ["25-34"], skills: [], dog_owner: null,
  kids_in_videos: null, do_not_use_again: false, headshot_path: `${id}/head.jpg`, source: "manual", created_at: "2026-01-01T00:00:00Z", ...extra,
});
const ACTORS = [
  actor("a1", "Indigo Reyes", { age_range: ["45-55", "55-65"] }),
  actor("a2", "Jules Carter", { gender: "Male", headshot_path: null }),
  actor("a3", "Kai Morgan", { email: null, age_range: ["18-24"] }),
];
const BRANDS = [
  { slug: "osmo", name: "Osmo", active: true, does_creators: true, does_production: true },
  { slug: "old", name: "Old Brand", active: false, does_creators: true },
];

let lastSearch = "";
function Spy() {
  lastSearch = useLocation().search;
  return null;
}
const renderAt = (path: string, url: string, el: ReactElement) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path={path} element={<>{el}<Spy /></>} /></Routes>
    </MemoryRouter>,
  );

const names = (testIdPrefix: string) =>
  screen.getAllByTestId(new RegExp(`^${testIdPrefix}-row-`)).map((r) => r.getAttribute("data-testid")!.replace(`${testIdPrefix}-row-`, ""));

beforeEach(() => {
  for (const f of [loadCreatorRoster, loadActorRoster, loadBrandsAndTeam, addToBrand, bulkMarkDoNotUse]) f.mockReset();
  loadCreatorRoster.mockResolvedValue({ creators: CREATORS, assignments: [], withVideo: new Set(["c1"]) });
  loadActorRoster.mockResolvedValue({ actors: ACTORS, castings: [], withVideo: new Set(["a2"]) });
  loadBrandsAndTeam.mockResolvedValue({ brands: BRANDS, users: [] });
  addToBrand.mockResolvedValue({ added: 2, skipped: 1 });
  bulkMarkDoNotUse.mockImplementation(async (_kind: string, ids: string[]) => ids);
  lastSearch = "";
});

describe("Creators roster bulk actions", () => {
  it("adds 3 selected creators to Osmo's pipeline and says how many were skipped", async () => {
    renderAt("/creators", "/creators", <CreatorsPage />);
    await screen.findByTestId("creators-count");
    for (const n of ["Avery Stone", "Blake Rowe", "Casey Lin"]) fireEvent.click(screen.getByLabelText(`Select ${n}`));
    expect(screen.getByTestId("creators-selected-count")).toHaveTextContent("3 selected");
    const bar = screen.getByTestId("creators-bulk-bar");
    const picker = within(bar).getByLabelText("Client to add to") as HTMLSelectElement;
    // Only active clients are offered.
    expect([...picker.options].map((o) => o.textContent)).toEqual(["Choose a client", "Osmo"]);
    expect(within(bar).getByRole("button", { name: "Add to brand" })).toBeDisabled();
    fireEvent.change(picker, { target: { value: "osmo" } });
    fireEvent.click(within(bar).getByRole("button", { name: "Add to brand" }));
    await waitFor(() => expect(addToBrand).toHaveBeenCalledWith("creator", "osmo", ["c1", "c2", "c3"]));
    expect(await screen.findByRole("status")).toHaveTextContent("Added 2 creators to Osmo. Skipped 1 already there.");
    expect(screen.getByTestId("creators-selected-count")).toHaveTextContent("0 selected");
    expect(loadCreatorRoster).toHaveBeenCalledTimes(2);
  });

  it("selects and clears every row on the page", async () => {
    renderAt("/creators", "/creators", <CreatorsPage />);
    await screen.findByTestId("creators-count");
    fireEvent.click(screen.getByLabelText("Select all on page"));
    expect(screen.getByTestId("creators-selected-count")).toHaveTextContent("4 selected");
    for (const c of CREATORS) expect(screen.getByLabelText(`Select ${c.name}`)).toBeChecked();
    fireEvent.click(screen.getByLabelText("Select all on page"));
    expect(screen.getByTestId("creators-selected-count")).toHaveTextContent("0 selected");
  });

  it("marks the selection do not use only after the confirm, and names rows that did not change", async () => {
    bulkMarkDoNotUse.mockResolvedValue(["c1"]);
    renderAt("/creators", "/creators", <CreatorsPage />);
    await screen.findByTestId("creators-count");
    fireEvent.click(screen.getByLabelText("Select Avery Stone"));
    fireEvent.click(screen.getByLabelText("Select Blake Rowe"));
    const bar = screen.getByTestId("creators-bulk-bar");

    fireEvent.click(within(bar).getByRole("button", { name: "Mark do not use" }));
    let dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Mark 2 creators do not use?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(bulkMarkDoNotUse).not.toHaveBeenCalled();

    fireEvent.click(within(bar).getByRole("button", { name: "Mark do not use" }));
    dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark do not use" }));
    await waitFor(() => expect(bulkMarkDoNotUse).toHaveBeenCalledWith("creator", ["c1", "c2"]));
    expect(await screen.findByRole("status")).toHaveTextContent("Marked 1 of 2 creators do not use. Not changed: Blake Rowe.");
  });

  it("filters by age band and profile gaps, from the controls and the address", async () => {
    renderAt("/creators", "/creators?age=35-44,45-54", <CreatorsPage />);
    await screen.findByTestId("creators-count");
    expect(names("creator")).toEqual(["c2", "c4"]);
    const menu = screen.getByTestId("age-band-menu");
    expect(menu).toHaveTextContent("Ages: 35-44, 45-54");
    fireEvent.click(within(menu).getByLabelText("45-54"));
    await waitFor(() => expect(names("creator")).toEqual(["c2"]));
    expect(new URLSearchParams(lastSearch).get("age")).toBe("35-44");
    fireEvent.click(within(menu).getByRole("button", { name: "Any age" }));
    await waitFor(() => expect(names("creator")).toHaveLength(4));

    fireEvent.click(screen.getByLabelText("No headshot"));
    await waitFor(() => expect(names("creator")).toEqual(["c3"]));
    fireEvent.click(screen.getByLabelText("No headshot"));
    fireEvent.click(screen.getByLabelText("No email"));
    await waitFor(() => expect(names("creator")).toEqual(["c2"]));
    fireEvent.click(screen.getByLabelText("No email"));
    fireEvent.click(screen.getByLabelText("No video"));
    await waitFor(() => expect(names("creator")).toEqual(["c2", "c3", "c4"]));
    expect(new URLSearchParams(lastSearch).get("gap")).toBe("video");
  });

  it("sorts the whole list from the column headers, ascending then descending", async () => {
    renderAt("/creators", "/creators", <CreatorsPage />);
    await screen.findByTestId("creators-count");
    expect(names("creator")).toEqual(["c1", "c2", "c3", "c4"]);
    const header = screen.getByRole("columnheader", { name: /Gender/ });
    fireEvent.click(header);
    await waitFor(() => expect(names("creator")).toEqual(["c1", "c2", "c4", "c3"]));
    expect(screen.getByRole("columnheader", { name: /Gender/ })).toHaveAttribute("aria-sort", "ascending");
    fireEvent.click(screen.getByRole("columnheader", { name: /Gender/ }));
    // Descending; the creator with no gender stays last.
    await waitFor(() => expect(names("creator")).toEqual(["c4", "c2", "c1", "c3"]));
    expect(screen.getByRole("columnheader", { name: /Gender/ })).toHaveAttribute("aria-sort", "descending");
    expect(new URLSearchParams(lastSearch).get("dir")).toBe("desc");
  });
});

describe("Actors roster bulk actions", () => {
  it("adds the selection to a client's casting", async () => {
    addToBrand.mockResolvedValue({ added: 1, skipped: 0 });
    renderAt("/actors", "/actors", <ActorsPage />);
    await screen.findByTestId("actors-count");
    fireEvent.click(screen.getByLabelText("Select Kai Morgan"));
    const bar = screen.getByTestId("actors-bulk-bar");
    fireEvent.change(within(bar).getByLabelText("Client to add to"), { target: { value: "osmo" } });
    fireEvent.click(within(bar).getByRole("button", { name: "Add to brand" }));
    await waitFor(() => expect(addToBrand).toHaveBeenCalledWith("actor", "osmo", ["a3"]));
    expect(await screen.findByRole("status")).toHaveTextContent("Added 1 actor to Osmo.");
  });

  it("marks selected actors do not use after the confirm", async () => {
    renderAt("/actors", "/actors", <ActorsPage />);
    await screen.findByTestId("actors-count");
    fireEvent.click(screen.getByLabelText("Select all on page"));
    fireEvent.click(within(screen.getByTestId("actors-bulk-bar")).getByRole("button", { name: "Mark do not use" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark do not use" }));
    await waitFor(() => expect(bulkMarkDoNotUse).toHaveBeenCalledWith("actor", ["a1", "a2", "a3"]));
    expect(await screen.findByRole("status")).toHaveTextContent("Marked 3 actors do not use.");
  });

  it("filters by age band and gaps, and sorts from the headers", async () => {
    renderAt("/actors", "/actors?age=55-65", <ActorsPage />);
    await screen.findByTestId("actors-count");
    expect(names("actor")).toEqual(["a1"]);
    fireEvent.click(within(screen.getByTestId("age-band-menu")).getByRole("button", { name: "Any age" }));
    await waitFor(() => expect(names("actor")).toHaveLength(3));
    fireEvent.click(screen.getByLabelText("No video"));
    await waitFor(() => expect(names("actor")).toEqual(["a1", "a3"]));
    fireEvent.click(screen.getByLabelText("No email"));
    await waitFor(() => expect(names("actor")).toEqual(["a3"]));
    fireEvent.click(screen.getByLabelText("No video"));
    fireEvent.click(screen.getByLabelText("No email"));
    await waitFor(() => expect(names("actor")).toHaveLength(3));

    fireEvent.click(screen.getByRole("columnheader", { name: /Actor/ }));
    await waitFor(() => expect(names("actor")).toEqual(["a3", "a2", "a1"]));
    fireEvent.click(screen.getByRole("columnheader", { name: /Age range/ }));
    await waitFor(() => expect(names("actor")).toEqual(["a3", "a2", "a1"]));
    fireEvent.click(screen.getByRole("columnheader", { name: /Age range/ }));
    await waitFor(() => expect(names("actor")).toEqual(["a1", "a2", "a3"]));
  });

  it("leaves the video gap off until the video list has loaded", async () => {
    loadActorRoster.mockResolvedValue({ actors: ACTORS, castings: [] });
    renderAt("/actors", "/actors?gap=video", <ActorsPage />);
    await screen.findByTestId("actors-count");
    expect(screen.getByLabelText("No video")).toBeDisabled();
    expect(names("actor")).toHaveLength(3);
  });
});

describe("roster bulk model", () => {
  it("splits a selection into new and already on the client", () => {
    expect(splitForBrand(["a", "b", "a", "c"], ["b"])).toEqual({ add: ["a", "c"], skip: ["b"] });
    expect(addToBrandSummary(3, 0, "creator", "Osmo")).toBe("Added 3 creators to Osmo.");
    expect(addToBrandSummary(0, 2, "actor", "Osmo")).toBe("Added 0 actors to Osmo. Skipped 2 already there.");
  });

  it("summarises a do-not-use write against what came back", () => {
    const t = [{ id: "1", name: "Ann" }, { id: "2", name: "Bo" }];
    expect(doNotUseSummary(t, ["1", "2"], "creator")).toBe("Marked 2 creators do not use.");
    expect(doNotUseSummary(t, [], "actor")).toBe("Could not mark any of the 2 selected actors: Ann, Bo.");
    expect(doNotUseSummary([t[0]], [], "actor")).toBe("Could not mark the selected actor: Ann.");
  });

  it("matches age bands with OR, trimmed and case-insensitive", () => {
    expect(matchesAgeBands(["25-34 "], ["25-34"])).toBe(true);
    expect(matchesAgeBands(["65+"], ["65+", "18-24"])).toBe(true);
    expect(matchesAgeBands([], ["18-24"])).toBe(false);
    expect(matchesAgeBands([], [])).toBe(true);
    expect(ageBandOptions([{ age_range: ["65+", "18-24"] }, { age_range: ["18-24 ", "5-12"] }])).toEqual(["5-12", "18-24", "65+"]);
    expect(toggleAgeBand(["25-34"], "18-24", true)).toEqual(["18-24", "25-34"]);
    expect(toggleAgeBand(["18-24", "25-34"], "25-34", false)).toEqual(["18-24"]);
  });

  it("treats spacing around the dash as one band", () => {
    expect(cleanAgeBand(" 45 - 55 ")).toBe("45-55");
    expect(cleanAgeBand("45 \u2013 55")).toBe("45-55");
    expect(cleanAgeBand("65+")).toBe("65+");
    expect(ageBandOptions([{ age_range: ["45 - 55", "55-65"] }, { age_range: ["45-55", "55 - 65", "65+"] }])).toEqual(["45-55", "55-65", "65+"]);
    expect(matchesAgeBands(["45 - 55"], ["45-55"])).toBe(true);
    expect(matchesAgeBands(["45-55"], ["45 - 55"])).toBe(true);
    // An old link written with the spaced spelling still reads as the one band.
    expect(actorFiltersFromParams(new URLSearchParams("age=45-55,45 - 55")).ageBands).toEqual(["45-55"]);
  });

  it("shows one age option per band on the page and filters both spellings", async () => {
    loadActorRoster.mockResolvedValue({
      actors: [actor("s1", "Spaced", { age_range: ["45 - 55"] }), actor("t1", "Tight", { age_range: ["45-55"] }), actor("o1", "Other", { age_range: ["18-24"] })],
      castings: [],
      withVideo: new Set(),
    });
    renderAt("/actors", "/actors", <ActorsPage />);
    await screen.findByTestId("actors-count");
    const menu = screen.getByTestId("age-band-menu");
    expect(within(menu).getAllByRole("checkbox").map((c) => c.parentElement!.textContent)).toEqual(["18-24", "45-55"]);
    fireEvent.click(within(menu).getByLabelText("45-55"));
    await waitFor(() => expect(names("actor")).toEqual(["s1", "t1"]));
  });

  it("keeps age, gaps and sort direction in the address and drops junk", () => {
    const c = { ...DEFAULT_CREATOR_FILTERS, ageBands: ["18-24", "65+"], gaps: ["headshot" as const, "email" as const], sort: "location" as const, dir: "desc" as const };
    expect(creatorFiltersFromParams(creatorFiltersToParams(c))).toEqual(c);
    const a = { ...DEFAULT_ACTOR_FILTERS, ageBands: ["45-55"], gaps: ["video" as const], sort: "gender" as const, dir: "asc" as const };
    expect(actorFiltersToParams(a).toString()).toBe("age=45-55&gap=video&sort=gender");
    expect(actorFiltersFromParams(actorFiltersToParams(a))).toEqual(a);
    expect(creatorFiltersFromParams(new URLSearchParams("gap=bogus,email&dir=up&sort=scale"))).toEqual({ ...DEFAULT_CREATOR_FILTERS, gaps: ["email"], sort: "scale", dir: "desc" });
  });

  it("flips the active column and starts a new one at its own default", () => {
    expect(nextSort({ sort: "name", dir: "asc" }, "name", CREATOR_SORT_DIRS)).toEqual({ sort: "name", dir: "desc" });
    expect(nextSort({ sort: "name", dir: "asc" }, "scale", CREATOR_SORT_DIRS)).toEqual({ sort: "scale", dir: "desc" });
    expect(nextSort({ sort: "gender", dir: "desc" }, "newest", ACTOR_SORT_DIRS)).toEqual({ sort: "newest", dir: "desc" });
  });

  it("sorts blanks last in both directions", () => {
    const rows = [creator("x", "X", { scale: null }), creator("y", "Y", { scale: 1 }), creator("z", "Z", { scale: 5 })];
    expect(sortCreators(rows, "scale", "desc").map((r) => r.id)).toEqual(["z", "y", "x"]);
    expect(sortCreators(rows, "scale", "asc").map((r) => r.id)).toEqual(["y", "z", "x"]);
  });

  it("gap filters fail open on video until it has loaded", () => {
    const f = { ...DEFAULT_CREATOR_FILTERS, gaps: ["video" as const] };
    expect(filterCreators(CREATORS, f).map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(filterCreators(CREATORS, f, { withVideo: new Set(["c1", "c2"]) }).map((c) => c.id)).toEqual(["c3", "c4"]);
    expect(filterActors(ACTORS, { ...DEFAULT_ACTOR_FILTERS, gaps: ["headshot", "email"] }).map((a) => a.id)).toEqual([]);
  });
});
