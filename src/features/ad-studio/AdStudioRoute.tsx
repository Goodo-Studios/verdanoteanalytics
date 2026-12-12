/**
 * The /ad-studio route: the editor, the picked client's export history, and the usage summary
 * (US-008). An export with a client picked is downloaded and also saved to the client's history.
 */
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useBriefById } from "@/hooks/useBriefsApi";
import { toast } from "sonner";
import { listExports, loadUsage, periodStarts, saveExport, type ExportWithUrl, type UsageRow } from "@/lib/adStudioHistory";
import AdStudioPage, { type ExportedAd } from "./AdStudioPage";
import type { BrandContext } from "./brandBrief";

export default function AdStudioRoute() {
  const [search, setSearch] = useSearchParams();
  const briefId = search.get("brief");
  const { data: reviewedBrief, isPending: loadingBrief } = useBriefById(briefId);
  const vaultItemId = briefId ? reviewedBrief?.vault_item_id : search.get("vault");
  const accountId = briefId ? reviewedBrief?.account_id : search.get("client");
  const adaptation = vaultItemId && accountId ? { vaultItemId, accountId } : null;
  const [client, setClient] = useState<{ accountId: string; name: string } | null>(null);
  const [refresh, setRefresh] = useState(0);

  const onExported = useCallback(async (ad: ExportedAd, brand: BrandContext | null) => {
    if (!brand) return;
    try {
      await saveExport({ accountId: brand.accountId, blob: ad.blob, aspect: ad.aspect, width: ad.width, height: ad.height });
      setRefresh((n) => n + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const onClientChange = useCallback((c: { accountId: string; name: string } | null) => setClient(c), []);

  if (briefId && !adaptation) {
    return (
      <div className="p-6 space-y-2">
        <p role={loadingBrief ? "status" : "alert"}>{loadingBrief ? "Loading the saved brief…" : "This brief or its Vault source is unavailable."}</p>
        {!loadingBrief && <Button variant="outline" onClick={() => setSearch({})}>Open Ad Studio</Button>}
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <AdStudioPage
        key={briefId ?? (adaptation ? `${vaultItemId}:${accountId}` : "editor")}
        onExported={onExported}
        onClientChange={onClientChange}
        adaptation={adaptation}
        reviewedBrief={briefId ? reviewedBrief ?? null : null}
        onAdaptationClientChange={(clientId) => setSearch(clientId && vaultItemId ? { vault: vaultItemId, client: clientId } : {})}
      />
      <div className="mx-auto grid max-w-[1400px] gap-4 px-4 md:px-6 xl:grid-cols-2">
        <ExportHistory client={client} refresh={refresh} />
        <UsageSummary refresh={refresh} />
      </div>
    </div>
  );
}

function ExportHistory({ client, refresh }: { client: { accountId: string; name: string } | null; refresh: number }) {
  const [rows, setRows] = useState<ExportWithUrl[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!client) {
      setRows(null);
      return;
    }
    let cancelled = false;
    setError(null);
    listExports(client.accountId)
      .then((r) => !cancelled && setRows(r))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [client, refresh]);

  return (
    <section className="rounded-md border p-4" data-testid="ad-studio-history">
      <h2 className="mb-2 text-sm font-semibold">Export history{client ? `: ${client.name}` : ""}</h2>
      {!client && <p className="text-sm text-muted-foreground">Pick a client to see its past exports.</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {client && rows && rows.length === 0 && <p className="text-sm text-muted-foreground">No exports yet.</p>}
      {rows && rows.length > 0 && (
        <ul className="divide-y text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2" data-testid="ad-studio-history-row" data-id={r.id}>
              <span>
                {new Date(r.created_at).toLocaleString()} <span className="text-muted-foreground">· {r.aspect_ratio} · {r.width}x{r.height}</span>
              </span>
              {r.url ? (
                <a className="text-sky-700 underline" href={r.url} download>
                  Download
                </a>
              ) : (
                <span className="text-muted-foreground">No link</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function UsageSummary({ refresh }: { refresh: number }) {
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<"week" | "month">("week");
  useEffect(() => {
    let cancelled = false;
    loadUsage(3)
      .then((r) => !cancelled && setRows(r))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const current = periodStarts()[period];
  const shown = (rows ?? []).filter((r) => r.period === period);
  const starts = [...new Set(shown.map((r) => r.period_start))].sort().reverse();

  return (
    <section className="rounded-md border p-4" data-testid="ad-studio-usage">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Usage by client</h2>
        <div className="flex gap-1 text-xs">
          {(["week", "month"] as const).map((p) => (
            <button
              key={p}
              type="button"
              className={`rounded-full border px-3 py-1 ${period === p ? "bg-accent font-medium" : ""}`}
              onClick={() => setPeriod(p)}
              data-testid={`ad-studio-usage-${p}`}
            >
              {p === "week" ? "Weekly" : "Monthly"}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {rows && shown.length === 0 && <p className="text-sm text-muted-foreground">No generations or exports yet.</p>}
      {starts.map((start) => (
        <div key={start} className="mb-3">
          <p className="text-xs text-muted-foreground">
            {period === "week" ? "Week of" : "Month of"} {start}
            {start === current ? " (current)" : ""}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 font-normal">Client</th>
                <th className="py-1 text-right font-normal">Generations</th>
                <th className="py-1 text-right font-normal">Exports</th>
              </tr>
            </thead>
            <tbody>
              {shown
                .filter((r) => r.period_start === start)
                .map((r) => (
                  <tr key={`${r.account_id}-${start}`} data-testid="ad-studio-usage-row" data-account={r.account_id} data-start={start} data-current={start === current ? "true" : "false"}>
                    <td className="py-1">{r.account_name}</td>
                    <td className="py-1 text-right" data-col="generations">{r.generations}</td>
                    <td className="py-1 text-right" data-col="exports">{r.exports}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
