// Reads for the Crew applications page. crew_applications is staff read only (migration
// 20261217040001); clients read no rows. crew_members is read to flag applicants already on the
// crew list. Adding an applicant to the crew list goes through createCrewMember (crewApi).
import { db, unwrap } from "./api";
import { CREW_APPLICATION_COLUMNS, type CrewApplication } from "./crewApplicationsModel";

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
