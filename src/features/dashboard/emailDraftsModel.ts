// Small pure helpers for the draft dialog (US-054).
import type { DraftKind, RenderedDraft } from "./emailDraftsApi";

export interface SharedFieldDef {
  key: string;
  label: string;
  placeholder?: string;
  type?: "text" | "date";
}

/** The shared details each kind of draft asks for. Missing ones show as visible gaps in the preview. */
export function sharedFieldsFor(kind: DraftKind): SharedFieldDef[] {
  if (kind === "availability") {
    return [
      { key: "client", label: "Client" },
      { key: "tentative_date", label: "Tentative date", type: "date" },
      { key: "call_window", label: "Call window", placeholder: "9am to 5pm" },
      { key: "filters", label: "Notes on who we need", placeholder: "Female, 25 to 35, has a dog" },
    ];
  }
  return [{ key: "talent_link", label: "Talent page link" }];
}

export function draftSummary(drafts: RenderedDraft[]): string {
  const gapped = drafts.filter((d) => d.gaps.length).length;
  const n = `${drafts.length} draft${drafts.length === 1 ? "" : "s"}`;
  return gapped ? `${n}, ${gapped} with gaps` : n;
}
