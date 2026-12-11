/**
 * Ad Studio brand kits (table brand_kits, migration 20261219110001). One kit per ad account:
 * colors, fonts (files in the private brand-assets bucket), logo and button styles.
 * Staff only: the row rules refuse clients, so every call here runs with the staff session.
 */
import { db, unwrap, unwrapOne } from "@/features/dashboard/api";
import { loadBrandFont, type LoadedBrandFont } from "@/lib/brand-fonts";

export interface BrandColor {
  name: string;
  hex: string;
}

export interface BrandFont {
  family: string;
  role?: "display" | "body" | "other";
  weight: string;
  style: string;
  storage_path: string;
  file_name?: string;
}

export interface MissingBrandFont {
  family: string;
  weight: string;
  note?: string;
}

export type ButtonStyle = Record<string, string>;

export interface BrandKit {
  account_id: string;
  colors: BrandColor[];
  fonts: BrandFont[];
  missing_fonts: MissingBrandFont[];
  logo_path: string | null;
  buttons: Record<string, ButtonStyle>;
  source: "extractor" | "upload" | "manual";
  source_ref: string | null;
  updated_at?: string;
  updated_by?: string | null;
}

export interface BrandKitSummary {
  account_id: string;
  name: string;
}

const KIT_COLUMNS = "account_id, colors, fonts, missing_fonts, logo_path, buttons, source, source_ref, updated_at, updated_by";

export async function getBrandKit(accountId: string): Promise<BrandKit | null> {
  return unwrapOne(db.from("brand_kits").select<BrandKit[]>(KIT_COLUMNS).eq("account_id", accountId).maybeSingle());
}

/** Accounts that have a kit, by account name. */
export async function listBrandKitAccounts(): Promise<BrandKitSummary[]> {
  const kits = await unwrap(db.from("brand_kits").select<{ account_id: string }[]>("account_id"));
  if (kits.length === 0) return [];
  const accounts = await unwrap(
    db.from("ad_accounts").select<{ id: string; name: string }[]>("id, name").in("id", kits.map((k) => k.account_id)),
  );
  return accounts.map((a) => ({ account_id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Insert or replace the kit for its account. */
export async function saveBrandKit(kit: Omit<BrandKit, "updated_at" | "updated_by">): Promise<BrandKit> {
  const values = {
    account_id: kit.account_id,
    colors: kit.colors,
    fonts: kit.fonts,
    missing_fonts: kit.missing_fonts,
    logo_path: kit.logo_path,
    buttons: kit.buttons,
    source: kit.source,
    source_ref: kit.source_ref,
  };
  const existing = await getBrandKit(kit.account_id);
  const q = existing
    ? db.from("brand_kits").update<BrandKit[]>(values).eq("account_id", kit.account_id).select(KIT_COLUMNS)
    : db.from("brand_kits").insert<BrandKit[]>(values).select(KIT_COLUMNS);
  const rows = await unwrap(q);
  if (rows.length !== 1) throw new Error("The brand kit was not saved (no row came back).");
  return rows[0];
}

/**
 * The family name a kit font is registered under in the page. Prefixed with the client name so two
 * clients that both use, say, "Gilroy" from different files never share a face.
 */
export function registeredFamily(clientName: string, font: Pick<BrandFont, "family">): string {
  return `${clientName} ${font.family}`.replace(/["\\]/g, "").trim();
}

/** Families of a kit, display first, then body, then the rest, each once. */
export function kitFamilies(clientName: string, kit: Pick<BrandKit, "fonts">): string[] {
  const order = { display: 0, body: 1, other: 2 } as const;
  const sorted = [...kit.fonts].sort((a, b) => order[a.role ?? "other"] - order[b.role ?? "other"]);
  return [...new Set(sorted.map((f) => registeredFamily(clientName, f)))];
}

/** Load every font file of a kit. Failures are returned, not thrown, so one bad file does not block the rest. */
export async function loadKitFonts(
  clientName: string,
  kit: Pick<BrandKit, "fonts">,
): Promise<{ loaded: LoadedBrandFont[]; failed: { font: BrandFont; error: string }[] }> {
  const results = await Promise.allSettled(
    kit.fonts.map((f) => loadBrandFont(registeredFamily(clientName, f), f.storage_path, { weight: f.weight, style: f.style })),
  );
  const loaded: LoadedBrandFont[] = [];
  const failed: { font: BrandFont; error: string }[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") loaded.push(r.value);
    else failed.push({ font: kit.fonts[i], error: r.reason instanceof Error ? r.reason.message : String(r.reason) });
  });
  return { loaded, failed };
}
