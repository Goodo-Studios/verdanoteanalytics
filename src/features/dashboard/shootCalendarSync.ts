// US-040: after a shoot is added, moved, changed or deleted, ask shoot-calendar-sync to bring its
// Google Calendar event in step right away. Best effort: the save already happened, so a failure
// here is never shown as a save error; the function's sweep (every 10 minutes) catches up anyway.
// Until Google Calendar is connected the function answers "not_configured" and does nothing.
import { supabase } from "@/integrations/supabase/client";

export function syncShootCalendar(shootId: string): void {
  if (!shootId) return;
  void Promise.resolve()
    .then(() => supabase.functions.invoke("shoot-calendar-sync", { body: { shoot_id: shootId } }))
    .catch(() => undefined);
}
