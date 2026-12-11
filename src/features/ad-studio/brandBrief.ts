/**
 * What the picked client's brand kit adds to the editor: the families to offer first, the colors
 * to show as swatches, and a brand line appended to the generation brief (US-006).
 */
import { kitFamilies, registeredFamily, type BrandKit } from "@/lib/brandKits";
import { DEFAULT_FONT_STACK } from "./engine/types";

export interface BrandContext {
  accountId: string;
  clientName: string;
  kit: BrandKit;
  /** Registered families, display first. */
  families: string[];
  /** Family for headlines (display font, else body). */
  headlineFamily: string;
  /** Family for other text (body font, else display). */
  bodyFamily: string;
}

export function brandContext(accountId: string, clientName: string, kit: BrandKit): BrandContext {
  const families = kitFamilies(clientName, kit);
  const display = kit.fonts.find((f) => f.role === "display");
  const body = kit.fonts.find((f) => f.role === "body");
  const headlineFamily = display ? registeredFamily(clientName, display) : body ? registeredFamily(clientName, body) : families[0] ?? "";
  const bodyFamily = body ? registeredFamily(clientName, body) : headlineFamily;
  return { accountId, clientName, kit, families, headlineFamily, bodyFamily };
}

/** Font menu: the client's families first, then the default stack. */
export function fontMenu(brand: BrandContext | null): { label: string; value: string }[] {
  const brandItems = (brand?.families ?? []).map((f) => ({ label: f, value: f }));
  return [...brandItems, { label: "Inter (default)", value: DEFAULT_FONT_STACK }];
}

/** CSS font-family value for a chosen family name: brand families are quoted and fall back to the stack. */
export function cssFontFamily(family: string): string {
  if (!family || family === DEFAULT_FONT_STACK) return DEFAULT_FONT_STACK;
  return `"${family}", ${DEFAULT_FONT_STACK}`;
}

/**
 * The brand line added to the generation brief: colors by name and hex, and the brand's font
 * families by their real names (without the client prefix used inside the page).
 */
export function brandBriefLine(brand: BrandContext | null): string {
  if (!brand) return "";
  const colors = brand.kit.colors.slice(0, 8).map((c) => `${c.name} ${c.hex}`).join(", ");
  const display = brand.kit.fonts.find((f) => f.role === "display")?.family;
  const body = brand.kit.fonts.find((f) => f.role === "body")?.family;
  const fonts = [display && `headlines in ${display}`, body && `body text in ${body}`].filter(Boolean).join(", ");
  const parts = [`Brand: ${brand.clientName}.`];
  if (colors) parts.push(`Use the brand colors: ${colors}.`);
  if (fonts) parts.push(`Typography: ${fonts}.`);
  return parts.join(" ");
}

export function withBrandBrief(brief: string, brand: BrandContext | null): string {
  const line = brandBriefLine(brand);
  return line ? `${brief.trim()}\n\n${line}`.trim() : brief.trim();
}
