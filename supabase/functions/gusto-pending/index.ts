import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { withApiAuth } from "../_shared/api-auth.ts";
import { handlePending } from "./handler.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
Deno.serve(withApiAuth((req, { userId, permissions }) =>
  handlePending(req, permissions, async () => {
    const { data, error } = await db.rpc("get_user_role", { _user_id: userId });
    if (error) throw error;
    return data;
  }, async (from, to) => {
    const { data, error } = await db.from("creator_productions")
      .select("creator_name,creator_email,contract_link,contract_start,client_slug")
      .eq("gusto_status", "Need to send to Gusto").order("id").range(from, to);
    if (error) throw error;
    return data;
  })));
