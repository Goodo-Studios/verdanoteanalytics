// ClickUp fields in the task modal: pure helpers. The data is os_tasks (columns plus
// clickup_fields, the array of every custom field), loaded by useTaskDetail and edited by
// useTaskEdit. Nothing here touches the network.
import type { TaskDetail } from "@/hooks/useMyWork";

/** One ClickUp custom field as the sync stores it (os_tasks.clickup_fields). */
export interface FieldEntry {
  id: string;
  name: string;
  type: string;
  /** Canonical text of the value: drop-down option name, YYYY-MM-DD, "true"/"false", text, number. */
  display: string | null;
  options?: Array<{ id: string; name: string }>;
}

/** The field types the app edits (and writes back). Everything else is shown, not edited. */
export const EDITABLE_FIELD_TYPES: readonly string[] = [
  "short_text",
  "text",
  "url",
  "email",
  "phone",
  "number",
  "currency",
  "date",
  "drop_down",
  "checkbox",
];

export function isEditableField(type: string | null | undefined): boolean {
  return EDITABLE_FIELD_TYPES.includes(type ?? "");
}

/** Keeps only well-formed entries, so a bad answer shows fewer fields rather than a broken modal. */
export function toFieldEntries(raw: unknown): FieldEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: FieldEntry[] = [];
  for (const r of raw as Array<Record<string, unknown>>) {
    if (!r || typeof r.id !== "string" || !r.id) continue;
    const options = Array.isArray(r.options)
      ? (r.options as Array<Record<string, unknown>>)
          .filter((o) => o && typeof o.id === "string" && typeof o.name === "string" && o.name)
          .map((o) => ({ id: String(o.id), name: String(o.name) }))
      : undefined;
    out.push({
      id: r.id,
      name: typeof r.name === "string" && r.name ? r.name : r.id,
      type: typeof r.type === "string" ? r.type : "",
      display: typeof r.display === "string" ? r.display : null,
      ...(options ? { options } : {}),
    });
  }
  return out;
}

export const PRIORITY_CHOICES = [
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "normal", label: "Normal" },
  { value: "low", label: "Low" },
] as const;

/** The brief text the modal shows and edits. A ClickUp task uses ClickUp's description. */
export function briefOf(d: Pick<TaskDetail, "brief" | "description" | "description_markdown" | "clickup_task_id"> | null | undefined): string {
  if (!d) return "";
  if (d.clickup_task_id) return d.description_markdown ?? d.description ?? d.brief ?? "";
  return d.brief ?? d.description_markdown ?? d.description ?? "";
}

/** The columns an edit of the brief writes: ClickUp tasks keep both forms of the description in step. */
export function briefUpdate(clickup: boolean, text: string): Record<string, string | null> {
  const value = text.trim() ? text : null;
  return clickup ? { description_markdown: value, description: value } : { brief: value };
}

/** "1h 30m" for a time estimate in milliseconds, or null when there is none. */
export function formatEstimate(ms: number | null | undefined): string | null {
  if (!ms || ms <= 0) return null;
  const minutes = Math.round(ms / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** A person as text: name, else email. */
export function personText(p: { username?: string | null; email?: string | null } | null | undefined): string | null {
  if (!p) return null;
  return p.username?.trim() || p.email?.trim() || null;
}

/** "Sep 18, 2026" for a YYYY-MM-DD (or longer ISO) value; the value itself when it is not a date. */
export function readableDate(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  if (!m) return v ?? "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const month = months[Number(m[2]) - 1];
  return month ? `${month} ${Number(m[3])}, ${m[1]}` : v ?? "";
}

/** True when a ClickUp field holds nothing worth showing: no value, or an unticked checkbox. */
export function isEmptyField(f: Pick<FieldEntry, "type" | "display">): boolean {
  const v = (f.display ?? "").trim();
  return v === "" || (f.type === "checkbox" && v !== "true");
}

export type FieldGroup = "Ad names and links" | "Dates" | "People" | "Production";
export const FIELD_GROUPS: readonly FieldGroup[] = ["Ad names and links", "Production", "Dates", "People"];

/** The group a ClickUp field is shown under in the task modal. */
export function fieldGroup(f: Pick<FieldEntry, "type" | "name">): FieldGroup {
  if (f.type === "date") return "Dates";
  if (f.type === "users" || f.type === "email") return "People";
  if (f.type === "url" || /\bad name\b|\blink\b/i.test(f.name)) return "Ad names and links";
  return "Production";
}

type PersonLike = { name?: string | null; username?: string | null; email?: string | null } | null | undefined;

/**
 * Everyone the modal can name by email: staff first, then the people ClickUp itself reports on
 * the task (assignees, creator, comment authors). A ClickUp people field holds emails only, and
 * not every teammate has a Verdanote login, so ClickUp's own names fill the gap.
 */
export function knownPeople(
  staff: Array<{ name: string; email: string }>,
  clickupPeople: PersonLike[],
): Array<{ name: string; email: string }> {
  const out = staff.filter((s) => s.email && s.name && s.name !== s.email);
  for (const p of clickupPeople) {
    const email = p?.email?.trim();
    const name = (p?.name || p?.username || "").trim();
    if (!email || !name || name.toLowerCase() === email.toLowerCase()) continue;
    if (!out.some((o) => o.email.toLowerCase() === email.toLowerCase())) out.push({ name, email });
  }
  return out;
}

/** A list of people as names where the email belongs to a known person, else as given. */
export function peopleText(value: string, staff: Array<{ name: string; email: string }>): string {
  return value
    .split(/\s*,\s*/)
    .filter(Boolean)
    .map((p) => staff.find((s) => s.email && s.email.toLowerCase() === p.toLowerCase())?.name || p)
    .join(", ");
}

/** The host of a web link, for a short label ("app.air.inc"). */
export function linkHost(v: string): string {
  try {
    return new URL(v).host.replace(/^www\./, "");
  } catch {
    return v;
  }
}

/** True for a value that can go in a link. */
export function isWebLink(v: string | null | undefined): boolean {
  return !!v && /^https?:\/\/\S+$/i.test(v);
}
