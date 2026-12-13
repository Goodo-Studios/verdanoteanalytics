import { corsHeaders, json } from "../_shared/cors.ts";
import { bearerToken } from "../_shared/internal-auth.ts";
import { CLICKUP_API, type FetchLike } from "../_shared/os-clickup-sync.ts";

export interface Connection {
  clickup_user_id: string;
  clickup_username: string;
  connected_at: string;
}

export interface ConnectionDeps {
  userId: (jwt: string) => Promise<string | null>;
  /** Staff (builder or employee) logins only; the same rule as isStaffUser in _shared/account-access.ts. */
  isStaff: (userId: string) => Promise<boolean>;
  status: (userId: string) => Promise<Connection | null>;
  connect: (userId: string, token: string, account: { id: string; username: string }) => Promise<Connection>;
  disconnect: (userId: string) => Promise<void>;
  fetch: FetchLike;
}

export async function handler(req: Request, deps: ConnectionDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const jwt = bearerToken(req);
  if (!jwt) return json({ error: "Sign in to manage your ClickUp connection." }, 401);

  try {
    const userId = await deps.userId(jwt);
    if (!userId) return json({ error: "Sign in to manage your ClickUp connection." }, 401);

    const input = await req.json().catch(() => ({}));
    // Write-back posts to ClickUp as the login that made the change, using this token. ClickUp is
    // staff-only, so a client login must not register one. Disconnect stays open to every login
    // so a token stored before this check can still be removed by its owner.
    if (input?.action !== "disconnect" && !(await deps.isStaff(userId))) {
      return json({ error: "Only Goodo staff can connect a ClickUp account." }, 403);
    }
    switch (input?.action) {
      case "status":
        return json({ connection: await deps.status(userId) });
      case "disconnect":
        await deps.disconnect(userId);
        return json({ connection: null });
      case "connect": {
        const token = typeof input.token === "string" ? input.token.trim() : "";
        if (!/^pk_[A-Za-z0-9_-]{1,250}$/.test(token)) {
          return json({ error: "Enter a personal API token from your ClickUp settings." }, 400);
        }
        const res = await deps.fetch(`${CLICKUP_API}/user`, {
          headers: { Authorization: token, Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 401 || res.status === 403) {
          return json({ error: "ClickUp rejected this token. Check it in your ClickUp settings." }, 400);
        }
        if (!res.ok) return json({ error: "ClickUp could not verify the token. Try again shortly." }, 502);

        const { user } = await res.json();
        if (!Number.isSafeInteger(user?.id) || user.id <= 0 || typeof user.username !== "string" || !user.username.trim()) {
          return json({ error: "ClickUp did not return an account for this token." }, 502);
        }
        const account = { id: String(user.id), username: user.username };
        return json({ connection: await deps.connect(userId, token, account) });
      }
      default:
        return json({ error: "Unknown ClickUp connection action." }, 400);
    }
  } catch {
    // Upstream errors and request data can contain credentials. Return a fixed message.
    return json({ error: "ClickUp connection could not be updated. Try again shortly." }, 502);
  }
}
