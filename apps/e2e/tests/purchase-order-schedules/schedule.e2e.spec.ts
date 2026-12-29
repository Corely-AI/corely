import { expect, test } from "@playwright/test";
import type { PurchaseOrderSchedule } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";
import { shellConfig } from "../../../../packages/web-shared/testkit/workspace-config-fixture";

const path = "/purchasing/purchase-order-schedules";
const ordersPath = "/purchasing/purchase-orders";
const supplierId = "synthetic-supplier";
const purchaseOrder = {
  id: "generated-purchase-order",
  status: "DRAFT",
  supplierPartyId: supplierId,
  currency: "CAD",
  notes: "",
  totalCents: 0,
  totals: { subtotalCents: 0, taxCents: 0, totalCents: 0 },
  lineItems: [
    {
      id: "service-line",
      description: "Service hours",
      quantity: 1,
      unitCostCents: 0,
      unitPriceUnset: true,
    },
  ],
};

test("keep variable prices and control a recurring schedule and its reminders", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await legacyInvoiceTransport(context);
  await context.route(
    (url) => url.pathname.startsWith("/api/") && url.pathname.endsWith("/config"),
    (route) => {
      const config = shellConfig("invoice");
      return route.fulfill({
        json: {
          ...config,
          workspaceId: "workspace-a",
          capabilities: { ...config.capabilities, "purchasing.purchaseOrders": true },
        },
      });
    }
  );
  await context.route("**/api/purchasing/suppliers?**", (route) =>
    route.fulfill({
      json: { suppliers: [{ id: supplierId, displayName: "Northwind Services" }] },
    })
  );
  await context.route("**/api/purchasing/purchase-order-schedules/recipient?**", (route) =>
    route.fulfill({
      json: { recipient: "accounts@example.test" },
    })
  );
  let saved: PurchaseOrderSchedule | undefined;
  let failList = true;
  await context.route("**/api/purchasing/purchase-order-schedules", async (route) => {
    if (route.request().method() === "GET") {
      if (failList) {
        return route.fulfill({ status: 503, json: { message: "Synthetic failure" } });
      }
      return route.fulfill({ json: { schedules: saved ? [saved] : [] } });
    }
    const { settings } = route.request().postDataJSON();
    expect(
      settings.lines.map(
        (line: { expectedUnitPriceMinor: number | null }) => line.expectedUnitPriceMinor
      )
    ).toEqual([null, 0]);
    expect(settings.reminder.confirmedRecipient).toBe("accounts@example.test");
    expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
    saved = {
      id: "10000000-0000-4000-8000-000000000001",
      version: 1,
      settings,
      status: "ACTIVE",
      nextDate: settings.startDate,
      lastOrderId: null,
      issue: null,
    };
    return route.fulfill({ json: saved });
  });
  await context.route("**/api/purchasing/purchase-order-schedules/*/actions", async (route) => {
    if (saved?.status === "ENDED") {
      expect(route.request().postDataJSON()).toMatchObject({ action: "END", expectedVersion: 3 });
      saved = { ...saved, version: 4, canStopReminders: false };
    } else {
      expect(route.request().postDataJSON()).toMatchObject({ action: "PAUSE", expectedVersion: 1 });
      saved = { ...saved!, version: 2, status: "PAUSED" };
    }
    return route.fulfill({ json: saved });
  });

  const desktop = await context.newPage();
  await desktop.goto(path);
  await expect(desktop.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 20_000 });
  failList = false;
  await desktop.getByRole("button", { name: "Retry" }).click();
  await expect(desktop.getByText("No purchase order schedules yet")).toBeVisible();
  await desktop.getByRole("link", { name: "New schedule" }).click();
  await desktop.getByLabel("Schedule name").fill("Monthly maintenance");
  await desktop.getByLabel("Supplier", { exact: true }).selectOption(supplierId);
  await desktop.getByLabel("Currency code").fill("CAD");
  await desktop.getByLabel("Description", { exact: true }).fill("Service hours");
  await desktop.getByRole("button", { name: "Add line" }).click();
  await desktop.getByLabel("Description", { exact: true }).nth(1).fill("Included support");
  await desktop.getByLabel("Expected price (minor units)", { exact: true }).nth(1).fill("0");
  await desktop.getByText("Send reminders after the due date").click();
  await desktop.getByText("I authorize reminders to the supplier email shown above.").click();
  await expect(desktop.getByText("accounts@example.test")).toBeVisible();
  await desktop.screenshot({
    path: testInfo.outputPath("schedule-editor-desktop.png"),
    fullPage: true,
  });
  await desktop.getByRole("button", { name: "Save" }).click();
  await expect(desktop.getByText("Monthly maintenance")).toBeVisible();

  const mobile = await context.newPage();
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto(path);
  await expect(mobile.getByText("Monthly maintenance")).toBeVisible();
  await mobile.getByRole("button", { name: "Pause" }).click();
  await expect(mobile.getByText("Paused", { exact: true })).toBeVisible();
  await expect(mobile.getByRole("button", { name: "Resume" })).toBeVisible();
  expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390
  );
  await mobile.screenshot({
    path: testInfo.outputPath("schedule-paused-phone.png"),
    fullPage: true,
  });
  saved = { ...saved!, status: "ENDED", version: 3, nextDate: null, canStopReminders: true };
  await mobile.reload();
  await expect(mobile.getByText("Ended", { exact: true })).toBeVisible();
  await expect(mobile.getByRole("button", { name: "Resume" })).toHaveCount(0);
  await mobile.getByRole("button", { name: "End schedule" }).click();
  await mobile.screenshot({
    path: testInfo.outputPath("schedule-ended-reminders-phone.png"),
    fullPage: true,
  });
  await mobile.getByRole("button", { name: "Confirm end" }).click();
  await expect(mobile.getByRole("button", { name: "End schedule" })).toHaveCount(0);

  await context.route(`**/api/purchasing/purchase-orders/${purchaseOrder.id}`, (route) =>
    route.fulfill({ json: { purchaseOrder } })
  );
  await desktop.goto(`/purchasing/purchase-orders/${purchaseOrder.id}`);
  await desktop.locator("textarea").fill("Notes only");
  const draftRequest = desktop.waitForRequest(
    (request) =>
      request.method() === "PATCH" && new URL(request.url()).pathname.endsWith(purchaseOrder.id)
  );
  await desktop.getByRole("button", { name: "Save draft" }).click();
  expect((await draftRequest).postDataJSON()).toMatchObject({
    headerPatch: { notes: "Notes only" },
    lineItems: [{ unitCostCents: 0, unitPriceUnset: true }],
  });
  await context.close();
});

