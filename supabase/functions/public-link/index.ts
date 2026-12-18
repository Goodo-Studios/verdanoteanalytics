// public-link: the one door for pages that open without a login (P8).
//
//   POST { type, action, token, ... }
//     type    approval | casting | location | call-sheet | brief | talent   (part 3 adds applications)
//             talent (US-055) is one person's own page of a call sheet, read only: get
//     action  get | vote | photo | tick   (location and brief are read only: get; call-sheet takes
//             get and tick, a "got it" on one shot, US-009)
//     brief   the brief link of one ClickUp asset (US-007): title, client name and brief text only
//
// Who can call it: anyone. What they get depends only on the token. The access class in
// supabase/function-access.json is "public" with gate "token":
//   - the token is hashed here and the database looks the hash up (see the public_links migration);
//   - a malformed token, an unknown token and a token of another link type all answer the same 404;
//   - a revoked or expired link answers 410 to a holder of a real token only;
//   - every call is limited per address and per token, and writes per address, before any work
//     (photo signing for a well formed token skips the per-address limit because a board page asks
//     once per photo; the per-token limit still applies);
//   - the body is capped at 8 KB by bytes read;
//   - the only tables it can touch are through service-only functions that scope to the token's own
//     link and write only the vote table for that link type.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  checkRequestLimits,
  clientKey,
  countMiss,
  hashToken,
  jsonResponse,
  notFound,
  readJsonBody,
} from "../_shared/public-link.ts";
import { castVote, getBoard, getPhoto, validTokenMisses, type BoardKind } from "../_shared/public-board.ts";
import { getCallSheet, getLocationBoard, getTalentPage, tickShot } from "../_shared/public-sheet.ts";
import { getAssetBrief } from "../_shared/public-brief.ts";
import { getShipment, setShipment } from "../_shared/public-shipment.ts";
import { getCreatorNeeds, setCreatorNeeds } from "../_shared/public-creator-needs.ts";

const BOARD_TYPES: Record<string, BoardKind> = { approval: "approval", casting: "casting", strategist: "strategist" };

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function handler(req: Request, injectedDb?: any): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const db = injectedDb ??
    createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return jsonResponse({ error: parsed.status === 413 ? "too_large" : "bad_request" }, parsed.status);
  const body = parsed.body;

  const type = typeof body.type === "string" ? body.type : "";
  const action = typeof body.action === "string" ? body.action : "";
  const kind = BOARD_TYPES[type];
  const isWrite = action === "vote" || action === "tick" || (type === "shipment" && action === "set") || (type === "creator-needs" && action === "set");
  const readOnlyType = type === "location" || type === "brief" || type === "talent";
  const validAction = type === "call-sheet"
    ? action === "get" || action === "tick"
    : type === "shipment" || type === "creator-needs"
      ? action === "get" || action === "set"
      : readOnlyType ? action === "get" : !!kind && ["get", "vote", "photo"].includes(action);
  if ((!kind && !readOnlyType && type !== "call-sheet" && type !== "shipment" && type !== "creator-needs") || !validAction) return jsonResponse({ error: "bad_request" }, 400);

  const ip = await clientKey(req);
  const tokenHash = await hashToken(body.token);

  const limited = await checkRequestLimits(db, ip, tokenHash, isWrite, undefined, action === "photo");
  if (limited) return limited;
  if (!tokenHash) {
    await countMiss(db, ip);
    return notFound();
  }

  try {
    let res: Response;
    const countOpen = body.refresh !== true;
    if (type === "location") res = await getLocationBoard(db, tokenHash, countOpen);
    else if (type === "call-sheet" && action === "tick") res = await tickShot(db, tokenHash, body);
    else if (type === "call-sheet") res = await getCallSheet(db, tokenHash, countOpen);
    else if (type === "brief") res = await getAssetBrief(db, tokenHash, countOpen);
    else if (type === "talent") res = await getTalentPage(db, tokenHash, countOpen);
    else if (type === "creator-needs" && action === "set") res = await setCreatorNeeds(db, tokenHash, body);
    else if (type === "creator-needs") res = await getCreatorNeeds(db, tokenHash, body);
    else if (type === "shipment" && action === "set") res = await setShipment(db, tokenHash, body);
    else if (type === "shipment") res = await getShipment(db, tokenHash);
    else if (action === "get") res = await getBoard(db, kind, tokenHash, countOpen);
    else if (action === "vote") res = await castVote(db, kind, tokenHash, body);
    else res = await getPhoto(db, kind, tokenHash, body);
    // A missing photo behind a real token is not a guess at a token, so it is not a miss.
    if (res.status === 404 && !validTokenMisses.has(res)) await countMiss(db, ip);
    return res;
  } catch {
    return jsonResponse({ error: "server_error" }, 500);
  }
}

// Bind only outside tests. The arrow wrapper keeps Deno's ConnInfo out of the handler's
// injectable second parameter.
if (!Deno.env.get("PUBLIC_LINK_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
