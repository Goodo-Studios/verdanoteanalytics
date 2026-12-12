/**
 * Client brand fonts for Ad Studio.
 *
 * Font files live in the private brand-assets bucket (migration 20261219100001), readable by staff
 * only. The CSP in vercel.json keeps font-src to 'self' data:, so a font is never loaded by URL:
 * the bytes are downloaded with the signed-in staff member's own session (connect-src to Supabase)
 * and registered with new FontFace(family, arrayBuffer), which makes no network request.
 */
import { supabase } from "@/integrations/supabase/client";

export const BRAND_ASSETS_BUCKET = "brand-assets";

export interface BrandFontDescriptors {
  weight?: string;
  style?: string;
  stretch?: string;
  display?: FontDisplay;
}

export interface LoadedBrandFont {
  family: string;
  storagePath: string;
  face: FontFace;
  weight: string;
  style: string;
  /** The file bytes, kept so an export can embed the face (an SVG in <img> cannot fetch fonts). */
  data: ArrayBuffer;
}

/** What loadBrandFont needs from the outside, so it can be tested without a browser or Supabase. */
export interface BrandFontDeps {
  download: (path: string) => Promise<ArrayBuffer>;
  createFace: (family: string, data: ArrayBuffer, descriptors: FontFaceDescriptors) => FontFace;
  addFace: (face: FontFace) => void;
}

async function downloadFromBrandAssets(path: string): Promise<ArrayBuffer> {
  const { data, error } = await supabase.storage.from(BRAND_ASSETS_BUCKET).download(path);
  if (error || !data) {
    throw new Error(`Could not read the font file ${path}: ${error?.message ?? "no data"}`);
  }
  return data.arrayBuffer();
}

const browserDeps = (): BrandFontDeps => ({
  download: downloadFromBrandAssets,
  createFace: (family, data, descriptors) => new FontFace(family, data, descriptors),
  addFace: (face) => {
    document.fonts.add(face);
  },
});

// One load per family + weight + style + file, shared by every caller.
const cache = new Map<string, Promise<LoadedBrandFont>>();

export function brandFontKey(family: string, storagePath: string, d: BrandFontDescriptors = {}): string {
  return [family, d.weight ?? "400", d.style ?? "normal", storagePath].join("|");
}

/**
 * Download a brand font from the private bucket and register it for the page.
 * Resolves once the face is loaded, so document.fonts.check passes right after.
 */
export function loadBrandFont(
  family: string,
  storagePath: string,
  descriptors: BrandFontDescriptors = {},
  deps: BrandFontDeps = browserDeps(),
): Promise<LoadedBrandFont> {
  const key = brandFontKey(family, storagePath, descriptors);
  const existing = cache.get(key);
  if (existing) return existing;

  const run = (async () => {
    const data = await deps.download(storagePath);
    // FontFace may take ownership of the buffer, so it gets its own copy.
    const face = deps.createFace(family, data.slice(0), {
      weight: descriptors.weight ?? "400",
      style: descriptors.style ?? "normal",
      ...(descriptors.stretch ? { stretch: descriptors.stretch } : {}),
      display: descriptors.display ?? "block",
    });
    await face.load();
    deps.addFace(face);
    return { family, storagePath, face, weight: descriptors.weight ?? "400", style: descriptors.style ?? "normal", data };
  })();
  cache.set(key, run);
  // A failed load can be retried.
  run.catch(() => cache.delete(key));
  return run;
}

/** Every face loaded so far for these families (for embedding in an export). */
export async function loadedFacesFor(families: Iterable<string>): Promise<LoadedBrandFont[]> {
  const wanted = new Set(families);
  const settled = await Promise.allSettled([...cache.values()]);
  return settled.flatMap((r) => (r.status === "fulfilled" && wanted.has(r.value.family) ? [r.value] : []));
}

/** Test hook: forget every cached load. */
export function clearBrandFontCache(): void {
  cache.clear();
}
