import { expect, test } from "@playwright/test";
import type { PurchaseOrderDto } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

test("shows the vendor recipient and queues the reviewed invoice request", async ({
  page,
  context,
}, info) => {
  const origin = process.env.PURCHASING_E2E_ORIGIN ?? "http://127.0.0.1:5192";
  const order: PurchaseOrderDto = {
    id: "synthetic-order",
    tenantId: "tenant-a",
    poNumber: "PO-1042",
    status: "APPROVED",
    supplierPartyId: "synthetic-supplier",
    currency: "EUR",
    lineItems: [],
    totals: { subtotalCents: 5000, taxCents: 0, totalCents: 5000 },
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  };
  const path = `/purchasing/purchase-orders/${order.id}`;
  const recipient = "invitation@example.invalid";
  const updatedRecipient = "billing@example.invalid";
  const subject = "December development invoice";
  let queued = false;
  let stale = true;
  await legacyInvoiceTransport(context);
  await page.addInitScript(() => localStorage.setItem("Corely One ERP-language", "en"));
  await page.route(
    (url) => url.pathname === "/api" + path,
    (route) => route.fulfill({ json: { purchaseOrder: order } })
  );
  await page.route(
    (url) =>
      url.pathname === `/api${path}/invoice-request` ||
      url.pathname === `/api${path}/invoice-request/send`,
    async (route) => {
      if (route.request().method() === "POST") {
        expect(new URL(route.request().url()).pathname).toBe(`/api${path}/invoice-request/send`);
        if (stale) {
          expect(route.request().postDataJSON().recipient).toBe(recipient);
          stale = false;
          await route.fulfill({ status: 409, json: { message: "Supplier email changed" } });
          return;
        }
        expect(route.request().postDataJSON()).toEqual({
          recipient: updatedRecipient,
          subject,
          message: "Please include your payment instructions.",
        });
        queued = true;
      }
      await route.fulfill({
        json: {
          supplierEmail: stale ? recipient : updatedRecipient,
          canRequest: !queued,
          request: queued
            ? {
                recipient: updatedRecipient,
                state: "QUEUED",
                expiresAt: "2027-01-15T00:00:00.000Z",
                vendorBillId: null,
              }
            : null,
        },
      });
    }
  );
  await page.goto(origin + path);
  await page.getByRole("button", { name: "Send invoice request" }).press("Enter");
  const composer = page.getByRole("dialog");
  await expect(composer.getByLabel("To", { exact: true })).toHaveValue(recipient);
  await composer.getByLabel("Subject").fill(subject);
  await composer.getByLabel("Message").fill("Please include your payment instructions.");
  await page.screenshot({ path: info.outputPath("request-composer.png"), animations: "disabled" });
  await composer.getByRole("button", { name: "Send invoice request" }).click();
  await expect(composer.getByRole("alert")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("request-stale-recipient.png"),
    animations: "disabled",
  });
  await composer.getByRole("button", { name: "Try again" }).click();
  await expect(composer.getByLabel("To", { exact: true })).toHaveValue(updatedRecipient);
  await expect(composer.getByLabel("Subject")).toHaveValue(subject);
  await expect(composer.getByLabel("Message")).toHaveValue(
    "Please include your payment instructions."
  );
  await composer.getByRole("button", { name: "Send invoice request" }).click();
  await expect(composer).toHaveCount(0);
  await expect(page.getByText("Email queued.", { exact: true })).toBeVisible();
});

