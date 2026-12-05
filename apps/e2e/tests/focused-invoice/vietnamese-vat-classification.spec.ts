import { test, expect } from "@playwright/test";
import { VIETNAMESE_VAT_RULE_VERSION, type VietnameseVatProfile } from "@corely/contracts";
import { invoiceTransport } from "./invoice-fixture";

const profile: VietnameseVatProfile = {
  legalEntityId: "legal-workspace-a",
  method: "DEDUCTION",
  ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
  reviewedBy: "synthetic-accountant",
  reviewedAt: "2026-11-28T01:00:00Z",
  classifications: [
    {
      id: "standard-service",
      label: "Standard service",
      treatment: "STANDARD",
      legalBasis: "Synthetic standard classification",
    },
    {
      id: "reviewed-service",
      label: "Reviewed service",
      treatment: "TEMPORARY_REDUCED",
      legalBasis: "Synthetic eligible classification",
    },
  ],
};

const editUrl = "/invoices/invoice-1/edit?workspaceId=workspace-a";

test.setTimeout(60_000);

test("saves the chosen VAT classification and restores it when reopening a VND draft", async ({
  page,
  context,
}, testInfo) => {
  const fixture = await invoiceTransport(context, { vietnameseVat: { profile } });
  await page.goto(editUrl);

  const classification = page.getByRole("combobox", { name: "Vietnamese VAT classification 1" });
  await expect(classification).toBeEnabled({ timeout: 25_000 });
  await expect(classification).toHaveText("Choose reviewed classification");
  await classification.focus();
  await expect(classification).toBeFocused();
  await classification.press("Enter");
  await page.getByRole("option", { name: /Reviewed service · 8%/ }).click();
  await expect(classification).toHaveText("Reviewed service · 8% temporary reduction");
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-vat-desktop.png"),
  });
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/\/invoices\?workspaceId=workspace-a/);
  expect(fixture.commands[0]).toMatchObject({
    body: {
      lineItems: [{ unitPriceCents: 2_500_000, vietnamVatClassificationId: "reviewed-service" }],
    },
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem("Corely One ERP-language", "vi"));
  await page.goto(editUrl);
  const vietnameseClassification = page.getByRole("combobox", {
    name: "Phân loại thuế GTGT Việt Nam 1",
  });
  await expect(vietnameseClassification).toContainText("Thuế suất giảm tạm thời còn 8%", {
    timeout: 25_000,
  });
  await vietnameseClassification.scrollIntoViewIfNeeded();
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-vat-mobile.png"),
  });
});

test("keeps classifications unavailable after the pilot period", async ({ page, context }) => {
  const fixture = await invoiceTransport(context, {
    vietnameseVat: { profile, invoiceDate: "2027-01-01" },
  });
  await page.goto(editUrl);
  await expect(
    page.getByRole("status").filter({ hasText: "November and December 2026" })
  ).toBeVisible({ timeout: 25_000 });
  await expect(
    page.getByRole("combobox", { name: "Vietnamese VAT classification 1" })
  ).toBeDisabled();
  expect(fixture.requests).not.toContain("/api/bff/invoices/vietnam-vat/profile");
});
