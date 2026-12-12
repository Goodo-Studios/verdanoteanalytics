// The public brief page (US-007), behind the `public-link` function: one link per ClickUp asset
// that creators and talent open with no login. Read only. The database function scopes to the
// token's own link and returns only the title, the client's name, the brief text and the Rolka
// upload link (US-017); this file passes those four keys on and nothing else, so no internal field
// (people, hooks, QA list, stuck reason, comments, custom fields, dates) can reach the page even if
// the function grew.
import { jsonResponse, statusResponse } from "./public-link.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Brief text is capped so one very long description cannot make a huge answer. */
export const MAX_BRIEF_CHARS = 60_000;

/** The upload link is shown as a button, so only a plain web address gets through. */
export function safeUploadLink(v: unknown): string | null {
  const s = str(v)?.trim();
  if (!s || s.length > 2000 || !/^https?:\/\/\S+$/i.test(s)) return null;
  return s;
}

export async function getAssetBrief(db: Db, tokenHash: string, countOpen: boolean): Promise<Response> {
  const { data, error } = await db.rpc("public_asset_brief_get", { p_token_hash: tokenHash, p_count_open: countOpen });
  if (error || !data || typeof data !== "object") return jsonResponse({ error: "server_error" }, 500);
  if (data.status !== "ok") return statusResponse(String(data.status));
  const brief = str(data.brief);
  return jsonResponse({
    title: str(data.title) ?? "",
    client_name: str(data.client_name) ?? "",
    brief: brief === null ? null : brief.slice(0, MAX_BRIEF_CHARS),
    upload_link: safeUploadLink(data.upload_link),
  });
}
