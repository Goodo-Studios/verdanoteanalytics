import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler, type Connection } from "./handler.ts";
import { isStaffUser } from "../_shared/account-access.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

Deno.serve((req) => handler(req, {
  async userId(jwt) {
    const { data, error } = await db.auth.getUser(jwt);
    return error || data.user?.is_anonymous ? null : data.user?.id ?? null;
  },
  isStaff: (userId) => isStaffUser(db, userId),
  async status(userId) {
    const { data, error } = await db.from("os_clickup_connections")
      .select("clickup_user_id, clickup_username, connected_at").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    return data;
  },
  async connect(userId, token, account) {
    const { data, error } = await db.rpc("os_clickup_connect", {
      p_user_id: userId,
      p_token: token,
      p_clickup_user_id: account.id,
      p_clickup_username: account.username,
    }).single<Connection>();
    if (error) throw error;
    return data;
  },
  async disconnect(userId) {
    const { error } = await db.rpc("os_clickup_disconnect", { p_user_id: userId });
    if (error) throw error;
  },
  fetch,
}));
