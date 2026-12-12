/**
 * Ad Studio US-010 (per-client reference library) on the deployed staging site.
 *
 * Staff upload a small PNG to Bearaby's references on Settings > Brand and it appears with a
 * thumbnail; in Ad Studio with Bearaby picked, clicking its thumbnail adds it to the reference
 * images once. The image is deleted again at the end (also when a step fails), so the spec can run
 * again and leaves Bearaby's library as it was. The upload is described by Gemini on the server
 * (one cheap flash call); the spec does not depend on that answer.
 *
 * Needs the Bearaby kit imported on staging (act_staging_bearaby).
 */
import { test, expect, type Page } from "@playwright/test";
import { hasLogins, NEEDS_PASSWORD, storagePath, watchConsole } from "./support";

const ACCOUNT = "act_staging_bearaby";
// A 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function openReferences(page: Page) {
  await page.goto("/employee/settings");
  await page.getByRole("button", { name: "Brand", exact: true }).click();
  await page.getByTestId("brand-account-select").selectOption(ACCOUNT);
  const section = page.getByTestId("brand-references");
  await expect(section).toBeVisible({ timeout: 20_000 });
  await expect(section.getByText("Loading references…")).toHaveCount(0, { timeout: 20_000 });
  return section;
}

async function deleteIfPresent(page: Page, label: string) {
  const section = await openReferences(page);
  const del = section.getByRole("button", { name: `Delete ${label}` });
  if (await del.count()) {
    await del.click();
    await expect(section.getByLabel(`Label of ${label}`)).toHaveCount(0, { timeout: 20_000 });
  }
}

test.describe("staff: reference library", () => {
  test.use({ storageState: storagePath("employee") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("an uploaded reference appears, is added in Ad Studio once, and is deleted", async ({ page }) => {
    test.setTimeout(120_000);
    const problems = watchConsole(page);
    const stamp = Date.now();
    const label = `e2e ref ${stamp}`;
    try {
      // Upload on Settings > Brand.
      const section = await openReferences(page);
      await section.getByTestId("reference-input").setInputFiles({ name: `e2e-ref-${stamp}.png`, mimeType: "image/png", buffer: PNG });
      const item = section.getByTestId("reference-item").filter({ has: page.getByLabel(`Label of ${label}`) });
      await expect(item).toHaveCount(1, { timeout: 20_000 });
      const thumb = item.getByTestId("reference-thumb");
      await expect(thumb).toHaveAttribute("src", /\/storage\/v1\/object\/sign\/brand-assets\//, { timeout: 20_000 });
      await expect.poll(() => thumb.evaluate((img) => (img as HTMLImageElement).naturalWidth), { timeout: 20_000 }).toBeGreaterThan(0);

      // Ad Studio: the thumbnail adds it to the references, once.
      await page.goto("/employee/ad-studio");
      await page.getByTestId("ad-studio-client").selectOption({ label: "Bearaby" });
      await expect(page.getByTestId("ad-studio-brand")).toHaveAttribute("data-state", "loaded", { timeout: 30_000 });
      const add = page.getByRole("button", { name: `Add ${label}` });
      await expect(add).toBeVisible({ timeout: 20_000 });
      await add.click();
      const refs = page.getByTestId("ad-studio-ref").filter({ has: page.getByRole("img", { name: label }) });
      await expect(refs).toHaveCount(1, { timeout: 20_000 });
      await expect(refs.getByRole("img")).toHaveAttribute("src", /^data:image\/png;base64,/);
      const added = page.getByRole("button", { name: `${label} (added)` });
      await expect(added).toBeDisabled();
      await expect(refs).toHaveCount(1);
      expect(problems.problems()).toEqual([]);
    } finally {
      // Delete the image this run created, so Bearaby's library is left as it was.
      await deleteIfPresent(page, label);
    }
  });
});
