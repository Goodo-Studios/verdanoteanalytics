import type { Brief } from "@/hooks/useBriefsApi";
import { supabase } from "@/integrations/supabase/client";
import { libraryReferenceId, listReferences, signedReferenceUrls, signedVaultUrls, vaultImagePath, vaultReferenceId } from "@/lib/adStudioReferences";
import type { ReferenceImage } from "./engine/types";

export function reviewedBriefUrl(prefix: string, briefId: string): string {
  return `${prefix}/ad-studio?${new URLSearchParams({ brief: briefId })}`;
}

export function reviewedBriefText(content: Brief["content"]): string {
  return [content.angle_goal, content.brief]
    .filter((value): value is string => typeof value === "string" && !!value.trim())
    .map((value) => value.trim()).join("\n\n");
}

export async function loadReviewedReferences(
  vaultItemId: string,
  accountId: string,
  productIds: string[],
): Promise<ReferenceImage[]> {
  const [vault, products] = await Promise.all([
    supabase.from("inspiration_items").select("id, title, brand_name, file_path, thumbnail_path, thumbnail_url").eq("id", vaultItemId).maybeSingle(),
    listReferences(accountId, productIds),
  ]);
  if (vault.error) throw new Error("Could not load the saved references.");
  const row = vault.data;
  const path = row ? vaultImagePath(row) : null;
  if (!row || !path) throw new Error("The source Vault ad is unavailable.");

  const library = new Map(products.map((product) => [product.id, product]));
  const [vaultUrls, productUrls] = await Promise.all([
    signedVaultUrls([path]),
    signedReferenceUrls([...library.values()].map((product) => product.storage_path)),
  ]);
  if (!vaultUrls[path]) throw new Error("The Vault preview could not be loaded.");
  const refs: ReferenceImage[] = [{
    id: vaultReferenceId(row), name: row.title || row.brand_name || "Vault ad", dataUrl: vaultUrls[path],
    mimeType: "image/png", stored: { source: "vault", id: vaultItemId },
  }];
  for (const id of productIds) {
    const product = library.get(id);
    const dataUrl = product && productUrls[product.storage_path];
    if (product && dataUrl) refs.push({
      id: libraryReferenceId(product), name: product.label, dataUrl, mimeType: "image/png",
      stored: { source: "library", id },
    });
  }
  return refs;
}
