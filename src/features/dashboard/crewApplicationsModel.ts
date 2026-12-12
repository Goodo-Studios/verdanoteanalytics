// Crew applications: freelance crew apply on the public form at /crewapply (no login), and staff
// read what came in under Production > Crew applications. Rows come from crew_applications
// (migration 20261217040001, staff read only; the browser never writes it, the public-apply edge
// function does). "Add to crew" copies an application into crew_members through the checked
// create_crew_member function. Pure helpers only.
import { mailHref, type CrewArgs } from "./crewModel";

/** The public form. It opens on this site with no login. */
export const CREW_APPLY_PATH = "/crewapply";
export const crewApplyLink = (origin: string = window.location.origin): string => `${origin}${CREW_APPLY_PATH}`;

/** The positions the form offers. Applicants can also type one in. */
export const CREW_POSITIONS = [
  "Director",
  "Director of photography",
  "Camera operator",
  "Camera assistant",
  "Gaffer",
  "Grip",
  "Sound",
  "Production assistant (PA)",
  "Hair and makeup (MUA)",
  "Stylist",
  "Art department",
  "Producer",
  "Editor",
] as const;

export const MAX_POSITIONS = 20;

export interface CrewApplication {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  positions: string[];
  rates: string;
  notes: string | null;
  gear: string | null;
  experience: string | null;
  experience_link: string | null;
  resume_path: string | null;
  resume_name: string | null;
  submitted_at: string;
}

export const CREW_APPLICATION_COLUMNS = "id, name, email, phone, city, positions, rates, notes, gear, experience, experience_link, resume_path, resume_name, submitted_at";

/** The private bucket crew resumes go in (migration 20261220090001). Staff read it through signed links. */
export const CREW_RESUME_BUCKET = "crew-application-resumes";

/** The longest link the database stores. */
export const MAX_EXPERIENCE_LINK = 500;

/** The link as an http(s) URL that is safe to put in an href, or null. Matches the database check. */
export function safeHttpLink(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > MAX_EXPERIENCE_LINK || !/^https?:\/\/\S+\.\S+$/i.test(s)) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? s : null;
  } catch {
    return null;
  }
}

export interface CrewApplicationFilters {
  search: string;
  position: string;
}

export const DEFAULT_CREW_APPLICATION_FILTERS: CrewApplicationFilters = { search: "", position: "" };

/** Newest first, matching the search over name, email, phone, city, rates, notes, gear and experience, and the position. */
export function filterCrewApplications(rows: CrewApplication[], f: CrewApplicationFilters): CrewApplication[] {
  const q = f.search.trim().toLowerCase();
  return rows
    .filter((r) => !f.position || r.positions.includes(f.position))
    .filter((r) => !q || [r.name, r.email, r.phone, r.city, r.rates, r.notes, r.gear, r.experience, r.positions.join(" ")].filter(Boolean).join(" ").toLowerCase().includes(q))
    .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
}

/** Every position on any application, the suggested ones first. */
export function positionOptions(rows: CrewApplication[]): string[] {
  const seen = new Set<string>(CREW_POSITIONS);
  const extra = [...new Set(rows.flatMap((r) => r.positions))].filter((p) => !seen.has(p)).sort((a, b) => a.localeCompare(b));
  return [...CREW_POSITIONS, ...extra];
}

/** Emails already on the crew list, lowercased and trimmed. */
export function crewEmails(crew: { email: string | null }[]): Set<string> {
  return new Set(crew.map((c) => (c.email ?? "").trim().toLowerCase()).filter(Boolean));
}

export function isOnCrewList(a: CrewApplication, emails: Set<string>): boolean {
  return emails.has(a.email.trim().toLowerCase());
}

/** The crew_members row an application becomes: positions as the role, rates as rate notes. */
export function applicationToCrewArgs(a: CrewApplication): CrewArgs {
  const notes = [
    `Applied ${formatApplied(a.submitted_at)} from ${a.city}.`,
    a.notes,
    a.gear ? `Gear: ${a.gear}` : null,
    safeHttpLink(a.experience_link) ? `Work: ${safeHttpLink(a.experience_link)}` : null,
  ].filter(Boolean).join(" ");
  return {
    p_name: a.name.trim(),
    p_role: a.positions.join(", ").slice(0, 200) || "Crew",
    p_rate_notes: a.rates.trim() || null,
    p_phone: a.phone.trim() || null,
    p_email: mailHref(a.email.trim()) ? a.email.trim() : null,
    p_notes: notes || null,
  };
}

export function formatApplied(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

// ------------------------------------------------------------------ the public form

export interface CrewApplyForm {
  name: string;
  email: string;
  phone: string;
  city: string;
  positions: string[];
  other: string;
  rates: string;
  gear: string;
  experience: string;
  experienceLink: string;
  notes: string;
}

export const EMPTY_CREW_APPLY_FORM: CrewApplyForm = {
  name: "", email: "", phone: "", city: "", positions: [], other: "", rates: "", gear: "", experience: "", experienceLink: "", notes: "",
};

/** The positions to send: the ticked ones plus any typed in "Other", comma separated, no repeats. */
export function chosenPositions(f: CrewApplyForm): string[] {
  const typed = f.other.split(",").map((p) => p.trim()).filter(Boolean);
  return [...new Set([...f.positions, ...typed])].slice(0, MAX_POSITIONS);
}

/** The first problem with the form in plain words, or null. Checks what the database checks. */
export function crewApplyProblem(f: CrewApplyForm): string | null {
  if (!f.name.trim()) return "Please add your name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return "Please add a valid email address.";
  if (f.phone.replace(/\D/g, "").length < 7) return "Please add a phone number we can reach you on.";
  if (!f.city.trim()) return "Please add the city you are based in.";
  if (chosenPositions(f).length === 0) return "Please choose at least one position.";
  if (!f.rates.trim()) return "Please add your rates.";
  if (f.experienceLink.trim() && !safeHttpLink(f.experienceLink)) return LINK_PROBLEM;
  return null;
}

const LINK_PROBLEM = "Please check the link. It should start with https://";

/** The database names a field it refused; this is the sentence for it. */
export function crewFieldProblem(field: string | undefined): string {
  switch (field) {
    case "name": return "Please add your name.";
    case "email": return "Please add a valid email address.";
    case "phone": return "Please add a phone number we can reach you on.";
    case "city": return "Please add the city you are based in.";
    case "positions": return "Please choose at least one position.";
    case "rates": return "Please add your rates.";
    case "experience_link": return LINK_PROBLEM;
    case "resume": return "Your resume did not arrive. Please add it again.";
    default: return "Please check your answers and try again.";
  }
}

export function crewApplyPayload(f: CrewApplyForm): Record<string, unknown> {
  return {
    name: f.name.trim(),
    email: f.email.trim(),
    phone: f.phone.trim(),
    city: f.city.trim(),
    positions: chosenPositions(f),
    rates: f.rates.trim(),
    gear: f.gear.trim() || null,
    experience: f.experience.trim() || null,
    experience_link: f.experienceLink.trim() || null,
    notes: f.notes.trim() || null,
  };
}
