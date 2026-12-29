import { expect, test } from "@playwright/test";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const prefix = "/api/finance/documents";
const stamp = "2026-11-19T10:00:00.000Z";
const vendor = {
  id: "bill-953",
  recordId: "bill-953",
  title: "supplier-original.pdf",
  reference: "INV-2026-42",
  counterparty: "Example Supplies",
  category: "Supplier invoice",
  date: "2026-11-19",
};
const claim = {
  id: "claim-953",
  recordId: "claim-953",
  title: "Claim receipts",
  reference: "CL-2026-19",
  counterparty: "Example Café",
  category: "Customer meal",
  date: "2026-11-19",
};
const original = {
  id: "original-953",
  title: "supplier-original.pdf",
  kind: "original",
  contentType: "application/pdf",
  sizeBytes: 512,
  recordedAt: stamp,
  revision: 1,
  current: true,
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAIAAAACWCAAAAAAz2t+RAAAAt0lEQVR42u3cywmAMBAFQKvyYDM2YRUWY2VWkJMFCCF+kw3zzhIH8lyEQIa9cgYAgHYA6dcAAAAAAAAABABMbwYAICTAHAAAaAAwPwiAEgIAAAAAdADY3o8tAAAAAAAIB1ivJ79AOIAOAADEGES5d/wyiL4E6AAAQLA/olqD6EuADgAAAAAAACQnJk5MAAAAAGoDxtKcVy94DgDAZwgAAAAAcAOwXE5vAB0AAAAAAOgf4DIcgEqAA561rqEHGeWmAAAAAElFTkSuQmCC",
  "base64"
);

test.beforeEach(async ({ context }) => {
  await legacyInvoiceTransport(context);
  await context.addInitScript(() => {
    localStorage.setItem("Corely One ERP-language", "en");
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  });
});

test("filters supplier invoices and opens the original and a recorded payment PDF", async ({
  context,
  page,
  baseURL,
}, info) => {
  await context.route(
    (url) => url.pathname === "/api/purchasing/suppliers",
    (route) =>
      route.fulfill({
        json: { suppliers: [{ id: "supplier-953", displayName: "Example Supplies" }] },
      })
  );
  let filtered = false;
  let generated = false;
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const req = route.request();
      expect(req.headers()["x-workspace-id"]).toBe("workspace-a");
      const { pathname, searchParams } = new URL(req.url());
      if (pathname === prefix) {
        filtered =
          searchParams.get("search") === "INV-2026" &&
          searchParams.get("supplierId") === "supplier-953";
        return route.fulfill({ json: { items: filtered ? [vendor] : [], nextCursor: null } });
      }
      if (pathname === `${prefix}/supplier/${vendor.id}`) {
        const paymentFile = {
          ...original,
          id: "payment-953",
          title: "payment-2026-11-20.pdf",
          kind: "generated",
        };
        return route.fulfill({
          json: {
            item: vendor,
            files: generated ? [original, paymentFile] : [original],
            paymentPdfs: [{ id: "payment-953", paidOn: "2026-11-20", reversed: false }],
          },
        });
      }
      if (pathname === `${prefix}/supplier/${vendor.id}/files/${original.id}`) {
        return route.fulfill({ json: { url: `${baseURL}/finance-document-test/original.pdf` } });
      }
      if (pathname === `${prefix}/supplier/${vendor.id}/payments/payment-953/pdf`) {
        expect(req.method()).toBe("POST");
        generated = true;
        return route.fulfill({ json: { url: `${baseURL}/finance-document-test/payment.pdf` } });
      }
      return route.fulfill({ status: 404 });
    }
  );
  await context.route("**/finance-document-test/*.pdf", (route) =>
    route.fulfill({
      contentType: "application/pdf",
      body: Buffer.from("%PDF-1.7\nSynthetic test document\n%%EOF"),
    })
  );
  await page.goto("/finance/documents?source=supplier");
  await page.getByLabel("Search references and names").fill("INV-2026");
  await page.getByLabel("Supplier", { exact: true }).selectOption({ label: "Example Supplies" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("INV-2026-42 · Example Supplies")).toBeVisible();
  expect(filtered).toBe(true);
  await page.getByRole("button", { name: "View documents" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Original · Revision 1")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open business record" })).toHaveAttribute(
    "href",
    "/purchasing/vendor-bills/bill-953"
  );
  const originalPopup = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "Download" }).click();
  const downloaded = await originalPopup;
  await downloaded.waitForURL(/original.pdf/);
  await downloaded.close();
  const paymentPopup = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "Generate payment PDF" }).click();
  const pdfWindow = await paymentPopup;
  await pdfWindow.waitForURL(/payment.pdf/);
  await pdfWindow.close();
  await expect(dialog.getByText("payment-2026-11-20.pdf")).toBeVisible();
  await page.screenshot({ path: info.outputPath("desktop-original-payment.png") });
});

test("previews an earlier private claim receipt on a phone", async ({
  context,
  page,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.route("**/finance-document-test/receipt.png", (route) =>
    route.fulfill({ contentType: "image/png", body: png })
  );
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      if (path === prefix) return route.fulfill({ json: { items: [claim], nextCursor: null } });
      if (path === `${prefix}/claim/${claim.id}`)
        return route.fulfill({
          json: {
            item: claim,
            files: [
              {
                ...original,
                id: "receipt-2",
                title: "Corrected receipt.png",
                contentType: "image/png",
                revision: 2,
              },
              {
                ...original,
                id: "receipt-1",
                title: "Prior receipt.png",
                contentType: "image/png",
                revision: 1,
                current: false,
              },
            ],
            paymentPdfs: [],
          },
        });
      if (path === `${prefix}/claim/${claim.id}/files/receipt-1`)
        return route.fulfill({ json: { url: `${baseURL}/finance-document-test/receipt.png` } });
      return route.fulfill({ status: 404 });
    }
  );
  await page.goto("/finance/documents?source=claim&recordId=claim-953");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Original · Revision 1 · Earlier revision")).toBeVisible();
  await dialog
    .getByRole("listitem")
    .filter({ hasText: "Prior receipt.png" })
    .getByRole("button", { name: "Preview" })
    .click();
  await expect(dialog.getByRole("img", { name: "Prior receipt.png" })).toHaveJSProperty(
    "naturalWidth",
    128
  );
  await expect(dialog.getByRole("link", { name: "Open business record" })).toHaveAttribute(
    "href",
    "/expenses/claims/claim-953"
  );
  await page.screenshot({ path: info.outputPath("phone-receipt-revision.png") });
});
