import path from "node:path";
import { expect, test } from "@playwright/test";
import type { BudgetDraft, BudgetPublish, BudgetVersion } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const unavailablePurchasing = {
  plan: null,
  utilization: { status: "unavailable", reason: "sourceAccess" },
  remainingCents: null,
  warning: null,
};

test("publishes a budget, keeps its original version and renders at a phone width", async ({
  context,
  page,
}, info) => {
  await legacyInvoiceTransport(context);
  const month = "2026-04";
  const versions: BudgetVersion[] = [];
  const snapshot = (name: string) =>
    page.screenshot({
      path: process.env.BUDGETS_SCREENSHOT_DIR
        ? path.join(process.env.BUDGETS_SCREENSHOT_DIR, name)
        : info.outputPath(name),
      fullPage: true,
      animations: "disabled",
    });
  await context.route(
    (url) => url.pathname.startsWith("/api/budgets/plans"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const status = url.pathname.endsWith("/publish") ? "published" : "draft";
      if (request.method() === "POST") {
        expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
        expect(request.headers()["x-idempotency-key"]).toBeTruthy();
        const input = request.postDataJSON() as BudgetDraft | BudgetPublish;
        expect(input.expectedVersion).toBe(versions[0]?.version ?? 0);
        const version: BudgetVersion = {
          month,
          version: input.expectedVersion + 1,
          status,
          currency: "EUR",
          actorId: "user-a",
          reason: input.reason,
          recordedAt: "2026-04-04T10:00:00Z",
          allocations: "allocations" in input ? input.allocations : versions[0].allocations,
          effectiveFrom: "effectiveFrom" in input ? input.effectiveFrom : null,
        };
        versions.unshift(version);
        await route.fulfill({ json: version });
      } else if (url.pathname.endsWith("/variance")) {
        await route.fulfill({ json: unavailablePurchasing });
      } else if (url.pathname.endsWith(month)) {
        await route.fulfill({ json: { versions, canManage: true, canPublish: true } });
      } else {
        await route.fulfill({ json: { periods: [], canManage: true } });
      }
    }
  );
  await page.goto("/budgets");
  await expect(page.getByText("No budget periods yet")).toBeVisible();
  await page.getByLabel("Plan a month").fill(month);
  await page.getByRole("button", { name: "Open period" }).click();
  await page.getByLabel("Category").fill("Supplies");
  await page.getByLabel("Amount in EUR").fill("120,00");
  await page.getByLabel("Reason", { exact: true }).fill("April purchases");
  await page.getByRole("button", { name: "Save draft" }).click();
  const publication = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Publish draft" }) });
  await publication.getByLabel("Reason", { exact: true }).fill("Reviewed with operations");
  await expect(publication.getByLabel("Effective from")).toHaveValue("2026-04-01");
  await publication.getByRole("button", { name: "Publish draft" }).click();
  await expect(page.getByRole("button", { name: "Draft an amendment" })).toBeVisible();
  await snapshot("published-desktop.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Draft an amendment" }).click();
  await page.getByLabel("Amount in EUR", { exact: true }).fill("135.00");
  await page.getByLabel("Reason", { exact: true }).fill("Additional supplies");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft #3", { exact: true })).toBeVisible();
  await page.getByText(/#2 · Published/).click();
  await expect(page.getByText(/Effective from 2026-04-01/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await snapshot("amendment-mobile.png");
});

test("keeps plan controls hidden when workspace budget access is denied", async ({
  context,
  page,
}) => {
  await legacyInvoiceTransport(context);
  await context.route(
    (url) => url.pathname.startsWith("/api/budgets/plans"),
    (route) => route.fulfill({ status: 403, json: { status: 403 } })
  );
  await page.goto("/budgets/2026-04");
  await expect(page.getByRole("alert")).toContainText(
    "Budget access is unavailable in this workspace"
  );
  await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
});

test("keeps an amendment on the version the editor opened", async ({ context, page }, info) => {
  await legacyInvoiceTransport(context);
  const baseline: BudgetVersion = {
    month: "2026-04",
    version: 2,
    status: "published",
    currency: "EUR",
    actorId: "user-a",
    reason: "Original plan",
    recordedAt: "2026-04-04T10:00:00Z",
    effectiveFrom: "2026-04-01",
    allocations: [{ category: "Supplies", dimension: "workspace", amountCents: 12000 }],
  };
  let versions = [baseline];
  await context.route("**/api/budgets/plans/2026-04", (route) =>
    route.fulfill({ json: { versions, canManage: true, canPublish: true } })
  );
  await context.route("**/api/budgets/plans/2026-04/variance", (route) =>
    route.fulfill({ json: unavailablePurchasing })
  );
  await context.route("**/api/budgets/plans/2026-04/draft", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      expectedVersion: 2,
      reason: "My amendment",
      allocations: [{ amountCents: 13500 }],
    });
    await route.fulfill({ status: 409, json: { status: 409 } });
  });
  await page.goto("/budgets/2026-04");
  await page.getByRole("button", { name: "Draft an amendment" }).click();
  await page.getByLabel("Amount in EUR", { exact: true }).fill("135.00");
  await page.getByLabel("Reason", { exact: true }).fill("My amendment");
  versions = [
    {
      ...baseline,
      version: 3,
      status: "draft",
      effectiveFrom: null,
      reason: "Other editor",
      allocations: [{ category: "Supplies", dimension: "workspace", amountCents: 15000 }],
    },
    baseline,
  ];
  await page.clock.setFixedTime(new Date(Date.now() + 10 * 60_000));
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("Draft #3", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Amount in EUR", { exact: true })).toHaveValue("135.00");
  await expect(page.getByLabel("Reason", { exact: true })).toHaveValue("My amendment");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("alert")).toContainText("This plan changed");
  await page.screenshot({
    path: process.env.BUDGETS_SCREENSHOT_DIR
      ? path.join(process.env.BUDGETS_SCREENSHOT_DIR, "stale-amendment.png")
      : info.outputPath("stale-amendment.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("alert").getByRole("button", { name: "Reload latest plan" }).click();
  await expect(page.getByLabel("Amount in EUR", { exact: true })).toHaveValue("150.00");
});
