import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

export async function shot(page: Page, testInfo: TestInfo, name: string) {
  const dir = process.env.CLAIMS_SCREENSHOT_DIR;
  await page.screenshot({
    path: dir ? path.resolve(dir, name) : testInfo.outputPath(name),
    animations: "disabled",
    fullPage: true,
  });
}

/** No sideways scrolling and no detectable WCAG A/AA problem in the page content. */
export async function checkPage(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const { violations } = await new AxeBuilder({ page })
    .include("main")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map(({ id, nodes }) => ({ id, html: nodes.map((node) => node.html) }))).toEqual(
    []
  );
}
