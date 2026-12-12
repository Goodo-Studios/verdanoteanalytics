// Reads for the Crew applications page. crew_applications is staff read only (migration
// 20261217040001); clients read no rows. crew_members is read to flag applicants already on the
// crew list. Adding an applicant to the crew list goes through createCrewMember (crewApi).
import { supabase } from "@/integrations/supabase/client";
import { db, unwrap } from "./api";
import { CREW_APPLICATION_COLUMNS, CREW_RESUME_BUCKET, type CrewApplication } from "./crewApplicationsModel";

export interface CrewApplicationsData {
  rows: CrewApplication[];
  crew: { email: string | null }[];
}

export async function loadCrewApplications(): Promise<CrewApplicationsData> {
  const [rows, crew] = await Promise.all([
    unwrap(db.from("crew_applications").select<CrewApplication[]>(CREW_APPLICATION_COLUMNS).order("submitted_at", { ascending: false }).range(0, 999)),
    unwrap(db.from("crew_members").select<{ email: string | null }[]>("email")),
  ]);
  return { rows, crew };
}

/** A short-lived download link for an applicant's resume. Only staff can read the bucket. */
export async function resumeDownloadLink(path: string, name: string | null): Promise<string> {
  const { data, error } = await supabase.storage.from(CREW_RESUME_BUCKET).createSignedUrl(path, 300, { download: name || true });
  if (error || !data?.signedUrl) throw new Error("The resume could not be opened. It may not be in storage.");
  return data.signedUrl;
}
