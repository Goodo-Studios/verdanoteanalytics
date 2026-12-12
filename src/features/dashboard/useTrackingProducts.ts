import { useEffect, useState } from "react";
import { loadClientProducts, saveClientProduct } from "./inventoryApi";
import type { ClientProduct } from "./inventoryModel";
import { useTrackingError } from "./useTrackingError";

export function useTrackingProducts(clientSlug: string) {
  const [products, setProducts] = useState<ClientProduct[] | null>(null);
  const [error, setError] = useTrackingError(clientSlug || "all clients");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    loadClientProducts(clientSlug).then(
      (rows) => { if (current) setProducts(rows); },
      () => { if (current) setError("Could not load the client product list."); },
    );
    return () => { current = false; };
  }, [clientSlug, attempt, setError]);

  async function save(id: string | null, name: string, active: boolean) {
    if (!clientSlug || busy || !name.trim()) return false;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveClientProduct(id, clientSlug, name.trim(), active);
      setProducts((rows) => [...(rows ?? []).filter((item) => item.id !== saved.id), saved]);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the product.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { products, error, busy, save, reload: () => { setError(null); retry((n) => n + 1); } };
}
