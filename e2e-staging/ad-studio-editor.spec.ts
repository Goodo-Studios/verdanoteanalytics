/**
 * Ad Studio US-005 and US-006 on the deployed staging site.
 *
 * Staff open /ad-studio with no API key prompt, pick Bearaby, and the brand kit loads: a new
 * headline is in the Bearaby display font (document.fonts.check passes), Bearaby's colors are
 * swatches, and a 4:5 export is a 1080x1350 PNG whose pixels differ from the same ad exported
 * with the default font. A client is sent away.
 *
 * Needs the Bearaby kit imported on staging (scripts/import-brand-kit.mjs, account
 * act_staging_bearaby). Makes no Gemini call, so it costs nothing to run.
 */
import { test, expect, type Download, type Page } from "@playwright/test";
import fs from "node:fs";
import { hasLogins, NEEDS_PASSWORD, storagePath, watchConsole } from "./support";

const DISPLAY = "Bearaby Goudy";
const PRIMARY = "#003057";

async function pngInfo(download: Download) {
  const path = await download.path();
  const buf = fs.readFileSync(path);
  expect(buf.subarray(1, 4).toString("ascii")).toBe("PNG");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf };
}

async function exportPng(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ad-studio-export").click()]);
  return { name: download.suggestedFilename(), ...(await pngInfo(download)) };
}

test.describe("staff: Ad Studio with the Bearaby brand kit", () => {
  test.use({ storageState: storagePath("employee") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("the editor loads with no API key prompt", async ({ page }) => {
    const problems = watchConsole(page);
    await page.goto("/employee/ad-studio");
    await expect(page.getByRole("heading", { name: "Ad Studio", level: 1 })).toBeVisible();
    await expect(page.getByTestId("ad-canvas")).toBeVisible();
    await expect(page.getByText(/api key/i)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Ad Studio", exact: true })).toBeVisible();
    expect(problems.problems()).toEqual([]);
  });

  test("picking Bearaby loads its fonts and colors, and exports in its font", async ({ page }) => {
    test.setTimeout(90_000);
    const problems = watchConsole(page);
    await page.goto("/employee/ad-studio");
    const picker = page.getByTestId("ad-studio-client");
    await expect(picker.locator("option", { hasText: "Bearaby" })).toHaveCount(1, { timeout: 20_000 });
    await picker.selectOption({ label: "Bearaby" });
    await expect(page.getByTestId("ad-studio-brand")).toHaveAttribute("data-state", "loaded", { timeout: 30_000 });
    // Gilroy 800 has no file: the page says so instead of substituting.
    await expect(page.getByTestId("ad-studio-missing-fonts")).toContainText("Gilroy 800");

    // A new headline starts in the Bearaby display font, and the face really loaded.
    await page.getByTestId("ad-studio-add-text").click();
    const text = page.locator("[data-testid=ad-canvas] [data-layer-id] text").first();
    await expect(text).toBeVisible();
    const family = await text.evaluate((el) => getComputedStyle(el).fontFamily);
    expect(family).toContain(DISPLAY);
    expect(await page.evaluate((f) => document.fonts.check(`700 16px "${f}"`), DISPLAY)).toBe(true);
    expect(
      await page.evaluate((f) => [...document.fonts].some((ff) => ff.family.replace(/"/g, "") === f && ff.status === "loaded"), DISPLAY),
    ).toBe(true);

    // The font menu lists the Bearaby families first.
    const options = await page.getByTestId("ad-studio-font").locator("option").allTextContents();
    expect(options[0]).toBe(DISPLAY);
    expect(options).toContain("Bearaby Gilroy");

    // Brand colors are offered as swatches.
    const swatches = await page.getByTestId("brand-swatch").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.hex));
    expect(swatches).toContain(PRIMARY);

    // 4:5 export in the brand font, then the same ad in the default font: same size, different pixels.
    await page.getByTestId("ad-aspect-4x5").click();
    await expect(page.getByTestId("ad-canvas")).toHaveAttribute("data-aspect", "4:5");
    const brandExport = await exportPng(page);
    expect(brandExport.name).toMatch(/4x5\.png$/);
    expect([brandExport.width, brandExport.height]).toEqual([1080, 1350]);
    await page.getByTestId("ad-studio-font").selectOption({ label: "Inter (default)" });
    const fallbackExport = await exportPng(page);
    expect([fallbackExport.width, fallbackExport.height]).toEqual([1080, 1350]);
    expect(Buffer.compare(brandExport.bytes, fallbackExport.bytes)).not.toBe(0);
    expect(problems.problems()).toEqual([]);
  });
});

test.describe("client: no Ad Studio", () => {
  test.use({ storageState: storagePath("client") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("a client is sent away from /ad-studio and has no menu item", async ({ page }) => {
    await page.goto("/client/ad-studio");
    await expect(page).not.toHaveURL(/ad-studio/);
    await expect(page.getByRole("link", { name: "Ad Studio", exact: true })).toHaveCount(0);
  });
});
