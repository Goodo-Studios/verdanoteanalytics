/**
 * Ad Studio US-012 (use a Vault ad as a reference) on the deployed staging site.
 *
 * Staging has no Vault items, so the spec makes one first through the app's own capture path: the
 * Vault library's Add dialog, Upload File tab, with a tiny png (useVaultCapture uploads it to
 * inspiration-media and vault-save creates the row; the item id is read from vault-save's answer).
 * Then in Ad Studio, with Bearaby picked, it opens "Add from Vault", adds that item and sees it in
 * the reference images once. Finally it deletes the item it made from the Vault library, even when
 * a step failed. Nothing is generated, so Gemini is not called; vault-save starts the image
 * analysis of the new item on the server, which is fine for a 1x1 picture.
 *
 * The Vault is staff only and keyed by user: the employee login saves and sees its own items, no
 * workspace is needed (Verdanote has no Vault workspaces).
 */
import { test, expect, type Page } from "@playwright/test";
import { hasLogins, NEEDS_PASSWORD, storagePath, watchConsole } from "./support";

/** A 1x1 png. */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function saveToVault(page: Page): Promise<string> {
  await page.goto("/employee/ad-library");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("tab", { name: /Upload File/ }).click();
  const saved = page.waitForResponse((r) => r.url().includes("/functions/v1/vault-save") && r.request().method() === "POST", { timeout: 60_000 });
  await page.locator('input[type="file"][accept="video/*,image/*"]').setInputFiles({
    name: `us012-e2e-${Date.now()}.png`,
    mimeType: "image/png",
    buffer: PNG_1X1,
  });
  const res = await saved;
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { item_id?: string };
  expect(body.item_id).toMatch(/^[0-9a-f-]{36}$/);
  return body.item_id!;
}

async function deleteFromVault(page: Page, itemId: string) {
  await page.goto("/employee/ad-library");
  const link = page.locator(`a[href$="/ad-library/${itemId}"]`).first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  const card = link.locator("xpath=..");
  await card.hover();
  await card.getByRole("button", { name: "Card actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await expect(page.locator(`a[href$="/ad-library/${itemId}"]`)).toHaveCount(0, { timeout: 20_000 });
}

test.describe("staff: a Vault item as a reference", () => {
  test.use({ storageState: storagePath("employee") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("an item saved to the Vault can be added once from Add from Vault", async ({ page }) => {
    test.setTimeout(180_000);
    const problems = watchConsole(page);
    const itemId = await saveToVault(page);

    try {
      await page.goto("/employee/ad-studio");
      await page.getByTestId("ad-studio-client").selectOption({ label: "Bearaby" });
      await expect(page.getByTestId("ad-studio-brand")).toHaveAttribute("data-state", "loaded", { timeout: 30_000 });

      await page.getByTestId("ad-studio-add-from-vault").click();
      const picker = page.getByTestId("vault-picker");
      await expect(picker).toBeVisible();
      const card = picker.locator(`[data-testid="vault-picker-item"][data-id="${itemId}"]`);
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(card).toBeEnabled();
      await expect(card.locator("img")).toHaveAttribute("src", /\/storage\/v1\/object\/sign\/inspiration-media\//, { timeout: 20_000 });

      const refs = page.getByTestId("ad-studio-ref");
      const before = await refs.count();
      await card.click();
      const added = page.locator(`[data-testid="ad-studio-ref"][data-id="vault-${itemId}"]`);
      await expect(added).toHaveCount(1, { timeout: 20_000 });
      await expect(added.locator("img")).toHaveAttribute("src", /^data:image\/png;base64,/);
      await expect(refs).toHaveCount(before + 1);

      // A second click adds nothing: the item is marked added and disabled.
      await expect(card).toHaveAttribute("aria-pressed", "true");
      await expect(card).toBeDisabled();
      await card.click({ force: true });
      await expect(added).toHaveCount(1);
      await expect(refs).toHaveCount(before + 1);
      expect(problems.problems()).toEqual([]);
    } finally {
      await page.keyboard.press("Escape").catch(() => {});
      await deleteFromVault(page, itemId);
    }
  });
});
