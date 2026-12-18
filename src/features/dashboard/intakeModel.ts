// Pure helpers for the pre-pro intake form (US-056): which required answers are missing, and what
// the answers would fill on the call sheet. The field list lives in intakeFormConfig.ts.
import { ALL_INTAKE_FIELDS, INTAKE_FORM, type IntakeField } from "./intakeFormConfig";

export type IntakeAnswers = Record<string, string>;

const MAX_ANSWER = 4000;

/** Keeps only string answers, trimmed to a sane length. Unknown keys are kept (a removed field keeps its answer). */
export function cleanAnswers(raw: unknown): IntakeAnswers {
  const out: IntakeAnswers = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v.slice(0, MAX_ANSWER);
      else if (typeof v === "number" && Number.isFinite(v)) out[k] = String(v);
    }
  }
  return out;
}

export const isFilled = (answers: IntakeAnswers, key: string) => (answers[key] ?? "").trim() !== "";

export interface IntakeStatus {
  /** Required fields with no answer, in form order. */
  missing: IntakeField[];
  requiredCount: number;
  filledCount: number;
  totalCount: number;
  /** True when no answers exist at all (the form was never started). */
  empty: boolean;
  complete: boolean;
}

export function intakeStatus(answers: IntakeAnswers | null | undefined): IntakeStatus {
  const a = answers ?? {};
  const required = ALL_INTAKE_FIELDS.filter((f) => f.required);
  const missing = required.filter((f) => !isFilled(a, f.key));
  return {
    missing,
    requiredCount: required.length,
    filledCount: ALL_INTAKE_FIELDS.filter((f) => isFilled(a, f.key)).length,
    totalCount: ALL_INTAKE_FIELDS.length,
    empty: !ALL_INTAKE_FIELDS.some((f) => isFilled(a, f.key)),
    complete: missing.length === 0,
  };
}

/** One short sentence for the red marker on a shoot. */
export function missingSummary(status: IntakeStatus): string {
  if (status.complete) return "Pre-pro form complete";
  if (status.empty) return "Pre-pro form not started";
  const n = status.missing.length;
  return `Pre-pro form: ${n} required answer${n === 1 ? "" : "s"} missing`;
}

export function splitLines(text: string | undefined): string[] {
  return (text ?? "").split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, "").trim()).filter(Boolean);
}

/** The links in a links answer: one per line, http(s) only. */
export function linkLines(text: string | undefined): string[] {
  return splitLines(text).filter((l) => /^https?:\/\//i.test(l));
}

/** What a call sheet holds today that prefill must not overwrite. */
export interface SheetSnapshot {
  general_notes: string | null;
  location_address: string | null;
  props: string[];
  shotCount: number;
}

export interface PrefillPlan {
  general_notes?: string;
  location_address?: string;
  props: string[];
  shots: string[];
}

/**
 * What the answers would add to the call sheet. Only empty boxes are filled; props already on the
 * list (same name, any case) are skipped; shots are added only when the sheet has none.
 */
export function prefillPlan(answers: IntakeAnswers, sheet: SheetSnapshot): PrefillPlan {
  const plan: PrefillPlan = { props: [], shots: [] };

  const noteLines = ALL_INTAKE_FIELDS
    .filter((f) => f.prefill === "general_notes" && isFilled(answers, f.key))
    .map((f) => `${f.label}: ${answers[f.key].trim().replace(/\s*\r?\n\s*/g, "; ")}`);
  if (noteLines.length && !(sheet.general_notes ?? "").trim()) plan.general_notes = noteLines.join("\n");

  for (const f of ALL_INTAKE_FIELDS) {
    if (f.prefill === "location_address" && isFilled(answers, f.key) && !(sheet.location_address ?? "").trim()) {
      plan.location_address = answers[f.key].trim();
    }
  }

  const have = new Set(sheet.props.map((p) => p.trim().toLowerCase()));
  for (const f of ALL_INTAKE_FIELDS.filter((x) => x.prefill === "props")) {
    for (const item of splitLines(answers[f.key])) {
      const k = item.toLowerCase();
      if (!have.has(k)) {
        have.add(k);
        plan.props.push(item.slice(0, 300));
      }
    }
  }

  if (sheet.shotCount === 0) {
    for (const f of ALL_INTAKE_FIELDS.filter((x) => x.prefill === "shots")) plan.shots.push(...splitLines(answers[f.key]).map((s) => s.slice(0, 1000)));
  }
  return plan;
}

export const planIsEmpty = (p: PrefillPlan) => !p.general_notes && !p.location_address && p.props.length === 0 && p.shots.length === 0;

export function planSummary(p: PrefillPlan): string {
  const parts: string[] = [];
  if (p.general_notes) parts.push("general notes");
  if (p.location_address) parts.push("the address");
  if (p.props.length) parts.push(`${p.props.length} prop${p.props.length === 1 ? "" : "s"}`);
  if (p.shots.length) parts.push(`${p.shots.length} shot${p.shots.length === 1 ? "" : "s"}`);
  return parts.length ? `Fills ${parts.join(", ")}.` : "Nothing new to fill: the call sheet already has these.";
}

export const sectionStatus = (answers: IntakeAnswers, sectionId: string) => {
  const section = INTAKE_FORM.find((s) => s.id === sectionId);
  const required = (section?.fields ?? []).filter((f) => f.required);
  return { missing: required.filter((f) => !isFilled(answers, f.key)).length, required: required.length };
};