for (const rbacEnabled of [false, true]) {
  const title = rbacEnabled
    ? "hides purchase order write actions from an RBAC reader"
    : "preserves purchase order actions when workspace RBAC is disabled";
  test(title, async ({ context, page }, testInfo) => {
    await legacyInvoiceTransport(context);
    await context.route(
      (url) => url.pathname.startsWith("/api/") && url.pathname.endsWith("/config"),
      (route) => {
        const config = shellConfig("invoice");
        return route.fulfill({
          json: {
            ...config,
            workspaceId: "workspace-a",
            capabilities: { ...config.capabilities, "workspace.rbac": rbacEnabled },
          },
        });
      }
    );
    await context.route("**/api/identity/permissions/effective", (route) =>
      route.fulfill({
        json: { permissions: { allowAll: false, allowed: ["purchasing.read"], denied: [] } },
      })
    );
    await context.route(
      (url) => url.pathname === `/api${ordersPath}`,
      (route) => route.fulfill({ json: { items: [purchaseOrder] } })
    );
    await context.route(`**/api${ordersPath}/${purchaseOrder.id}`, (route) =>
      route.fulfill({ json: { purchaseOrder } })
    );

    await page.goto(ordersPath);
    await expect(page.getByText(supplierId)).toBeVisible();
    await expect(page.getByRole("button", { name: "New purchase order" })).toHaveCount(
      rbacEnabled ? 0 : 1
    );
    if (!rbacEnabled) {
      await page.screenshot({ path: testInfo.outputPath("order-list-legacy-access.png") });
    }

    await page.goto(`${ordersPath}/${purchaseOrder.id}`);
    await expect(page.getByRole("heading", { name: "Purchase order", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(rbacEnabled ? 0 : 1);
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(
      rbacEnabled ? 0 : 1
    );
    if (!rbacEnabled) {
      await page.screenshot({ path: testInfo.outputPath("order-detail-legacy-access.png") });
    }
  });
}
