import { expect, test } from "@playwright/test";
import type { PurchaseOrderDto } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const copy = {
  en: {
    title: "Purchase orders",
    empty: "No purchase orders",
    newOrder: "New purchase order",
    draft: "Create draft",
    cancel: "Cancel",
    view: "View",
    number: "Order number",
    status: "Sent",
    actions: "Actions",
    receive: "Mark received",
    detail: "Purchase order",
    ai: "Create with AI",
    send: "Send",
    bills: "Vendor bills",
  },
  de: {
    title: "Bestellungen",
    empty: "Keine Bestellungen",
    newOrder: "Neue Bestellung",
    draft: "Entwurf erstellen",
    cancel: "Abbrechen",
    view: "Ansehen",
    number: "Bestellnummer",
    status: "Gesendet",
    actions: "Aktionen",
    receive: "Als erhalten markieren",
    detail: "Bestellung",
    ai: "Mit KI erstellen",
    send: "Senden",
    bills: "Eingangsrechnungen",
  },
  vi: {
    title: "Đơn mua hàng",
    empty: "Chưa có đơn mua hàng",
    newOrder: "Tạo đơn mua hàng",
    draft: "Tạo bản nháp",
    cancel: "Hủy",
    view: "Xem",
    number: "Số đơn hàng",
    status: "Đã gửi",
    actions: "Thao tác",
    receive: "Đánh dấu đã nhận",
    detail: "Đơn mua hàng",
    ai: "Tạo bằng AI",
    send: "Gửi",
    bills: "Hóa đơn nhà cung cấp",
  },
  fr: {
    title: "Bons de commande",
    empty: "Aucun bon de commande",
    newOrder: "Nouveau bon de commande",
    draft: "Créer le brouillon",
    cancel: "Annuler",
    view: "Voir",
    number: "Numéro de commande",
    status: "Envoyé",
    actions: "Actions",
    receive: "Marquer comme reçu",
    detail: "Bon de commande",
    ai: "Créer avec l’IA",
    send: "Envoyer",
    bills: "Factures fournisseurs",
  },
};

const order: PurchaseOrderDto = {
  id: "synthetic-order",
  tenantId: "tenant-a",
  poNumber: "PO-0024",
  status: "SENT",
  supplierPartyId: "synthetic-supplier",
  currency: "EUR",
  expectedDeliveryDate: "2026-12-30",
  lineItems: [],
  totals: { subtotalCents: 5000, taxCents: 0, totalCents: 5000 },
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

test.describe.configure({ timeout: 120_000 });

for (const locale of ["en", "de", "vi", "fr"] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test.skip(() => test.info().project.name !== (locale === "fr" ? "en" : locale));

    test("renders localized purchase orders and adjacent screens", async ({
      page,
      context,
    }, info) => {
      const expected = copy[locale];
      const origin = process.env.PURCHASING_E2E_ORIGIN ?? "http://127.0.0.1:5192";
      const ordersPath = "/purchasing/purchase-orders";
      await legacyInvoiceTransport(context);
      await context.addInitScript((language) => {
        localStorage.setItem("Corely One ERP-language", language);
      }, locale);
      await page.setViewportSize(
        locale === "fr" ? { width: 390, height: 844 } : { width: 1440, height: 900 }
      );
      let orders: PurchaseOrderDto[] = [];
      await context.route(
        (url) => url.pathname === "/api" + ordersPath,
        (route) => route.fulfill({ json: { items: orders } })
      );
      await context.route(
        (url) => url.pathname === `/api${ordersPath}/${order.id}`,
        (route) => route.fulfill({ json: { purchaseOrder: order } })
      );

      await page.goto(origin + ordersPath);
      await expect(page.getByRole("heading", { name: expected.title, exact: true })).toBeVisible({
        timeout: 25000,
      });
      await expect(page.getByText(expected.empty, { exact: true })).toBeVisible();
      await expect(page.locator("main")).not.toContainText(/purchasing\.[a-z]+\./i);
      await page.screenshot({
        path: info.outputPath("purchase-orders-empty.png"),
        animations: "disabled",
      });

      await page.getByRole("button", { name: expected.newOrder }).click();
      await expect(page.getByRole("heading", { name: expected.newOrder })).toBeVisible();
      await expect(page.getByRole("button", { name: expected.draft })).toBeVisible();
      await expect(page.locator("main")).not.toContainText(/purchasing\.[a-z]+\./i);
      await page.screenshot({
        path: info.outputPath("purchase-order-create.png"),
        animations: "disabled",
      });

      orders = [order];
      await page.getByRole("button", { name: expected.cancel, exact: true }).click();
      await expect(page.getByRole("columnheader", { name: expected.number })).toBeVisible();
      const row = page.getByRole("row").filter({ hasText: order.poNumber! });
      await expect(row.getByText(expected.status, { exact: true })).toBeVisible();
      await row.getByRole("button", { name: expected.actions }).press("Enter");
      await expect(page.getByRole("menuitem", { name: expected.receive })).toBeVisible();
      await page.getByRole("menuitem", { name: expected.view, exact: true }).click();
      await expect(page.getByRole("heading", { name: expected.detail, exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: expected.receive })).toBeVisible();
      await expect(page.locator("main")).not.toContainText(/purchasing\.[a-z]+\./i);

      await page.goBack();
      await page.getByRole("button", { name: expected.ai }).click();
      await expect(page.getByRole("button", { name: expected.send, exact: true })).toBeVisible();

      await page.goto(origin + "/purchasing/vendor-bills");
      await expect(page.getByRole("heading", { name: expected.bills, exact: true })).toBeVisible({
        timeout: 25000,
      });
      await expect(page.locator("main")).not.toContainText(/purchasing\.[a-z]+\./i);
    });
  });
}
