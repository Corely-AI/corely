import { test, expect } from "@playwright/test";

test("keeps homepage discovery responsive and localized", async ({ page }) => {
  await page.goto("/");
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
  }
  await page.locator("#home-language").selectOption("de");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.getByRole("link", { name: "CRM entdecken", exact: true })).toHaveAttribute(
    "href",
    "/crm"
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#menu-toggle").click();
  await page.locator("#mobile-nav").getByRole("link", { name: "CRM", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Customer context.Clear next steps."
  );
});

test("discovers CRM from the homepage and serves page-specific metadata and real screenshots", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Explore CRM", exact: true }).click();
  await expect(page).toHaveURL(/\/crm$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Customer context.Clear next steps."
  );
  await expect(page).toHaveTitle("Corely CRM — Customer context. Clear next steps.");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://corely.one/crm"
  );
  const html = await request.get("/crm");
  expect(html.ok()).toBe(true);
  // Link unfurlers must see CRM metadata without executing React.
  expect(await html.text()).toContain('<meta property="og:url" content="https://corely.one/crm"');
  expect(await html.text()).toContain(
    '<meta property="og:image" content="https://corely.one/crm/pipeline.png"'
  );
  const screenshots = page.locator('main img[src^="/crm/"]');
  await expect(screenshots).toHaveCount(2);
  for (const screenshot of await screenshots.all()) {
    await screenshot.scrollIntoViewIfNeeded();
    await expect(screenshot).toHaveAttribute("alt", /Corely CRM/);
    await expect
      .poll(() =>
        screenshot.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)
      )
      .toBe(true);
    const source = await screenshot.getAttribute("src");
    if (!source) throw new Error("Missing CRM screenshot source");
    const response = await request.get(source);
    expect(response.headers()["content-type"]).toContain("image/png");
  }
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Open full-size pipeline screenshot in a new tab" }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(/\/crm\/pipeline.png$/);
  await popup.close();
  for (const cta of await page
    .getByRole("link", { name: "Request CRM access", exact: true })
    .all()) {
    await expect(cta).toHaveAttribute("href", "mailto:hello@corely.one?subject=Corely%20CRM");
  }
  const sitemap = await request.get("/sitemap.xml");
  expect(await sitemap.text()).toContain("<loc>https://corely.one/crm</loc>");
});

test("supports phone navigation, keyboard dismissal and FAQ disclosure", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/crm");
  const toggle = page.getByRole("button", { name: "Toggle menu" });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("navigation", { name: "Mobile navigation" })
      .getByRole("link", { name: "Freelancer", exact: true })
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("link", { name: "CRM", exact: true })
    .click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const question = page
    .locator("summary")
    .filter({ hasText: "Do I need to use the finance apps?" });
  await question.focus();
  await page.keyboard.press("Enter");
  await expect(question.locator("..")).toHaveAttribute("open", "");
  await expect(
    page.getByText("No. Start with CRM and add other Corely apps", { exact: false })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("crm-phone-faq.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("link", { name: "Explore the features" }).click();
  await expect(page).toHaveURL(/\/crm#pipelines$/);
});

test("keeps the introduction readable across phone, tablet and desktop sizes", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/crm");
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    if (width === 390 || width === 1440) {
      for (const image of await page.locator('main img[src^="/crm/"]').all()) {
        await image.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            image.evaluate(
              (element: HTMLImageElement) => element.complete && element.naturalWidth > 0
            )
          )
          .toBe(true);
      }
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: info.outputPath(`crm-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Company", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Company workflows with clear governance."
  );
  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "CRM", exact: true })
    .click();
  await expect(page).toHaveURL(/\/crm$/);
});
