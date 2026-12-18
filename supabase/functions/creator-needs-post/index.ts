// creator-needs-post: the current monthly creator-needs Slack post as plain text, for a Zapier
// webhook step to fetch on the third Monday. It sends nothing anywhere.
//
//   GET or POST, header  x-creator-needs-key: <CREATOR_NEEDS_POST_KEY>
//   200 text/plain       the post: next month's name and every active creator client's no-login form link
//   401                  the key is missing or wrong
//   503                  CREATOR_NEEDS_POST_KEY is not set (the function is off until it is)
//
// Optional query: ?month=YYYY-MM to ask for another month; otherwise the month after today (Los Angeles).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { laYearMonth, nextMonth, sameSecret, slackPostText } from "../_shared/creator-needs-post.ts";
import { DEFAULT_SITE_URL } from "../_shared/shoot-calendar.ts";

export interface PostLink {
  client_slug: string;
  client_name: string;
  token: string;
}

export interface Deps {
  env?: (name: string) => string | undefined;
  now?: () => number;
  links?: () => Promise<PostLink[]>;
}

const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function handler(req: Request, deps: Deps = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "GET" && req.method !== "POST") return text("method not allowed", 405);
  const env = deps.env ?? ((n: string) => Deno.env.get(n));
  const key = (env("CREATOR_NEEDS_POST_KEY") ?? "").trim();
  if (!key) return text("not configured", 503);
  const given = req.headers.get("x-creator-needs-key") ?? "";
  if (!given || !sameSecret(given, key)) return text("unauthorized", 401);

  const asked = new URL(req.url).searchParams.get("month");
  if (asked !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(asked)) return text("bad month", 400);
  const [y, m] = laYearMonth((deps.now ?? (() => Date.now()))());
  const month = asked ?? nextMonth(y, m);

  try {
    const rows = deps.links
      ? await deps.links()
      : await (async () => {
        const sb = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!);
        const r = await sb.rpc("creator_needs_post_links");
        if (r.error) throw new Error(r.error.message);
        return (r.data ?? []) as PostLink[];
      })();
    const origin = ((env("SITE_URL") ?? "").trim() || DEFAULT_SITE_URL);
    return text(slackPostText(month, rows.map((r) => ({ name: r.client_name, token: r.token })), origin));
  } catch (e) {
    console.error("creator-needs-post failed:", e instanceof Error ? e.message : "unknown");
    return text("server error", 500);
  }
}

if (!Deno.env.get("CREATOR_NEEDS_POST_NO_SERVE")) {
  Deno.serve((req) => handler(req));
}
