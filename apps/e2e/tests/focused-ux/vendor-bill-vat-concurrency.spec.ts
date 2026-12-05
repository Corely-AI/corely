import { expect, test } from "@playwright/test";
import type {
  RecordVendorBillVatReviewInput,
  VendorBillDto,
  VendorBillVatReview,
} from "@corely/contracts";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const date = "2026-11-18T07:00:00.000Z";
const bill: VendorBillDto = {
  id: "synthetic-vat-bill",
  tenantId: "tenant-a",
  billNumber: "VAT-FIXTURE-01",
  status: "APPROVED",
  supplierPartyId: "synthetic-supplier",
  billDate: "2026-11-18",
  dueDate: "2026-12-18",
  currency: "VND",
  amountScale: 0,
  lineItems: [
    {
      id: "synthetic-line",
      description: "Synthetic service",
      quantity: 1,
      unitCostCents: 5_500_000,
    },
  ],
  totals: {
    subtotalCents: 5_500_000,
    taxCents: 0,
    totalCents: 5_500_000,
    paidCents: 0,
    dueCents: 5_500_000,
  },
  createdAt: date,
  updatedAt: date,
};
const first: VendorBillVatReview = {
  vendorBillId: bill.id,
  supplierPartyId: "synthetic-supplier",
  taxDate: "2026-11-18",
  billRevision: date,
  currency: "VND",
  ruleVersion: "VN-input-VAT-2026-11",
  vatProfileId: "synthetic-profile",
  version: 1,
  invoiceEvidenceRef: "Synthetic invoice",
  invoiceGrossMinor: 5_500_000,
  inputVatMinor: 500_000,
  supplierDayGrossMinor: 5_500_000,
  deductibleVatMinor: 350_000,
  nonDeductibleVatMinor: 150_000,
  nonCashEvidenceRef: "Synthetic bank evidence",
  reason: "First VAT decision",
  reviewedBy: "synthetic-reviewer",
  reviewedAt: date,
};

test.setTimeout(90_000);

test("an open supplier VAT review cannot overwrite another reviewer's update", async ({
  page,
  context,
}, info) => {
  const projectLocale = info.project.use.locale?.split("-")[0] ?? "en";
  const locale = projectLocale === "de" || projectLocale === "vi" ? projectLocale : "en";
  const translations = { en, de, vi };
  const strings = translations[locale];
  const labels = strings.purchasing.vnVatReview;
  await legacyInvoiceTransport(context);
  await context.addInitScript((language) => {
    localStorage.setItem("Corely One ERP-language", language);
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  }, locale);
  await page.setViewportSize(
    locale === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 980 }
  );
  const base = `/api/purchasing/vendor-bills/${bill.id}`;
  const reviewPath = `${base}/vietnam-vat-review`;
  let review = first;
  const submissions: RecordVendorBillVatReviewInput[] = [];
  await context.route(
    (url) => url.pathname === base,
    (route) => route.fulfill({ json: { vendorBill: bill } })
  );
  await context.route(
    (url) => url.pathname === reviewPath,
    async (route) => {
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      if (route.request().method() === "GET") {
        await route.fulfill({ json: { review, stale: false } });
        return;
      }
      const body = route.request().postDataJSON() as RecordVendorBillVatReviewInput;
      submissions.push(body);
      if (body.expectedVersion !== review.version) {
        await route.fulfill({ status: 409, json: { message: "The supplier VAT review changed." } });
        return;
      }
      review = { ...review, version: review.version + 1, reason: body.reason };
      await route.fulfill({ json: review });
    }
  );

  await page.goto(`http://127.0.0.1:5192/purchasing/vendor-bills/${bill.id}`, {
    waitUntil: "domcontentloaded",
  });
  const edit = page.getByRole("button", { name: labels.review, exact: true });
  await expect(edit).toBeVisible({ timeout: 70_000 });
  await edit.focus();
  await page.keyboard.press("Enter");
  const reason = page.getByRole("textbox", { name: labels.reason, exact: true });
  const form = page.locator("form").filter({ has: reason });
  await expect(reason).toHaveValue(first.reason);
  await reason.fill("My VAT decision");

  review = { ...first, version: 2, reason: "Concurrent VAT decision" };
  const refetched = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === reviewPath && response.request().method() === "GET"
  );
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    window.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    window.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "visibilityState");
  });
  await refetched;
  await expect(reason).toHaveValue("My VAT decision");
  const save = form.getByRole("button", { name: labels.save, exact: true });
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: labels.saveConflict })).toBeVisible();
  expect(submissions).toMatchObject([{ expectedVersion: 1, reason: "My VAT decision" }]);
  await expect(reason).toHaveValue("My VAT decision");
  await form.screenshot({ path: info.outputPath("vat-stale-review.png") });

  await form.getByRole("button", { name: strings.common.cancel, exact: true }).click();
  await edit.click();
  await expect(reason).toHaveValue("Concurrent VAT decision");
  await save.click();
  await expect(edit).toBeVisible();
  expect(submissions[1]).toMatchObject({ expectedVersion: 2, reason: "Concurrent VAT decision" });
});
