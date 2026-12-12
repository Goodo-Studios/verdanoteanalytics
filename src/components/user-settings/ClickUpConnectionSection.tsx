import { type FormEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

interface Connection {
  clickup_user_id: string;
  clickup_username: string;
  connected_at: string;
}

async function clickUpConnection(body: { action: "status" | "connect" | "disconnect"; token?: string }) {
  const { data, error } = await supabase.functions.invoke<{ connection: Connection | null }>("clickup-connection", { body });
  if (error instanceof FunctionsHttpError) {
    const payload = await error.context.json().catch(() => ({}));
    if (typeof payload.error === "string") throw new Error(payload.error);
  }
  if (error || !data) throw new Error("Could not reach ClickUp connection settings. Try again shortly.");
  return data.connection;
}

export function ClickUpConnectionSection({ userId }: { userId: string }) {
  const key = ["clickup-connection", userId];
  const queryClient = useQueryClient();
  const { data: connection, isPending, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: () => clickUpConnection({ action: "status" }),
    retry: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function update(action: "connect" | "disconnect", token?: string) {
    setSaving(true);
    setError("");
    try {
      const next = await clickUpConnection({ action, token });
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update your ClickUp connection.");
    } finally {
      setSaving(false);
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = String(new FormData(event.currentTarget).get("clickupToken") ?? "").trim();
    if (!token) {
      setError("Enter your ClickUp personal API token.");
      return;
    }
    event.currentTarget.reset();
    void update("connect", token);
  }

  return (
    <section className="glass-panel space-y-4 p-6" aria-labelledby="clickup-connection-heading">
      <h2 className="font-heading text-[20px] text-forest" id="clickup-connection-heading">ClickUp connection</h2>
      {isPending ? <p role="status">Checking your ClickUp connection…</p> : isError ? (
        <>
          <p role="alert">Could not load your ClickUp connection.</p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button>
        </>
      ) : (
        <>
          <p className="font-body text-sm text-slate" role="status">
            {connection ? <>Connected as <strong>{connection.clickup_username}</strong>.</>
              : "Connect your ClickUp account to send synced changes under your name."}
          </p>
          <form className="space-y-3" onSubmit={connect}>
            <Label htmlFor="clickup-personal-api-token">ClickUp personal API token</Label>
            <Input
              id="clickup-personal-api-token"
              name="clickupToken"
              type="password"
              autoComplete="off"
              maxLength={253}
              disabled={saving}
              required
            />
            <p className="font-body text-xs text-slate">In ClickUp, open Settings → Apps to find your token.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" type="submit" disabled={saving}>{connection ? "Replace token" : "Connect ClickUp"}</Button>
              {connection && (
                <Button size="sm" variant="outline" type="button" onClick={() => void update("disconnect")} disabled={saving}>
                  Disconnect
                </Button>
              )}
            </div>
          </form>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
