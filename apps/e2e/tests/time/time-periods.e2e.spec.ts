import { TimeExportBatchSchema } from "@corely/contracts";
import { expect, test, type Page } from "@playwright/test";
import { desktop, mobile, noHorizontalOverflow, open, shot } from "./time-helpers";
import { MONTH, TimeApiState } from "./time-mock";

// Synthetic period review and payroll export (TIME-03); run with `playwright.time.config.ts`.
const NOTE = "Synthetic: please stop the timer on 5 November";
const staffPage = `/time/review/staff-ada?month=${MONTH}`;

async function approveMonth(page: Page, label: string) {
  const warnings = page.getByRole("group", { name: "Acknowledge these flags to approve" });
  const approve = page.getByRole("button", { name: label });
  await expect(warnings.getByRole("checkbox")).toHaveCount(2);
  await expect(approve).toBeDisabled();
  for (const box of await warnings.getByRole("checkbox").all()) {
    await box.check();
  }
  await approve.click();
  await expect(page.getByText("Month approved.", { exact: false })).toBeVisible();
}

test("reviewer returns, approves and exports a month with later adjustments", async ({
  browser,
}, testInfo) => {
  const state = new TimeApiState();
  state.connected();
  state.linkDefaults();
  const reviewer = await open(browser, state, "reviewer");
  const staff = await open(browser, state, "staff");
  try {
    const page = reviewer.page;
    await page.goto(staffPage);
    const card = page.getByRole("heading", { name: "Monthly period" });
    await expect(card).toBeVisible();
    await expect(page.getByText("Resolve before approval")).toBeVisible();
    await expect(page.getByText(/Timer still running/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve month" })).toBeDisabled();
    await shot(page, testInfo, "time-period-blocked-desktop.png");

    await page.getByRole("button", { name: "Return for changes" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Note").fill(NOTE);
    await dialog.getByRole("button", { name: "Return for changes" }).click();
    await expect(page.getByText("Month returned.", { exact: false })).toBeVisible();

    await staff.page.goto(`/time/me?month=${MONTH}`);
    await expect(staff.page.getByText("Returned for changes")).toBeVisible();
    await expect(staff.page.getByText(NOTE)).toBeVisible();
    await shot(staff.page, testInfo, "my-time-returned-desktop.png");

    // A later sync stops the timer: only flags to acknowledge remain.
    state.stopTimer();
    await page.reload();
    await expect(page.getByText("Resolve before approval")).toHaveCount(0);
    await approveMonth(page, "Approve month");
    await expect(page.getByText(/Approval version 1/)).toBeVisible();
    await shot(page, testInfo, "time-period-approved-desktop.png");

    await page.goto(`/time/review?month=${MONTH}`);
    const rows = page.locator("table").getByRole("row");
    await expect(rows.filter({ hasText: "Ada Synthetic" }).getByText("Approved")).toBeVisible();
    await expect(rows.filter({ hasText: "Ben Synthetic" }).getByText("Open")).toBeVisible();

    await page.goto(`/time/exports?month=${MONTH}`);
    await expect(page.getByRole("heading", { name: "Time exports" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /Ada Synthetic/ })).toBeChecked();
    await expect(page.getByRole("heading", { name: "Not ready" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ben Synthetic" })).toBeVisible();
    await expect(page.getByText("No exports yet")).toBeVisible();
    await shot(page, testInfo, "time-exports-ready-desktop.png");

    // The selected snapshot becomes stale and requires a new approval before export.
    state.failures.add("export:notReady");
    await page.getByRole("button", { name: "Create export (1)" }).click();
    const confirm = page.getByRole("dialog");
    await confirm.getByRole("button", { name: "Create export" }).click();
    await expect(confirm.getByText(/no longer ready/)).toBeVisible();
    await expect(confirm.getByRole("button", { name: "Create export" })).toBeDisabled();
    await shot(page, testInfo, "time-exports-conflict-desktop.png");
    await page.goto(staffPage);
    await approveMonth(page, "Approve again");
    await page.goto(`/time/exports?month=${MONTH}`);
    await page.getByRole("button", { name: "Create export (1)" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Create export" }).click();
    await expect(page.getByText("Export batch 1 created.")).toBeVisible();
    await expect(page.getByText("Nothing ready to export")).toBeVisible();
    await expect(page.getByText("Batch 1", { exact: true })).toBeVisible();
    await expect(page.locator("table").getByRole("row")).toHaveCount(5);

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download CSV" }).last().click();
    expect((await download).suggestedFilename()).toBe("corely-time-2026-11-batch-1.csv");
    await page.getByRole("heading", { name: "Export history" }).scrollIntoViewIfNeeded();
    await shot(page, testInfo, "time-exports-batch-desktop.png");

    // Clockify revises an exported entry: re-approval exports only the difference.
    state.reviseAfterExport();
    await page.goto(staffPage);
    await expect(page.getByText("Changed after approval").first()).toBeVisible();
    await expect(page.getByText(/Exported\./)).toBeVisible();
    await shot(page, testInfo, "time-period-changed-desktop.png");
    await approveMonth(page, "Approve again");

    await page.goto(`/time/exports?month=${MONTH}`);
    await expect(page.getByText("Adjustment", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Create export (1)" }).click();
    await expect(
      page.getByRole("dialog").getByText("Periods with adjustment lines: 1")
    ).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Create export" }).click();
    await expect(page.getByText("Export batch 2 created.")).toBeVisible();
    const adjustment = page.locator("table").getByRole("row").filter({ hasText: "Adjustment" });
    await expect(adjustment).toHaveCount(1);
    await expect(adjustment).toContainText("+1:00 h");
    await expect(adjustment).toContainText("Batch 1, line 1");
    await page.getByRole("heading", { name: "Export history" }).scrollIntoViewIfNeeded();
    await shot(page, testInfo, "time-exports-adjustment-desktop.png");

    // Clockify moves the entry within its day: re-approval has nothing new to export.
    state.moveWithinDay();
    await page.goto(staffPage);
    await approveMonth(page, "Approve again");
    await expect(page.getByText(/Exported\./)).toBeVisible();
    await page.goto(`/time/exports?month=${MONTH}`);
    const unchanged = page.getByRole("region", { name: "Already exported" });
    await expect(unchanged).toContainText("Version 4 · matches batch #2");
    await expect(page.getByText("Nothing ready to export")).toBeVisible();
    await unchanged.scrollIntoViewIfNeeded();
    await shot(page, testInfo, "time-exports-unchanged-desktop.png");

    await page.setViewportSize(mobile);
    await page.reload();
    await expect(page.getByText("Batch 2", { exact: true })).toBeVisible();
    await noHorizontalOverflow(page);
    await page.getByText("Batch 2", { exact: true }).scrollIntoViewIfNeeded();
    await shot(page, testInfo, "time-exports-mobile.png");

    await staff.page.setViewportSize(mobile);
    await staff.page.goto(`/time/exports?month=${MONTH}`);
    await expect(staff.page.getByRole("alert")).toContainText("You do not have access");
    await shot(staff.page, testInfo, "time-exports-denied-mobile.png");
    await staff.page.goto(`/time/me?month=${MONTH}`);
    await expect(staff.page.getByTestId("my-period")).toContainText("Approved");
    await noHorizontalOverflow(staff.page);
    await shot(staff.page, testInfo, "my-time-approved-mobile.png");
  } finally {
    await reviewer.context.close();
    await staff.context.close();
  }
});

test("shows a blocked approval and confirms a linked month export", async ({
  browser,
}, testInfo) => {
  const state = new TimeApiState();
  state.connected();
  state.linkDefaults();
  state.stopTimer();
  const { page, context } = await open(browser, state, "reviewer");
  const companion = { snapshotId: "snap-staff-ada-december-2", month: "2026-12" };
  let approvedCompanion = false;
  try {
    await page.goto(staffPage);
    await approveMonth(page, "Approve month");
    await page.route(
      (url) => url.pathname === "/api/time/exports",
      async (route) => {
        const request = route.request();
        if (request.method() === "POST") {
          const input = request.postDataJSON();
          if (input.offsetBatchId) {
            expect(input).toMatchObject({
              month: MONTH,
              offsetBatchId: "paid-november",
              snapshotIds: ["snap-staff-ada-1"],
            });
            await route.fulfill({ status: 409, json: { code: "Time:ExportNotReady" } });
            return;
          }
          expect(input.reconciliationSnapshotIds).toEqual([companion.snapshotId]);
          const response = state.periods.handle("/time/exports", "POST", MONTH, input, true);
          await route.fulfill({
            status: response?.status ?? 201,
            json: {
              ...TimeExportBatchSchema.parse(response?.json),
              relatedBatches: [{ id: "batch-december-2", month: companion.month, sequence: 2 }],
            },
          });
          return;
        }
        const overview = state.periods.overview(MONTH);
        await route.fulfill({
          json: approvedCompanion
            ? {
                ...overview,
                ready: overview.ready.map((item) => ({
                  ...item,
                  kind: "adjustment",
                  attributionOnly: true,
                  reconciliation: [companion],
                })),
              }
            : {
                ...overview,
                ready: [],
                notReady: [
                  ...overview.notReady,
                  {
                    staffId: "staff-ada",
                    staffName: "Ada Synthetic",
                    status: "approved",
                    blockedByMonths: [companion.month],
                    blockedByPeriods: [
                      { staffId: "staff-ben", staffName: "Ben Synthetic", month: companion.month },
                    ],
                    offset: { snapshotId: "snap-staff-ada-1", previousBatchId: "paid-november" },
                  },
                ],
              },
        });
      }
    );

    await page.setViewportSize(mobile);
    await page.goto(`/time/exports?month=${MONTH}`);
    await expect(page.getByRole("link", { name: "Ben Synthetic · December 2026" })).toHaveAttribute(
      "href",
      "/time/review/staff-ben?month=2026-12"
    );
    await expect(page.getByRole("link", { name: "Ada Synthetic" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Create export/ })).toHaveCount(0);
    await noHorizontalOverflow(page);
    await page.getByRole("heading", { name: "Not ready" }).scrollIntoViewIfNeeded();
    await page
      .getByRole("link", { name: "Ben Synthetic · December 2026" })
      .scrollIntoViewIfNeeded();
    await shot(page, testInfo, "time-offset-blocked-mobile.png");

    await page.getByRole("button", { name: "Export offset" }).click();
    const offsetDialog = page.getByRole("dialog");
    await expect(offsetDialog.getByText(/temporarily reverses the earlier hours/)).toBeVisible();
    await shot(page, testInfo, "time-offset-confirm-mobile.png");
    await offsetDialog.getByRole("button", { name: "Export offset" }).click();
    await expect(offsetDialog.getByText(/no longer ready/)).toBeVisible();
    await offsetDialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Export offset" }).click();
    await expect(offsetDialog.getByText(/no longer ready/)).toHaveCount(0);
    await offsetDialog.getByRole("button", { name: "Cancel" }).click();

    approvedCompanion = true;
    await page.setViewportSize(desktop);
    await page.reload();
    await expect(page.getByText(/Day totals are unchanged/)).toBeVisible();
    await page.getByRole("button", { name: "Create export (1)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/exported together.*December 2026/)).toBeVisible();
    await shot(page, testInfo, "time-reconciliation-confirm-desktop.png");
    await dialog.getByRole("button", { name: "Create export" }).click();
    await expect(
      page.getByRole("button", { name: "Download CSV for December 2026" })
    ).toBeVisible();
    await shot(page, testInfo, "time-reconciliation-created-desktop.png");
  } finally {
    await context.close();
  }
});

test("German export screen renders translated states", async ({ browser }, testInfo) => {
  const state = new TimeApiState();
  state.connected();
  state.linkDefaults();
  const { context, page } = await open(browser, state, "reviewer", "de");
  try {
    await page.goto(`/time/exports?month=${MONTH}`);
    await expect(page.getByRole("heading", { name: "Zeitexporte" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ada Synthetic" })).toBeVisible();
    await shot(page, testInfo, "time-exports-de-desktop.png");
  } finally {
    await context.close();
  }
});
