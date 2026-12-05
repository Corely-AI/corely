import path from "node:path";
import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { MONTH, SYNTHETIC_KEY, TimeApiState, timeContext } from "./time-mock";

// Synthetic Time API and Clockify data only; run with `--config playwright.time.config.ts`.
const desktop = { width: 1280, height: 720 };
const mobile = { width: 390, height: 844 };
const reason = "Synthetic: stayed for the stock count";

async function open(browser: Browser, state: TimeApiState, role: "staff" | "reviewer" | "manager") {
  const context = await browser.newContext({
    viewport: desktop,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "Europe/Berlin",
  });
  await timeContext(context, state, role);
  return { context, page: await context.newPage() };
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  const dir = process.env.TIME_SCREENSHOT_DIR;
  await page.screenshot({
    path: dir ? path.resolve(dir, name) : testInfo.outputPath(name),
    animations: "disabled",
    fullPage: true,
  });
}

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("employee requests a correction and a reviewer approves it", async ({ browser }, testInfo) => {
  const state = new TimeApiState();
  state.connected();
  state.linkDefaults();
  const staff = await open(browser, state, "staff");
  const reviewer = await open(browser, state, "reviewer");
  try {
    const page = staff.page;
    // No month in the URL: the API picks the workspace's current month and the page shows it.
    await page.goto("/time/me");
    await expect(page.getByRole("heading", { name: "My time" })).toBeVisible();
    await expect(page.getByText("November 2026", { exact: true })).toBeVisible();
    expect(state.monthQueries[0]).toBeNull();
    await expect(page.getByText("Crosses midnight")).toBeVisible();
    await expect(page.getByText("Overlaps").first()).toBeVisible();
    await expect(page.getByText("Running", { exact: true })).toBeVisible();
    await expect(page.getByText(/Last synced/)).toBeVisible();
    await shot(page, testInfo, "my-time-desktop.png");

    await page.getByRole("button", { name: "Request correction" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Start", { exact: true })).toHaveValue("2026-11-02T08:00");
    await dialog.getByLabel("End", { exact: true }).fill("2026-11-02T17:00");
    await dialog.getByLabel("Reason").fill(reason);
    await shot(page, testInfo, "my-time-correction-dialog-desktop.png");
    await dialog.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Your correction request was sent for review.")).toBeVisible();
    await expect(page.getByText("Correction pending")).toBeVisible();
    expect(state.corrections[0]).toMatchObject({
      kind: "adjust",
      recordId: "clockify:e1",
      proposed: { startAt: "2026-11-02T07:00:00.000Z", endAt: "2026-11-02T16:00:00.000Z" },
    });

    const review = reviewer.page;
    await review.goto(`/time/review?month=${MONTH}`);
    await expect(review.getByRole("heading", { name: "Pending corrections" })).toBeVisible();
    await expect(review.getByText(reason)).toBeVisible();
    await shot(review, testInfo, "time-review-desktop.png");
    await review.getByRole("button", { name: "Approve", exact: true }).click();
    await review
      .getByRole("dialog")
      .getByLabel("Decision note")
      .fill("Confirmed with the shift log.");
    await review.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
    await expect(review.getByText("Decision saved.")).toBeVisible();
    await expect(review.getByText("No pending corrections")).toBeVisible();

    await review.getByRole("link", { name: "Ada Synthetic" }).first().click();
    await expect(review.getByRole("heading", { name: "Ada Synthetic" })).toBeVisible();
    await expect(review.getByText("Corrected", { exact: true })).toBeVisible();
    await shot(review, testInfo, "time-staff-detail-desktop.png");

    await review.setViewportSize(mobile);
    await review.goto(`/time/review?month=${MONTH}`);
    await expect(review.getByText("No pending corrections")).toBeVisible();
    await noHorizontalOverflow(review);
    await shot(review, testInfo, "time-review-mobile.png");

    state.failures.add("403:/time/staff");
    await review.reload();
    await expect(review.getByRole("alert")).toContainText("You do not have access");
    await shot(review, testInfo, "time-review-denied-mobile.png");

    await page.setViewportSize(mobile);
    await page.reload();
    await expect(page.getByText("Corrected", { exact: true })).toBeVisible();
    await expect(page.getByText(/Original:/)).toBeVisible();
    await expect(page.getByText("Confirmed with the shift log.")).toBeVisible();
    await noHorizontalOverflow(page);
    await shot(page, testInfo, "my-time-mobile.png");

    await page.goto("/time/me?month=2026-09");
    await expect(page.getByText("No time recorded this month")).toBeVisible();
    await shot(page, testInfo, "my-time-empty-mobile.png");

    await page.goto("/time/me?month=2026-08");
    await expect(page.getByRole("alert")).toContainText("could not be loaded", { timeout: 20_000 });
    await shot(page, testInfo, "my-time-error-mobile.png");
  } finally {
    await staff.context.close();
    await reviewer.context.close();
  }
});

test("manager connects Clockify, links staff explicitly and syncs", async ({
  browser,
}, testInfo) => {
  const state = new TimeApiState();
  const { context, page } = await open(browser, state, "manager");
  try {
    await page.goto("/time/sources");
    await expect(page.getByRole("heading", { name: "Time sources" })).toBeVisible();
    await expect(page.getByText("No time source is connected.")).toBeVisible();
    await expect(page.getByText("Save a Clockify connection to link staff.")).toBeVisible();
    await shot(page, testInfo, "time-sources-empty-desktop.png");

    await page.getByLabel("Display name").fill("Synthetic Clockify");
    await page.getByLabel("Clockify workspace ID").fill("syntheticws01");
    await page.getByLabel("Data region").selectOption("euc1");
    await page.getByLabel("API key").fill(SYNTHETIC_KEY);
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByText("Connection saved.")).toBeVisible();
    await expect(page.getByLabel("API key")).toHaveValue("");
    expect(state.savedKeys).toEqual([SYNTHETIC_KEY]);
    await expect(page.locator("body")).not.toContainText(SYNTHETIC_KEY);

    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByText("Connection works. 3 Clockify users found.")).toBeVisible();
    await page.getByLabel("Ada Synthetic").selectOption("cfy-ada");
    await expect(page.getByLabel("Ada Synthetic")).toHaveValue("cfy-ada");
    await expect(
      page.getByLabel("Ben Synthetic").locator('option[value="cfy-ada"]')
    ).toBeDisabled();
    await page.getByLabel("Ben Synthetic").selectOption("cfy-ben");
    await expect(page.getByLabel("Ben Synthetic")).toHaveValue("cfy-ben");
    await expect(page.getByLabel("Cleo Synthetic")).toHaveValue("");

    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
    await shot(page, testInfo, "time-sources-desktop.png");
    await page.getByRole("heading", { name: "Staff links" }).scrollIntoViewIfNeeded();
    await shot(page, testInfo, "time-sources-links-desktop.png");

    await page.setViewportSize(mobile);
    state.failures.add("sync:rate_limited");
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(page.getByText("Partial", { exact: true })).toBeVisible();
    await expect(
      page.getByText("The last sync was incomplete; some data may be missing.")
    ).toBeVisible();
    await noHorizontalOverflow(page);
    await shot(page, testInfo, "time-sources-partial-mobile.png");
  } finally {
    await context.close();
  }
});
