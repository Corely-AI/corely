import { expect, test } from "@playwright/test";
import type { VendorBillDto } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const exportLabel: Record<string, string> = {
  en: "Export PDF",
  de: "Als PDF exportieren",
  vi: "Xuất PDF",
};
const printOptions = { format: "A4", displayHeaderFooter: true } as const;

test("exports the saved vendor bill without the Backoffice controls or unsaved edits", async ({
  page,
  context,
}, info) => {
  const locale = info.project.name;
  const wholeDong = locale === "vi";
  const amount = wholeDong ? 150000 : 3500;
  const bill: VendorBillDto = {
    id: "synthetic-bill",
    tenantId: "tenant-a",
    billNumber: "VB-2026-0024",
    status: "DRAFT",
    supplierPartyId: "synthetic-supplier",
    supplierName: "Linden Paper Supply",
    supplierLocked: true,
    sourceFilename: "supplier-original.pdf",
    billDate: "2026-12-28",
    dueDate: "2027-01-11",
    currency: wholeDong ? "VND" : "EUR",
    amountScale: wholeDong ? 0 : null,
    notes: "Saved invoice request note.",
    supplierInvoiceDetails: {
      supplierPartyId: "synthetic-supplier",
      bankName: "Example Bank",
      currency: wholeDong ? "VND" : "EUR",
      netCents: wholeDong ? amount * 100 : amount,
      details: {
        legalName: "Linden Paper Supply",
        billingAddress: "12 Example Street",
        billingEmail: "billing@example.invalid",
        payment: {
          method: "LOCAL",
          bankCountry: "United States",
          accountHolder: "Linden Paper Supply",
          accountNumber: "00001234",
          routingCode: "TEST-ROUTING",
        },
      },
    },
    lineItems: [
      { id: "paper", description: "Recycled paper", quantity: 2, unitCostCents: amount / 2 },
    ],
    totals: {
      subtotalCents: amount,
      taxCents: 0,
      totalCents: amount,
      paidCents: 0,
      dueCents: amount,
    },
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
  };
  const path = `/purchasing/vendor-bills/${bill.id}`;
  const origin = process.env.PURCHASING_E2E_ORIGIN ?? "http://127.0.0.1:5192";
  await legacyInvoiceTransport(context);
  await context.route(
    (url) => url.pathname === "/api/workspaces",
    (route) =>
      route.fulfill({
        json: {
          workspaces: [
            {
              id: "workspace-a",
              name: "Linden studio",
              legalName: "Linden Studio GmbH",
              legalEntityId: "legal-workspace-a",
              kind: "COMPANY",
              email: "finance@example.invalid",
              address: {
                line1: "18 Example Avenue",
                line2: "Floor 2",
                postalCode: "10115",
                city: "Berlin",
                countryCode: "DE",
              },
              onboardingStatus: "DONE",
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
            },
          ],
        },
      })
  );
  await context.addInitScript((language) => {
    localStorage.setItem("Corely One ERP-language", language);
    window.print = () => document.body.setAttribute("data-print-requested", "true");
  }, locale);
  await context.route(
    (url) => url.pathname === "/api" + path,
    (route) => route.fulfill({ json: { vendorBill: bill } })
  );

  await page.setViewportSize(
    wholeDong ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  );
  await page.goto(origin + path);
  const exportButton = page.getByRole("button", { name: exportLabel[locale], exact: true });
  await expect(exportButton).toBeVisible({ timeout: 25_000 });
  const notes = page.locator("#bill-notes");
  await expect(page.locator("#bill-supplier")).toBeDisabled();
  await expect(page.locator("#bill-supplier")).toHaveValue(bill.supplierName!);
  await expect(notes).toHaveValue(bill.notes!);
  await expect(
    page.locator("#root").getByText("billing@example.invalid", { exact: true })
  ).toBeVisible();
  await notes.fill("Unsaved edit.");
  await page.screenshot({ path: info.outputPath("bill-detail.png"), animations: "disabled" });

  await exportButton.press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-print-requested", "true");
  const printable = page.locator(".vendor-bill-print");
  await expect(printable).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(printable).toBeVisible();
  await expect(page.locator("#root")).toBeHidden();
  const header = printable.locator("header");
  await expect(header.locator(".vendor-bill-print__buyer-label")).not.toBeEmpty();
  await expect(header.getByRole("heading")).toHaveText("Linden Studio GmbH");
  await expect(header.locator("p")).toHaveText("finance@example.invalid");
  await expect(header.locator("address")).toHaveText(
    "18 Example Avenue, Floor 2, 10115 Berlin, DE"
  );
  await expect(printable).toContainText(bill.billNumber!);
  await expect(printable).toContainText(bill.supplierName!);
  await expect(printable).toContainText(bill.notes!);
  await expect(printable).not.toContainText("Unsaved edit.");
  await expect(printable).toContainText("Recycled paper");
  const supplier = printable.locator(".vendor-bill-print__supplier-contact");
  await expect(supplier).toContainText("billing@example.invalid");
  await expect(supplier).toContainText("12 Example Street");
  const balance = printable.locator(".vendor-bill-print__balance");
  await expect(balance).toContainText(bill.currency!);
  const line = printable.getByRole("row").filter({ hasText: "Recycled paper" });
  const lineAmounts = line.getByRole("cell");
  await expect(lineAmounts.nth(1)).toHaveText("2");
  await expect(lineAmounts.nth(2)).toContainText(wholeDong ? /75[.\s]000/ : /17[.,]50/);
  await expect(lineAmounts.nth(3)).toContainText(wholeDong ? /150[.\s]000/ : /35[.,]00/);
  await expect(printable).toContainText("00001234");
  await expect(printable).toContainText("Example Bank");
  await expect(printable).toContainText("TEST-ROUTING");
  await expect(printable).not.toContainText("IBAN");
  await expect(printable).toContainText(wholeDong ? /150[.\s]000/ : /35[.,]00/);

  await page.pdf({ path: info.outputPath("vendor-bill.pdf"), ...printOptions });
  if (locale === "en") {
    bill.status = "VOID";
    bill.totals.taxCents = 500;
    bill.totals.totalCents += bill.totals.taxCents;
    await page.reload();
    await expect(printable.getByText(bill.billNumber!, { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await expect(printable).not.toContainText("Amount due");
    await expect(printable).not.toContainText(/\bVoid\b/);
    await expect(printable).not.toContainText("Payment instructions");
    await expect(printable).toContainText("The supplier's invoice total differs");
    await expect(printable).not.toContainText("00001234");
    await expect(printable).not.toContainText("Example Bank");
    await expect(printable).toContainText(bill.billNumber!);
    await page.pdf({ path: info.outputPath("void-vendor-bill.pdf"), ...printOptions });

    bill.status = "DRAFT";
    bill.lineItems = Array.from({ length: 42 }, (_, index) => ({
      id: `paper-${index + 1}`,
      description: `Recycled paper ${index + 1}`,
      quantity: 1,
      unitCostCents: amount,
    }));
    const total = bill.lineItems.length * amount;
    bill.totals = {
      subtotalCents: total,
      taxCents: 0,
      totalCents: total,
      paidCents: 0,
      dueCents: total,
    };
    bill.supplierInvoiceDetails!.netCents = total;
    await page.reload();
    await expect(printable.getByRole("cell", { name: "Recycled paper 42" })).toBeVisible({
      timeout: 25_000,
    });
    await page.pdf({ path: info.outputPath("multipage-vendor-bill.pdf"), ...printOptions });
  }
});
