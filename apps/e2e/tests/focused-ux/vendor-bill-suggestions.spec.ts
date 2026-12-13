import { expect, test } from "@playwright/test";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const iso = "2026-12-13T10:00:00.000Z";
const draft = {
  id: "synthetic-suggestion-bill",
  tenantId: "tenant-a",
  billNumber: null,
  status: "DRAFT",
  sourceFilename: "test-invoice.xml",
  supplierPartyId: "saved-supplier",
  billDate: null,
  dueDate: null,
  currency: null,
  lineItems: [],
  totals: { subtotalCents: 0, taxCents: 0, totalCents: 0, paidCents: 0, dueCents: 0 },
  createdAt: iso,
  updatedAt: iso,
};

test("previews suggestions, applies only the selected field and shows possible duplicates", async ({
  page,
  context,
}, info) => {
  const locale =
    info.project.name === "de" || info.project.name === "vi" ? info.project.name : "en";
  const copy = { en, de, vi }[locale].purchasing.billSuggestions;
  await legacyInvoiceTransport(context);
  await context.addInitScript((language) => {
    localStorage.setItem("Corely One ERP-language", language);
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  }, locale);
  await page.setViewportSize(
    locale === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  const base = `/api/purchasing/vendor-bills/${draft.id}`;
  let saved = 0;
  await context.route(
    (url) => url.pathname === base,
    (route) => {
      if (route.request().method() === "PATCH") {
        saved++;
      }
      return route.fulfill({ json: { vendorBill: draft } });
    }
  );
  await context.route(
    (url) => url.pathname === "/api/purchasing/vendor-bill-money-basis",
    (route) => route.fulfill({ json: { wholeDongForVnd: false } })
  );
  await context.route(
    (url) => url.pathname === "/api/purchasing/suppliers",
    (route) =>
      route.fulfill({
        json: { suppliers: [{ id: "edited-supplier", displayName: "Example supplier" }] },
      })
  );
  await context.route(
    (url) => url.pathname === `${base}/suggestions`,
    (route) => {
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      return route.fulfill({
        json: {
          revision: iso,
          sourceFilename: draft.sourceFilename,
          method: "XML",
          suggestions: [
            { field: "billNumber", value: "SUP-42", evidence: "Invoice/ID", uncertain: true },
            {
              field: "reportedTotal",
              value: "250.00",
              evidence: "Invoice/LegalMonetaryTotal/PayableAmount",
              uncertain: false,
            },
          ],
        },
      });
    }
  );
  await context.route(
    (url) => url.pathname === `${base}/comparisons`,
    (route) => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      expect(route.request().postDataJSON()).toMatchObject({
        supplierPartyId: "edited-supplier",
        billNumber: "SUP-42",
        currency: "EUR",
      });
      return route.fulfill({
        json: {
          duplicates: [
            {
              id: "synthetic-possible-duplicate",
              billNumber: "SUP-41",
              billDate: "2026-12-12",
              totalCents: 25000,
              currency: "EUR",
              amountScale: null,
              matches: ["SUPPLIER_AND_TOTAL"],
            },
          ],
          purchaseOrder: {
            id: "synthetic-po",
            number: "PO-21",
            currency: "EUR",
            totalCents: 50000,
            comparison: "LOWER_TOTAL",
          },
        },
      });
    }
  );

  await page.goto(`http://127.0.0.1:5192/purchasing/vendor-bills/${draft.id}`);
  await page.getByRole("button", { name: copy.readXml }).click();
  await expect(page.getByText(copy.uncertain, { exact: true })).toBeVisible();
  const visibleNumber = page.locator("#bill-number");
  await expect(visibleNumber).toHaveValue("");
  await page
    .getByRole("button", { name: copy.use.replace("{{field}}", copy.fields.billNumber) })
    .click();
  await expect(visibleNumber).toHaveValue("SUP-42");
  await page.locator("#bill-supplier").selectOption("edited-supplier");
  await page.locator("#bill-currency").fill("EUR");
  expect(saved).toBe(0);
  await page.getByRole("button", { name: copy.compare }).click();
  await expect(page.getByRole("link", { name: "SUP-41" })).toBeVisible();
  await expect(page.getByText(copy.LOWER_TOTAL)).toBeVisible();
  const heading = page.getByRole("heading", { name: copy.title });
  await heading
    .locator("..")
    .screenshot({ path: info.outputPath("vendor-bill-suggestions.png"), animations: "disabled" });
  await visibleNumber.fill("SUP-43");
  await expect(page.getByRole("link", { name: "SUP-41" })).toHaveCount(0);
});
