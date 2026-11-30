import { expect, test } from "@playwright/test";
import { invoiceTransport } from "./invoice-fixture";

const invoiceUrl = "/invoices/invoice-1?workspaceId=workspace-a";
const exportUrl = "**/api/bff/invoices/invoice-1/accountant-export";
const zipBytes = Buffer.from("504b0506000000000000000000000000000000000000", "hex");

test("downloads the issued invoice package from the keyboard without modifying the invoice", async ({
  page,
  context,
}, testInfo) => {
  const fixture = await invoiceTransport(context, { accountantExport: true });
  await page.route(exportUrl, (route) =>
    route.fulfill({ status: 200, contentType: "application/zip", body: zipBytes })
  );
  await page.goto(invoiceUrl);
  const overflow = page.getByRole("button", { name: "More actions" });
  await expect(overflow).toBeVisible({ timeout: 15_000 });
  await overflow.focus();
  await page.keyboard.press("Enter");
  const downloadAction = page.getByRole("menuitem", { name: "Download for accountant" });
  await expect(downloadAction).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("accountant-download-desktop.png"),
  });

  const download = page.waitForEvent("download");
  await downloadAction.focus();
  await page.keyboard.press("Enter");
  const downloaded = await download;
  expect(downloaded.suggestedFilename()).toBe("invoice-INV-2026-101-accountant.zip");
  await expect(page.getByText("Accountant package downloaded", { exact: true })).toBeVisible();
  expect(fixture.commands).toEqual([]);
  await expect(page).toHaveURL(/\/invoices\/invoice-1/);
});

test("explains that a stored PDF is needed and keeps the invoice open", async ({
  page,
  context,
}, testInfo) => {
  const fixture = await invoiceTransport(context, { accountantExport: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(exportUrl, (route) =>
    route.fulfill({ status: 409, json: { code: "INVOICE_ACCOUNTANT_PDF_PENDING" } })
  );
  await page.goto(invoiceUrl);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Download for accountant" }).click();
  const message =
    "Check that the issued PDF is available before downloading the accountant package.";
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("accountant-export-needs-pdf-mobile.png"),
  });
  await expect(page).toHaveURL(/\/invoices\/invoice-1/);
  expect(fixture.commands).toEqual([]);
});
