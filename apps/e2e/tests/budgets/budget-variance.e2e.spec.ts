import path from "node:path";
import { expect, test, type BrowserContext } from "@playwright/test";
import type { BudgetVariance, BudgetVersion } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const published: BudgetVersion = {
  month: "2026-04",
  version: 2,
  status: "published",
  currency: "EUR",
  actorId: "user-a",
  recordedAt: "2026-04-04T10:00:00Z",
  reason: "Approved",
  effectiveFrom: "2026-04-01",
  allocations: [{ category: "Supplies", dimension: "workspace", amountCents: 12000 }],
};
const full: BudgetVariance = {
  plan: { version: 2, effectiveFrom: "2026-04-01", plannedCents: 12000, categories: ["supplies"] },
  remainingCents: 2000,
  warning: "nearLimit",
  utilization: {
    status: "available",
    observedAt: "2026-05-04T10:00:00Z",
    currency: "EUR",
    committedCents: 6000,
    actualCents: 4000,
    excluded: [],
    bills: [
      {
        billId: "bill-supplies",
        billNumber: "SUP-100",
        billDate: "2026-04-30",
        category: "supplies",
        committedCents: 6000,
        actualCents: 4000,
        payments: [{ id: "payment-1", date: "2026-05-02", amountCents: 4000 }],
      },
    ],
  },
};

async function setup(
  context: BrowserContext,
  load: () => BudgetVariance | Promise<BudgetVariance>
) {
  await legacyInvoiceTransport(context);
  await context.route("**/api/budgets/plans/2026-04", (route) =>
    route.fulfill({
      json: { versions: [published], canManage: false, canPublish: false },
    })
  );
  await context.route("**/api/budgets/plans/2026-04/variance", async (route) =>
    route.fulfill({ json: await load() })
  );
}

test("shows one warning with source and settlement details while AI is unavailable", async ({
  context,
  page,
}, info) => {
  let release!: (report: BudgetVariance) => void;
  const pending = new Promise<BudgetVariance>((resolve) => {
    release = resolve;
  });
  await setup(context, () => pending);
  await page.goto("/budgets/2026-04");
  const panel = page.getByRole("region", { name: "Budget variance" });
  await expect(panel.getByRole("status")).toContainText("Loading budgets");
  release(full);
  await expect(panel.getByText("At least 80% of the budget is used.")).toHaveCount(1);
  await expect(panel.getByText("€20.00", { exact: true })).toBeVisible();
  await panel.getByText("Supplier bills (1)").click();
  await expect(panel.getByRole("link", { name: "SUP-100" })).toHaveAttribute(
    "href",
    "/purchasing/vendor-bills/bill-supplies"
  );
  await panel.getByText("Confirmed payments").click();
  await expect(panel.getByText("May 2, 2026 · €40.00")).toBeVisible();
  await page.screenshot({
    path: process.env.BUDGETS_SCREENSHOT_DIR
      ? path.join(process.env.BUDGETS_SCREENSHOT_DIR, "variance-desktop.png")
      : info.outputPath("variance-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("shows partial coverage on a phone and removes spend detail after access is lost", async ({
  context,
  page,
}, info) => {
  if (full.utilization.status !== "available") throw new Error("Missing synthetic source");
  let report: BudgetVariance = {
    ...full,
    warning: null,
    remainingCents: null,
    utilization: {
      ...full.utilization,
      excluded: [{ billId: "bill-usd", reason: "unsupportedCurrency" }],
    },
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(context, () => report);
  await page.goto("/budgets/2026-04");
  const panel = page.getByRole("region", { name: "Budget variance" });
  await expect(panel.getByText(/spending totals are partial/)).toBeVisible();
  await expect(panel.getByText(/80%|Spending exceeds/)).toHaveCount(0);
  await panel.getByText("Bills needing review (1)").click();
  await expect(panel.getByText("Unsupported currency")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: process.env.BUDGETS_SCREENSHOT_DIR
      ? path.join(process.env.BUDGETS_SCREENSHOT_DIR, "partial-mobile.png")
      : info.outputPath("partial-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  report = { ...report, utilization: { status: "unavailable", reason: "sourceAccess" } };
  await page.reload();
  await expect(panel.getByText(/Purchasing access or enablement is required/)).toBeVisible();
  await expect(panel.getByText("Supplier bills (1)")).toHaveCount(0);
  await expect(panel.getByText("€40.00", { exact: true })).toHaveCount(0);
});
