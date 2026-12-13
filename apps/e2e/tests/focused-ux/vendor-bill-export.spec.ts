import { expect, test } from "@playwright/test";
import type { VendorBillDto, VendorBillExportBatch } from "@corely/contracts";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const iso = "2026-12-13T10:00:00.000Z";
const bill: VendorBillDto = {
  id: "synthetic-export-bill",
  tenantId: "tenant-a",
  sourceFilename: "test-invoice.pdf",
  billNumber: "INV-42",
  status: "APPROVED",
  supplierPartyId: "supplier-42",
  billDate: "2026-12-09",
  dueDate: "2026-12-15",
  currency: "EUR",
  lineItems: [{ id: "line-42", description: "Synthetic goods", quantity: 1, unitCostCents: 5000 }],
  totals: { subtotalCents: 5000, taxCents: 0, totalCents: 5000, dueCents: 5000, paidCents: 0 },
  createdAt: iso,
  updatedAt: iso,
};
const otherBill = { ...bill, id: "synthetic-export-skipped", billNumber: "INV-43" };
const batch: VendorBillExportBatch = {
  formatVersion: 1,
  id: "a".repeat(64),
  workspaceId: "workspace-a",
  preparedBy: "user-a",
  preparedAt: iso,
  rows: [
    {
      rowId: "b".repeat(64),
      sourceDigest: "c".repeat(64),
      replacesBatchId: null,
      replacesRowId: null,
      billId: bill.id,
      supplierId: "supplier-42",
      billNumber: bill.billNumber,
      billDate: bill.billDate,
      dueDate: bill.dueDate,
      currency: "EUR",
      amountScale: 2,
      status: "APPROVED",
      originalName: "test-invoice.pdf",
      revision: iso,
      accounted: false,
      originalMinor: 5000,
      liabilityMinor: 5000,
      settledMinor: 0,
      dueMinor: 5000,
      liabilityChangeMinor: 5000,
    },
  ],
  skipped: [{ billId: otherBill.id, reason: "ALREADY_EXPORTED" }],
};

test("prepares a bill ZIP, reports a skipped row, and downloads the frozen batch", async ({
  page,
  context,
}, info) => {
  const locale =
    info.project.name === "de" || info.project.name === "vi" ? info.project.name : "en";
  const copy = { en, de, vi }[locale].purchasing.billExport;
  await legacyInvoiceTransport(context);
  await context.addInitScript((language) => {
    localStorage.setItem("Corely One ERP-language", language);
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  }, locale);
  await page.setViewportSize(
    locale === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await context.route(
    (url) => url.pathname === "/api/purchasing/vendor-bills",
    (route) => route.fulfill({ json: { items: [bill, otherBill] } })
  );
  const base = "/api/purchasing/vendor-bill-exports";
  await context.route(
    (url) => url.pathname === base,
    (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
        expect(request.headers()["x-idempotency-key"]).toBeTruthy();
        expect(request.postDataJSON()).toEqual({ billIds: [bill.id, otherBill.id] });
        return route.fulfill({ json: batch });
      }
      return route.fulfill({ json: { items: [] } });
    }
  );
  await context.route(
    (url) => url.pathname === `${base}/${batch.id}/archive`,
    (route) => {
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      expect(route.request().method()).toBe("POST");
      return route.fulfill({
        contentType: "application/zip",
        body: Buffer.from("synthetic browser fixture"),
      });
    }
  );
  await page.goto("http://127.0.0.1:5192/purchasing/vendor-bills");
  await page.getByRole("button", { name: copy.title }).click({ timeout: 25_000 });
  const dialog = page.getByRole("dialog", { name: copy.title });
  await expect(dialog.getByRole("button", { name: copy.prepare })).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /INV-42/ }).check();
  await dialog.getByRole("checkbox", { name: /INV-43/ }).check();
  await dialog.getByRole("button", { name: copy.prepare }).click();
  await expect(dialog.getByText(copy.skips.ALREADY_EXPORTED, { exact: false })).toBeVisible();
  await dialog.screenshot({
    path: info.outputPath("vendor-bill-export.png"),
    animations: "disabled",
  });
  const downloaded = page.waitForEvent("download");
  await dialog.getByRole("button", { name: copy.download }).click();
  expect((await downloaded).suggestedFilename()).toBe("vendor-bills-aaaaaaaaaaaaaaaa.zip");
});
