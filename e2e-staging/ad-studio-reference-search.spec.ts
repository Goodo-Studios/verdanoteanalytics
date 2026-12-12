/**
 * Ad Studio US-011 (find references by typing a sentence) on the deployed staging site.
 *
 * Staff open Ad Studio, pick Bearaby, type "weighted blanket on a bed" in the search box and get
 * at least one Library result (Bearaby has 52 described product images on staging, indexed for
 * search). Clicking the first result adds it to the reference images once, and the result then
 * shows as added. Nothing is saved, so the spec can run again and leaves staging as it was. Each
 * search makes one small embedding call on the server.
 *
 * Needs the Bearaby references described and indexed on staging (act_staging_bearaby); run
 * "Describe missing" in Settings, Brand, once after deploying US-011.
 */
import { test, expect } from "@playwright/test";
import { hasLogins, NEEDS_PASSWORD, storagePath, watchConsole } from "./support";

test.describe("staff: reference search", () => {
  test.use({ storageState: storagePath("employee") });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("typing a sentence finds a Bearaby library image, and a click adds it once", async ({ page }) => {
    test.setTimeout(90_000);
    const problems = watchConsole(page);

    await page.goto("/employee/ad-studio");
    await page.getByTestId("ad-studio-client").selectOption({ label: "Bearaby" });
    await expect(page.getByTestId("ad-studio-brand")).toHaveAttribute("data-state", "loaded", { timeout: 30_000 });

    const box = page.getByLabel("Find references");
    await expect(box).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel("Also search the Vault")).not.toBeChecked();
    await box.fill("weighted blanket on a bed");
    await box.press("Enter");

    const results = page.getByTestId("ad-studio-search-result").and(page.locator('[data-source="library"]'));
    await expect(results.first()).toBeVisible({ timeout: 30_000 });
    expect(await results.count()).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId("ad-studio-search-error")).toHaveCount(0);
    await expect(page.getByTestId("ad-studio-search-empty")).toHaveCount(0);

    // The first result's name comes from its button: "Add <label> from Library".
    const first = results.first();
    const label = (await first.getAttribute("aria-label")) ?? "";
    expect(label).toMatch(/^Add .+ from Library$/);
    const name = label.replace(/^Add /, "").replace(/ from Library$/, "");
    await expect(first.locator("img")).toHaveAttribute("src", /\/storage\/v1\/object\/sign\/brand-assets\//, { timeout: 20_000 });

    const refs = page.getByTestId("ad-studio-ref");
    const before = await refs.count();
    await first.click();
    const added = refs.filter({ has: page.getByRole("img", { name, exact: true }) });
    await expect(added).toHaveCount(1, { timeout: 20_000 });
    await expect(added.getByRole("img")).toHaveAttribute("src", /^data:image\/(png|jpeg|webp);base64,/);
    await expect(refs).toHaveCount(before + 1);

    // A second click adds nothing: the result is marked added and disabled.
    const again = page.getByRole("button", { name: `${name} from Library (added)`, exact: true });
    await expect(again).toBeDisabled();
    await again.click({ force: true });
    await expect(refs).toHaveCount(before + 1);
    await expect(added).toHaveCount(1);
    expect(problems.problems()).toEqual([]);
  });
});
