import { test, expect } from "@playwright/test";
import { invoiceTransport } from "./invoice-fixture";

test("saves the service period separately from the invoice date and restores it after reopening", async ({
  page,
  context,
}, testInfo) => {
  const fixture = await invoiceTransport(context);
  await page.clock.setFixedTime(new Date("2026-11-29T12:00:00Z"));
  const editUrl = "/invoices/invoice-1/edit?workspaceId=workspace-a";
  await page.goto(editUrl);

  const period = page.getByRole("button", { name: /^Service date:/ });
  await expect(period).toContainText("Select date range", { timeout: 25_000 });
  await period.focus();
  await page.keyboard.press("Enter");
  const grid = page.getByRole("grid");
  await grid.getByRole("button").filter({ hasText: /^10$/ }).focus();
  await page.keyboard.press("Enter");
  await grid.getByRole("button").filter({ hasText: /^13$/ }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(period).toContainText("11/10/2026 → 11/13/2026");
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-service-period-desktop.png"),
  });
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/\/invoices\?workspaceId=workspace-a/);
  expect(fixture.commands).toHaveLength(1);
  expect(fixture.commands[0]).toMatchObject({
    body: {
      headerPatch: {
        invoiceDate: "2026-11-09",
        servicePeriod: { startDate: "2026-11-10", endDate: "2026-11-13" },
      },
    },
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(editUrl);
  await expect(period).toContainText("11/10/2026 → 11/13/2026");
  await period.scrollIntoViewIfNeeded();
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-service-period-mobile.png"),
  });
  await period.click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/\/invoices\?workspaceId=workspace-a/);
  expect(fixture.commands[1]).toMatchObject({ body: { headerPatch: { servicePeriod: null } } });
});
