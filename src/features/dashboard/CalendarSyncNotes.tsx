// What the Google Calendar sync says on a shoot (US-053): a visible error while a calendar call has
// failed (Verdanote retries every 10 minutes), and a note when someone edited the event directly in
// Google Calendar and Verdanote put it back. Verdanote is the source of truth for the schedule.
import { formatDay } from "./model";
import { calendarNotes, type CalendarSyncShoot } from "./calendarSyncModel";

export function CalendarSyncNotes({ shoot }: { shoot: CalendarSyncShoot }) {
  const { error, edits } = calendarNotes(shoot);
  if (!error && edits.length === 0) return null;
  return (
    <div className="mt-1 space-y-0.5 text-xs" data-testid={`shoot-calendar-${shoot.id}`}>
      {error && (
        <p role="alert" className="font-medium text-red-700" data-testid={`shoot-calendar-error-${shoot.id}`}>
          Google Calendar is not up to date: {error}. Verdanote tries again every 10 minutes.
        </p>
      )}
      {edits.map((e, i) => (
        <p key={i} className="text-muted-foreground" data-testid={`shoot-calendar-edit-${shoot.id}`}>
          The Google Calendar event was edited directly on {formatDay(e.when)} ({e.fields}). Verdanote put it back: change the shoot here, not in Google Calendar.
        </p>
      ))}
    </div>
  );
}
