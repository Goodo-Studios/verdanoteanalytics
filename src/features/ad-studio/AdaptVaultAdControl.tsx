import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useCreateBrief } from "@/hooks/useBriefsApi";
import { sectionById, sectionPath } from "@/lib/sections";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useBrandKitAccounts } from "./useBrandKit";
import { adaptationBriefText, loadVaultAdaptation, vaultAdaptationUrl } from "./vaultAdaptation";

const creativeSection = sectionById("creative")!;
const briefsPath = sectionPath(creativeSection, creativeSection.tabs.find((tab) => tab.page === "briefs"));

export function AdaptVaultAdControl({ itemId, prefix }: { itemId: string; prefix: string }) {
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState("");
  const [saving, setSaving] = useState(false);
  const [draftError, setDraftError] = useState("");
  const navigate = useNavigate();
  const { user } = useAuth();
  const createBrief = useCreateBrief();
  const { accounts, error, loading } = useBrandKitAccounts(open);
  const account = accounts.find((candidate) => candidate.account_id === client);

  async function makeDraft() {
    if (!account || saving) return;
    setSaving(true);
    setDraftError("");
    try {
      const draft = await loadVaultAdaptation(itemId, account);
      const created = await createBrief.mutateAsync({
        account_id: account.account_id,
        name: `${account.name} · ${draft.title}`,
        status: "draft",
        created_by: user?.id,
        vault_item_id: itemId,
        ad_studio_reference_ids: draft.refs.flatMap((ref) => ref.stored?.source === "library" ? [ref.stored.id] : []),
        content: { angle_goal: `Adapt ${draft.title} for ${account.name}.`, brief: adaptationBriefText(draft.brief) },
      });
      navigate(`${prefix}${briefsPath}?${new URLSearchParams({ account: account.account_id, brief: created.id })}`);
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : "Could not create the draft brief.");
    } finally {
      setSaving(false);
    }
  }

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
            disabled={loading || saving}
          >
            <option value="">{loading ? "Loading clients…" : "Choose a client"}</option>
            {accounts.map((account) => <option value={account.account_id} key={account.account_id}>{account.name}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">Could not load clients. Reopen the picker to retry.</p>}
        {account && !saving ? (
          <Button asChild size="sm"><Link to={vaultAdaptationUrl(prefix, itemId, client)}>Open in Ad Studio</Link></Button>
        ) : <Button disabled size="sm">Open in Ad Studio</Button>}
        <Button variant="outline" size="sm" disabled={!account || saving} onClick={() => void makeDraft()}>
          {saving ? "Preparing draft…" : "Make a brief first"}
        </Button>
        {draftError && <p className="text-sm text-destructive" role="alert">{draftError}</p>}
      </PopoverContent>
    </Popover>
  );
}
