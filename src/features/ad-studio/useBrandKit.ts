/**
 * The picked client's brand kit: loads the kit, registers every font file, and builds the
 * BrandContext the editor uses (font menu, swatches, brief line).
 */
import { useEffect, useState } from "react";
import { getBrandKit, listBrandKitAccounts, loadKitFonts, type BrandFont, type BrandKitSummary } from "@/lib/brandKits";
import { brandContext, type BrandContext } from "./brandBrief";

export function useBrandKitAccounts(enabled = true) {
  const [accounts, setAccounts] = useState<BrandKitSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    listBrandKitAccounts()
      .then((a) => !cancelled && setAccounts(a))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return { accounts, error, loading };
}

export interface BrandKitState {
  brand: BrandContext | null;
  loading: boolean;
  error: string | null;
  failedFonts: { font: BrandFont; error: string }[];
}

export function useBrandKit(account: BrandKitSummary | null): BrandKitState {
  const [state, setState] = useState<BrandKitState>({ brand: null, loading: false, error: null, failedFonts: [] });
  useEffect(() => {
    if (!account) {
      setState({ brand: null, loading: false, error: null, failedFonts: [] });
      return;
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    (async () => {
      const kit = await getBrandKit(account.account_id);
      if (!kit) throw new Error(`${account.name} has no brand kit.`);
      const { failed } = await loadKitFonts(account.name, kit);
      return { brand: brandContext(account.account_id, account.name, kit), failed };
    })()
      .then(({ brand, failed }) => !cancelled && setState({ brand, loading: false, error: null, failedFonts: failed }))
      .catch((e: unknown) => !cancelled && setState({ brand: null, loading: false, error: e instanceof Error ? e.message : String(e), failedFonts: [] }));
    return () => {
      cancelled = true;
    };
  }, [account]);
  return state;
}
