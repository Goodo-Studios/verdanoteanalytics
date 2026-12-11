/**
 * Ad Studio US-001: a client font in the private brand-assets bucket renders for staff on the
 * deployed staging site, under the CSP (font-src 'self' data:), and is refused to a client and to
 * a signed-out visitor.
 *
 * Needs the Bearaby Gilroy Bold file at act_staging_bearaby/fonts/Gilroy-Bold.otf in the staging
 * brand-assets bucket (put there by the Ad Studio brand kit import).
 */
import { test, expect, type Page } from "@playwright/test";
import { hasLogins, NEEDS_PASSWORD, storagePath, watchConsole } from "./support";

const FAMILY = "Bearaby Gilroy";
const PATH = "act_staging_bearaby/fonts/Gilroy-Bold.otf";

/** The Supabase address and public key the page itself uses, read from its first Supabase call. */
async function supabaseFromPage(page: Page, path: string) {
  const req = page.waitForRequest((r) => /\.supabase\.co\//.test(r.url()) && !!r.headers()["apikey"], { timeout: 30_000 });
  await page.goto(path);
  const r = await req;
  return { base: new URL(r.url()).origin, apikey: r.headers()["apikey"] };
}

/** Fetch the font from inside the page with the page's own session (or none). Returns the HTTP status. */
async function fetchFont(page: Page, base: string, apikey: string, withSession: boolean) {
  return page.evaluate(
    async ({ base, apikey, path, withSession }) => {
      const headers: Record<string, string> = { apikey };
      if (withSession) {
        const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"));
        const token = key ? JSON.parse(localStorage.getItem(key) || "{}").access_token : undefined;
        if (!token) return -1;
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`${base}/storage/v1/object/authenticated/brand-assets/${path}`, { headers });
      return res.status;
    },
    { base, apikey, path: PATH, withSession },
  );
}

test.describe("staff: brand font from private storage", () => {
  test.use({ storageState: storagePath("employee") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("the Bearaby font loads and document.fonts.check passes; signed out it is refused", async ({ page, request }) => {
    const problems = watchConsole(page);
    const { base, apikey } = await supabaseFromPage(
      page,
      `/employee/ad-studio/font-check?family=${encodeURIComponent(FAMILY)}&path=${encodeURIComponent(PATH)}&weight=700`,
    );
    const status = page.getByTestId("brand-font-status");
    await expect(status).toHaveAttribute("data-state", "loaded", { timeout: 30_000 });
    await expect(status).toHaveAttribute("data-check", "true");
    expect(await page.evaluate((f) => document.fonts.check(`700 16px "${f}"`), FAMILY)).toBe(true);
    // check() also passes for a family nobody registered, so prove the face is really there and in use:
    // a loaded FontFace with this family, and text that measures differently from the fallback.
    const proof = await page.evaluate((f) => {
      const faces = [...document.fonts].filter((ff) => ff.family.replace(/"/g, "") === f && ff.status === "loaded").length;
      const ctx = document.createElement("canvas").getContext("2d")!;
      const sample = "Sleep deeper tonight. 0123456789";
      ctx.font = `700 40px "${f}", monospace`;
      const brand = ctx.measureText(sample).width;
      ctx.font = "700 40px monospace";
      const fallback = ctx.measureText(sample).width;
      return { faces, brand, fallback };
    }, FAMILY);
    expect(proof.faces).toBeGreaterThan(0);
    expect(Math.abs(proof.brand - proof.fallback)).toBeGreaterThan(5);
    const computed = await page.getByTestId("brand-font-sample").evaluate((el) => getComputedStyle(el).fontFamily);
    expect(computed).toContain(FAMILY);
    // The same read works with the staff session, so the refusals below are about the role.
    expect(await fetchFont(page, base, apikey, true)).toBe(200);
    // Signed out: the same request with the public key and no session is refused.
    expect(await fetchFont(page, base, apikey, false)).not.toBe(200);
    const direct = await request.get(`${base}/storage/v1/object/public/brand-assets/${PATH}`);
    expect(direct.status()).not.toBe(200);
    expect(problems.problems()).toEqual([]);
  });
});

test.describe("client: no brand assets", () => {
  test.use({ storageState: storagePath("client") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("a client is sent away from the font check and cannot download the font", async ({ page }) => {
    const { base, apikey } = await supabaseFromPage(page, "/client/ad-studio/font-check");
    await expect(page).not.toHaveURL(/ad-studio/);
    const status = await fetchFont(page, base, apikey, true);
    expect(status).not.toBe(-1);
    expect(status).not.toBe(200);
  });
});