test("submits a supplier invoice from an order with a blank line description", async ({
  page,
}, info) => {
  const origin = process.env.PURCHASING_E2E_ORIGIN ?? "http://127.0.0.1:5192";
  await page.addInitScript(() => localStorage.setItem("Corely One ERP-language", "en"));
  await page.setViewportSize(
    info.project.name === "en" ? { width: 1440, height: 900 } : { width: 390, height: 844 }
  );
  const token = `00000000-0000-4000-8000-000000000910.${"a".repeat(43)}`;
  const nextToken = `00000000-0000-4000-8000-000000000911.${"b".repeat(43)}`;
  const reviewSwitch = info.project.name === "en";
  const alreadySubmitted = info.project.name === "de";
  const deferred = Promise.withResolvers<void>();
  await page.route("**/public/supplier-invoice-requests/review", (route) =>
    route.fulfill({
      json: {
        submitted: false,
        buyerName: "Example Buyer",
        orderReference: route.request().postDataJSON().token === nextToken ? "PO-2042" : "PO-1042",
        currency: "EUR",
        ...(route.request().postDataJSON().token === nextToken
          ? {}
          : { billingAddress: "12 Example Street, 10115 Berlin, DE", vatId: "DE123456789" }),
        supplierName: "Example Supplier",
        billingEmail: "invitation@example.invalid",
        lineItems: [
          { description: "", quantity: 2, unitCostCents: 5000 },
          { description: "Support", quantity: 1, unitCostCents: 0, unitPriceUnset: true },
          { description: "Included setup", quantity: 1, unitCostCents: 0 },
        ],
      },
    })
  );
  await page.route("**/public/supplier-invoice-requests/submit", async (route) => {
    const body = route.request().postData() ?? "";
    expect(body).toContain('"billingEmail":"accounts@example.invalid"');
    expect(body).toContain('"billingAddress":"24 Updated Street, 10115 Berlin, DE"');
    expect(body).not.toContain('"vatId"');
    expect(body).toContain('"method":"LOCAL"');
    expect(body).toContain('"bankName":"Example Bank"');
    expect(body).toContain('"accountNumber":"00001234"');
    expect(body).toContain('"description":"Software development"');
    expect(body).toContain('"quantity":2');
    expect(body).toContain('"unitCostCents":5000');
    expect(body).toContain('{"description":"Support","quantity":1,"unitCostCents":2750}');
    expect(body).toContain('filename="development.pdf"');
    if (reviewSwitch) {
      await deferred.promise;
    }
    await route.fulfill({
      json: { submitted: true, ...(alreadySubmitted ? { alreadySubmitted: true } : {}) },
    });
  });
  await page.goto(`${origin}/supplier/invoice-request#${token}`);
  const address = page.getByLabel("Billing address");
  const vatId = page.getByLabel("VAT ID (optional)");
  const email = page.getByLabel("Billing email");
  await expect(address).toHaveValue("12 Example Street, 10115 Berlin, DE", { timeout: 25_000 });
  await expect(page.getByLabel("Supplier legal name")).toHaveValue("Example Supplier");
  await expect(address).toHaveAttribute("type", "text");
  await expect(vatId).toHaveValue("DE123456789");
  await page.screenshot({ path: info.outputPath("billing-prefill.png"), animations: "disabled" });
  await expect(email).toHaveValue("invitation@example.invalid", { timeout: 25_000 });
  const firstItem = page.getByRole("group", { name: "Item 1" });
  const secondItem = page.getByRole("group", { name: "Item 2" });
  const description = firstItem.getByLabel("Description", { exact: true });
  await expect(description).toHaveValue("");
  await expect(description).toHaveAttribute("required", "");
  await expect(firstItem.getByLabel("Quantity", { exact: true })).toHaveValue("2");
  await expect(firstItem.getByLabel("Unit price (EUR)", { exact: true })).toHaveValue("50.00");
  const supplierPrice = secondItem.getByLabel("Unit price (EUR)", { exact: true });
  await expect(supplierPrice).toHaveValue("");
  await expect(
    page.getByRole("group", { name: "Item 3" }).getByLabel("Unit price (EUR)", { exact: true })
  ).toHaveValue("0.00");
  await supplierPrice.fill("27.50");
  await page.screenshot({
    path: info.outputPath("blank-order-line.png"),
    fullPage: true,
    animations: "disabled",
  });
  await description.fill("Software development");
  await email.fill("accounts@example.invalid");
  await address.fill("24 Updated Street, 10115 Berlin, DE");
  await vatId.clear();
  await page.getByLabel("Invoice number").fill("INV-1042");
  await page.getByLabel("Invoice date").fill("2026-12-01");
  await page.getByLabel("Due date").fill("2026-12-31");
  await page.getByLabel("Upload original invoice").setInputFiles({
    name: "development.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("Synthetic browser transport fixture"),
  });
  await expect(page.getByLabel("IBAN", { exact: true })).toBeVisible();
  const bankName = page.getByLabel("Bank name (optional)");
  await expect(bankName).toBeVisible();
  await page.getByLabel("Payment method").selectOption("LOCAL");
  await expect(page.getByRole("option", { name: "Bank transfer", exact: true })).toBeAttached();
  await expect(page.getByLabel("IBAN", { exact: true })).toHaveCount(0);
  await bankName.fill("Example Bank");
  await page.getByLabel("Bank country").fill("United States");
  await page.getByLabel("Account holder").fill("Example Supplier");
  await page.getByLabel("Account number").fill("00001234");
  await page.getByLabel("Routing code (if applicable)").fill("TEST-ROUTING");
  await page.screenshot({
    path: info.outputPath("supplier-form.png"),
    fullPage: true,
    animations: "disabled",
  });
  const submitButton = page.getByRole("button", { name: "Submit invoice" });
  if (reviewSwitch) {
    const upload = page.waitForRequest("**/public/supplier-invoice-requests/submit");
    await submitButton.click();
    await upload;
    await page.evaluate((linkToken) => {
      window.location.hash = linkToken;
    }, nextToken);
    try {
      await expect(page.getByText(/PO-2042/)).toBeVisible();
      await expect(address).toHaveValue("");
      await expect(vatId).toHaveValue("");
    } finally {
      deferred.resolve();
    }
    const response = await (await upload).response();
    await response?.finished();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );
    await expect(page.getByText(/PO-2042/)).toBeVisible();
    await expect(submitButton).toBeVisible();
  } else {
    await submitButton.click();
    await expect(page.getByRole("status")).toContainText(
      alreadySubmitted ? "Your changes were not saved" : "Your invoice was submitted"
    );
  }
});
