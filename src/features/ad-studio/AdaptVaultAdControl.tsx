import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useBrandKitAccounts } from "./useBrandKit";
import { vaultAdaptationUrl } from "./vaultAdaptation";

export function AdaptVaultAdControl({ itemId, prefix }: { itemId: string; prefix: string }) {
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState("");
  const { accounts, error, loading } = useBrandKitAccounts(open);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button variant="outline" size="sm">Do this for…</Button></PopoverTrigger>
      <PopoverContent align="end" className="space-y-3">
        <label className="grid gap-1.5 text-sm font-medium">
          Client
          <select
            className="h-9 rounded-md border bg-background px-2"
            value={client}
            onChange={(e) => setClient(e.target.value)}
            disabled={loading}
          >
            <option value="">{loading ? "Loading clients…" : "Choose a client"}</option>
            {accounts.map((account) => <option value={account.account_id} key={account.account_id}>{account.name}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">Could not load clients. Reopen the picker to retry.</p>}
        {client ? (
          <Button asChild size="sm"><Link to={vaultAdaptationUrl(prefix, itemId, client)}>Open in Ad Studio</Link></Button>
        ) : <Button disabled size="sm">Open in Ad Studio</Button>}
      </PopoverContent>
    </Popover>
  );
}
