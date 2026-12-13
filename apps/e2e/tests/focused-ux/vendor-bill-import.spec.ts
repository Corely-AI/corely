import { expect, test } from "@playwright/test";
import type { VendorBillDto } from "@corely/contracts";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const labels = { en, de, vi };
const draft: VendorBillDto = {
  id: "synthetic-uploaded-bill",
  tenantId: "tenant-a",
  billNumber: null,
  status: "DRAFT",
  sourceFilename: "test-invoice.xml",
  supplierPartyId: null,
  billDate: null,
  dueDate: null,
  currency: null,
  lineItems: [],
  totals: { subtotalCents: 0, taxCents: 0, totalCents: 0, paidCents: 0, dueCents: 0 },
  createdAt: "2026-12-13T10:00:00.000Z",
  updatedAt: "2026-12-13T10:00:00.000Z",
};

test("uploads an invoice original, retries a rejected file and opens the review draft", async ({
  page,
  context,
}, info) => {
  const locale =
    info.project.name === "de" || info.project.name === "vi" ? info.project.name : "en";
  const copy = labels[locale].purchasing;
  const listApi = "/api/purchasing/vendor-bills";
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
    (url) => url.pathname === listApi,
    (route) => route.fulfill({ json: { items: [] } })
  );
  await context.route(
    (url) => url.pathname === `${listApi}/${draft.id}`,
    (route) => route.fulfill({ json: { vendorBill: draft } })
  );
  await context.route(
    (url) => url.pathname === "/api/purchasing/vendor-bill-money-basis",
    (route) => route.fulfill({ json: { wholeDongForVnd: false } })
  );
  let submissions = 0;
  await context.route(
    (url) => url.pathname === `${listApi}/import`,
    (route) => {
      const request = route.request();
      expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
      expect(request.headers()["content-type"]).toContain("multipart/form-data; boundary=");
      expect(request.postData()).toContain(`filename="${draft.sourceFilename}"`);
      submissions++;
      return submissions === 1
        ? route.fulfill({ status: 400, json: { message: "Malformed original" } })
        : route.fulfill({ status: 201, json: { vendorBill: draft } });
    }
  );

  await page.goto("http://127.0.0.1:5192/purchasing/vendor-bills");
  const open = page.getByRole("button", { name: copy.vendorBillImport.action });
  await open.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: copy.vendorBillImport.action });
  const file = dialog.getByLabel(copy.invoiceEmail.original, { exact: true });
  const submit = dialog.getByRole("button", { name: copy.vendorBillImport.review });
  await expect(submit).toBeDisabled();
  await file.setInputFiles({
    name: draft.sourceFilename!,
    mimeType: "application/xml",
    buffer: Buffer.from("<Invoice>"),
  });
  await submit.click();
  await expect(dialog.getByRole("alert")).toHaveText(copy.vendorBillImport.failed);
  await file.setInputFiles({
    name: draft.sourceFilename!,
    mimeType: "application/xml",
    buffer: Buffer.from(
      '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>'
    ),
  });
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("vendor-bill-upload.png"),
    animations: "disabled",
  });
  await submit.click();
  await expect(page).toHaveURL(new RegExp(`/purchasing/vendor-bills/${draft.id}$`));
  await expect(page.getByRole("heading", { name: copy.invoiceEmail.original })).toBeVisible();
  await expect(page.getByText(draft.sourceFilename!, { exact: true }).last()).toBeVisible();
  await page.screenshot({ path: info.outputPath("vendor-bill-draft.png"), animations: "disabled" });
});
