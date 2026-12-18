// Reads and writes for the approval boards page (step 5b). Boards and votes
// are read and written directly under the staff-only row rules, as the old
// dashboard did. Applying the client's votes goes through the checked
// apply_approval_votes function, which refuses non-staff callers and only
// moves assignments that belong to the brand.
import { DashboardError, db, unwrap, unwrapOne } from "./api";
import type { LinkStat } from "@/features/public-links/linkStats";
import { CREATOR_BOARD_TYPE, generateBoardToken, type ApprovalBoard, type ApprovalVote } from "./approvalBoardsModel";

const BOARD_COLUMNS = "id, client_slug, board_type, reviewer, token, expires_at, revoked, created_at";

export function loadBoards(slug: string, reviewer: "client" | "strategist" = "client"): Promise<ApprovalBoard[]> {
  return unwrap(
    db.from("approval_boards").select<ApprovalBoard[]>(BOARD_COLUMNS).eq("client_slug", slug).eq("board_type", CREATOR_BOARD_TYPE).eq("reviewer", reviewer).order("created_at", { ascending: false }),
  );
}

/** The per-client switch: when off, a strategist approval moves the creator straight to Client approved. */
export async function loadClientApproves(slug: string): Promise<boolean> {
  const row = await unwrapOne(db.from("clients").select<{ client_approves_creators: boolean }[]>("client_approves_creators").eq("slug", slug).maybeSingle());
  return row?.client_approves_creators !== false;
}

export async function saveClientApproves(slug: string, value: boolean): Promise<void> {
  const row = await unwrapOne(db.from("clients").update({ client_approves_creators: value }).eq("slug", slug).select("slug").maybeSingle());
  if (!row) throw new DashboardError({ message: "The setting was not saved." });
}

export function loadVotes(boardId: string): Promise<ApprovalVote[]> {
  return unwrap(
    db.from("approval_votes")
      .select<ApprovalVote[]>("id, board_id, assignment_id, vote, voted_at, voted_by, creator_assignments(creator_id, stage, dashboard_creators(name))")
      .eq("board_id", boardId)
      .order("voted_at", { ascending: false }),
  );
}

export async function createBoard(slug: string, reviewer: "client" | "strategist" = "client"): Promise<ApprovalBoard> {
  const row = await unwrapOne(
    db.from("approval_boards")
      .insert<ApprovalBoard[]>({ client_slug: slug, board_type: CREATOR_BOARD_TYPE, reviewer, token: generateBoardToken() })
      .select(BOARD_COLUMNS)
      .maybeSingle(),
  );
  if (!row) throw new DashboardError({ message: "The link was not created." });
  return row;
}

/** A revoke that matched no row is an error: the link would still be live. */
export async function revokeBoard(id: string): Promise<void> {
  const row = await unwrapOne(db.from("approval_boards").update({ revoked: true }).eq("id", id).select("id").maybeSingle());
  if (!row) throw new DashboardError({ message: "The link was not revoked. It may still be live." });
}

/** Returns how many assignments moved. */
export async function applyVotes(slug: string, votes: { assignment_id: string; vote: "up" | "down" }[]): Promise<number> {
  const n = await unwrapOne(db.rpc<number>("apply_approval_votes", { p_client_slug: slug, p_votes: votes }));
  return n ?? 0;
}

/** Open counts for approval links, by board id. Staff read public_link_registry under its row rule. */
export async function loadLinkStats(boardIds: string[], linkType: "approval_board" | "location_board" | "call_sheet" = "approval_board"): Promise<Record<string, LinkStat>> {
  if (boardIds.length === 0) return {};
  const rows = await unwrap(
    db.from("public_link_registry").select<{ link_id: string; open_count: number; last_opened_at: string | null }[]>("link_id, open_count, last_opened_at").eq("link_type", linkType).in("link_id", boardIds),
  );
  return Object.fromEntries(rows.map((r) => [r.link_id, { open_count: r.open_count, last_opened_at: r.last_opened_at }]));
}
