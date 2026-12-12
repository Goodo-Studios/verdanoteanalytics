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

// A generated ad as Gemini returns it: one layered SVG with its own class styles. Served from a
// stub, so this test makes no Gemini call.
const CANNED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1350" width="1080" height="1350">
<defs><style>.hl{font-family:Georgia,serif;font-size:96px;fill:#003057}.sub{font-size:32px;fill:#003057}</style><text id="headline-text" font-size="20" font-family="'Goudy Bookletter 1911', Georgia, serif">Sleep deeper tonight</text></defs>
<g id="layer-background" data-name="Background"><rect width="1080" height="1350" fill="#F8F5F2"/></g>
<g id="layer-copy" data-name="Hero Typography"><g transform="translate(80 300) scale(4)"><use href="#headline-text"/></g><text class="sub" x="80" y="380" font-size="21">Hand-knit organic cotton</text></g>
<g id="layer-cta" data-name="CTA"><rect x="80" y="1100" width="420" height="100" rx="50" fill="#003057"/><text x="290" y="1162" text-anchor="middle" font-size="36" fill="#ffffff">Shop the Napper</text></g>
</svg>`;

test.describe("staff: a generated vector ad on the canvas", () => {
  test.use({ storageState: storagePath("employee"), viewport: { width: 1280, height: 900 } });
  test.skip(!hasLogins, NEEDS_PASSWORD);

  test("draws in an svg, in the Bearaby fonts by size, inside its column", async ({ page }) => {
    const problems = watchConsole(page);
    await page.route("**/functions/v1/ad-studio-generate", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: CANNED_SVG }] } }] }) }),
    );
    await page.goto("/employee/ad-studio");
    await page.getByTestId("ad-studio-client").selectOption({ label: "Bearaby" });
    await expect(page.getByTestId("ad-studio-brand")).toHaveAttribute("data-state", "loaded", { timeout: 30_000 });
    await page.getByTestId("ad-aspect-4x5").click();
    await page.getByTestId("ad-studio-generate").click();
    await expect(page.getByTestId("ad-studio-status")).toContainText("layers", { timeout: 30_000 });

    // A real svg with the layers in it (an svg root is what makes shapes and images draw).
    const svg = page.locator("[data-testid=ad-canvas-svg] svg");
    await expect(svg).toHaveCount(1);
    await expect(svg.locator("[data-layer-id]")).toHaveCount(3);
    // At 1280px the canvas still gets a usable width (4:5 at 400px or more).
    const box = (await svg.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(400);
    expect(box.height).toBeGreaterThanOrEqual(500);

    // Headline-size text in the display font, smaller copy in the body font.
    const fontOf = (t: string) => page.locator("[data-testid=ad-canvas-svg] [data-layer-id] text", { hasText: t }).evaluate((el) => getComputedStyle(el).fontFamily);
    expect(await fontOf("Sleep deeper tonight")).toContain("Bearaby Goudy");
    expect(await fontOf("Hand-knit organic cotton")).toContain("Bearaby Gilroy");
    expect(await fontOf("Shop the Napper")).toContain("Bearaby Gilroy");

    // The model's class rules stay inside the canvas: nothing on the page picks up .hl.
    expect(await page.evaluate(() => document.querySelectorAll("style").length > 0 && [...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => r.cssText.startsWith(".hl")); } catch { return false; } }))).toBe(false);

    // The canvas covers nothing: it sits below the brief and left of the layers list.
    const canvas = (await page.getByTestId("ad-canvas").boundingBox())!;
    const brief = (await page.getByTestId("ad-studio-brief").boundingBox())!;
    const layers = (await page.getByTestId("ad-studio-layers").boundingBox())!;
    const overlaps = (a: typeof canvas, b: typeof canvas) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(overlaps(canvas, brief)).toBe(false);
    expect(overlaps(canvas, layers)).toBe(false);

    // Clicking the headline selects its layer and the vector inspector edits it.
    await page.locator("[data-testid=ad-canvas-svg] [data-layer-id] text", { hasText: "Sleep deeper tonight" }).click({ force: true });
    await expect(page.getByTestId("ad-selection")).toBeVisible();
    await page.getByRole("textbox", { name: "Vector text 1", exact: true }).fill("Sleep better tonight");
    await expect(page.locator("[data-testid=ad-canvas-svg] [data-layer-id] text", { hasText: "Sleep better tonight" })).toHaveCount(1);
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
