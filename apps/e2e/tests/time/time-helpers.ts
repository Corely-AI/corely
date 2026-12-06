import path from "node:path";
import { expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { TimeApiState, timeContext } from "./time-mock";

export const desktop = { width: 1280, height: 720 };
export const mobile = { width: 390, height: 844 };

export async function open(
  browser: Browser,
  state: TimeApiState,
  role: "staff" | "reviewer" | "manager",
  language: "en" | "de" | "vi" = "en"
) {
  const context = await browser.newContext({
    viewport: desktop,
    reducedMotion: "reduce",
    locale: language === "en" ? "en-US" : language,
    timezoneId: "Europe/Berlin",
    acceptDownloads: true,
  });
  await timeContext(context, state, role, language);
  return { context, page: await context.newPage() };
}

export async function shot(page: Page, testInfo: TestInfo, name: string) {
  const dir = process.env.TIME_SCREENSHOT_DIR;
  await page.screenshot({
    path: dir ? path.resolve(dir, name) : testInfo.outputPath(name),
    animations: "disabled",
    fullPage: true,
  });
}

export async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
