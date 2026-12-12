/**
 * Ad Studio US-007 (Brand section in settings) and US-008 (export history and usage) on the
 * deployed staging site.
 *
 * Needs the Bearaby kit imported on staging (act_staging_bearaby). The font upload uses the
 * open-licensed Instrument Sans file from public/fonts and removes it again at the end, so the
 * Bearaby kit is left as it was. Makes no Gemini call.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { hasLogins, NEEDS_PASSWORD, storagePath, watchConsole } from "./support";

const ACCOUNT = "act_staging_bearaby";
const OPEN_FONT = "public/fonts/instrument-sans-latin.woff2";

async function openBrandTab(page: Page) {
  await page.goto("/employee/settings");
  await page.getByRole("button", { name: "Brand", exact: true }).click();
  await page.getByTestId("brand-account-select").selectOption(ACCOUNT);
  await expect(page.getByTestId("brand-settings")).toBeVisible({ timeout: 20_000 });
}

test.describe("staff: Brand section in settings", () => {
  test.use({ storageState: storagePath("employee") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("each Bearaby font preview renders in its own font, with colors, logo and buttons", async ({ page }) => {
    const problems = watchConsole(page);
    await openBrandTab(page);
    const previews = page.getByTestId("brand-font-preview");
    await expect(previews).toHaveCount(6, { timeout: 20_000 });
    for (let i = 0; i < 6; i++) {
      const p = previews.nth(i);
      await expect(p).toHaveAttribute("data-state", "loaded", { timeout: 20_000 });
      const family = (await p.getAttribute("data-family"))!;
      expect(await p.evaluate((el) => getComputedStyle(el).fontFamily)).toContain(family);
      expect(await page.evaluate((f) => [...document.fonts].some((ff) => ff.family.replace(/"/g, "") === f && ff.status === "loaded"), family)).toBe(true);
    }
    expect(await page.getByTestId("brand-color").count()).toBeGreaterThanOrEqual(5);
    await expect(page.getByTestId("brand-logo")).toBeVisible();
    expect(await page.getByTestId("brand-button").count()).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId("brand-missing-fonts")).toContainText("Gilroy 800");
    expect(problems.problems()).toEqual([]);
  });

  test("a woff2 upload appears and renders; a wrong file type is refused", async ({ page }) => {
    await openBrandTab(page);
    await expect(page.getByTestId("brand-font-preview")).toHaveCount(6, { timeout: 20_000 });

    // A file that is not a font is refused with a clear message, and nothing is added.
    await page.getByTestId("brand-font-input").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71]) });
    await expect(page.getByTestId("brand-settings-problem")).toContainText("photo.png is not a font file");
    await expect(page.getByTestId("brand-font-preview")).toHaveCount(6);

    // A woff2 is added and renders in its own font.
    await page.getByTestId("brand-font-input").setInputFiles({ name: "Instrument-Regular.woff2", mimeType: "font/woff2", buffer: fs.readFileSync(OPEN_FONT) });
    const added = page.locator('[data-testid="brand-font-preview"][data-family="Bearaby Instrument"]');
    await expect(added).toHaveCount(1, { timeout: 20_000 });
    await expect(added).toHaveAttribute("data-state", "loaded", { timeout: 20_000 });
    expect(await added.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Bearaby Instrument");

    // Remove it again so the Bearaby kit is left as it was.
    await page.getByRole("button", { name: "Remove Instrument 400" }).click();
    await expect(page.getByTestId("brand-font-preview")).toHaveCount(6, { timeout: 20_000 });
  });
});

test.describe("client: no Brand section", () => {
  test.use({ storageState: storagePath("client") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("a client's settings have no Brand tab", async ({ page }) => {
    await page.goto("/client/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Brand", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("brand-settings")).toHaveCount(0);
  });
});

test.describe("staff: export history and usage", () => {
  test.use({ storageState: storagePath("employee") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("an export for Bearaby is first in its history and counted this week", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/employee/ad-studio");
    await page.getByTestId("ad-studio-client").selectOption({ label: "Bearaby" });
    await expect(page.getByTestId("ad-studio-brand")).toHaveAttribute("data-state", "loaded", { timeout: 30_000 });
    const history = page.getByTestId("ad-studio-history");
    await expect(history).toContainText("Export history: Bearaby", { timeout: 20_000 });
    // Wait until the history has loaded (rows, or the empty note) before reading it.
    const rows = history.getByTestId("ad-studio-history-row");
    await expect(rows.first().or(history.getByText("No exports yet."))).toBeVisible({ timeout: 20_000 });
    const firstBefore = (await rows.count()) ? await rows.first().getAttribute("data-id") : null;

    const usage = page.getByTestId("ad-studio-usage");
    await expect(usage.getByTestId("ad-studio-usage-row").first().or(usage.getByText("No generations or exports yet."))).toBeVisible({ timeout: 20_000 });
    const usageRow = page.locator(`[data-testid="ad-studio-usage-row"][data-account="${ACCOUNT}"][data-current="true"]`);
    const exportsBefore = (await usageRow.count()) ? Number(await usageRow.locator('[data-col="exports"]').textContent()) : 0;

    await page.getByTestId("ad-studio-add-text").click();
    await page.getByTestId("ad-aspect-4x5").click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ad-studio-export").click()]);
    expect(download.suggestedFilename()).toMatch(/4x5\.png$/);
    await expect(page.getByTestId("ad-studio-status")).toContainText("saved it to Bearaby's history", { timeout: 20_000 });

    // Newest first: the new export is the first row, with a download link.
    const first = history.getByTestId("ad-studio-history-row").first();
    await expect.poll(async () => first.getAttribute("data-id"), { timeout: 20_000 }).not.toBe(firstBefore);
    await expect(first).toContainText("4:5 · 1080x1350");
    await expect(first.getByRole("link", { name: "Download" })).toHaveAttribute("href", /\/storage\/v1\/object\/sign\/brand-assets\//);

    // This week's count for Bearaby went up by one export; no dollar figures anywhere.
    await expect(usageRow.locator('[data-col="exports"]')).toHaveText(String(exportsBefore + 1), { timeout: 20_000 });
    await expect(page.getByTestId("ad-studio-usage")).not.toContainText("$");
    await page.getByTestId("ad-studio-usage-month").click();
    await expect(usageRow.first()).toBeVisible();
  });
});
