// Pure helper for the Google Calendar notes on a shoot (US-053).
type State = { error: string | null; synced_at: string | null };
type LogRow = { kind: string; detail: string; created_at: string };

export interface CalendarSyncShoot {
  id: string;
  shoot_calendar_state?: State | State[] | null;
  shoot_calendar_log?: LogRow[] | null;
}

export interface CalendarNotes {
  error: string | null;
  /** Newest first, at most three. */
  edits: { when: string; fields: string }[];
}

export function calendarNotes(s: CalendarSyncShoot): CalendarNotes {
  const state = Array.isArray(s.shoot_calendar_state) ? s.shoot_calendar_state[0] : s.shoot_calendar_state;
  const edits = (s.shoot_calendar_log ?? [])
    .filter((l) => l.kind === "overwritten")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 3)
    .map((l) => ({ when: l.created_at.slice(0, 10), fields: l.detail }));
  return { error: state?.error?.trim() ? state.error.trim() : null, edits };
}
