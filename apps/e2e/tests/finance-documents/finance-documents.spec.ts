import { expect, test } from "@playwright/test";
import { invoiceFixture } from "../focused-invoice/invoice-fixture";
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
  let failSupplierLookup = true;
  await context.route(
    (url) => url.pathname === "/api/purchasing/suppliers",
    (route) => {
      const search = new URL(route.request().url()).searchParams.get("search");
      if (search === "Example" && failSupplierLookup) {
        return route.fulfill({ status: 503, json: { message: "Synthetic supplier outage" } });
      }
      return route.fulfill({
        json: {
          suppliers:
            search === "Example" ? [{ id: "supplier-953", displayName: "Example Supplies" }] : [],
        },
      });
    }
  );
  let filtered = false;
  let generated = false;
  let failList = true;
  let failDetail = true;
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const req = route.request();
      expect(req.headers()["x-workspace-id"]).toBe("workspace-a");
      const { pathname, searchParams } = new URL(req.url());
      if (pathname === prefix) {
        if (failList) {
          return route.fulfill({ status: 503, json: { message: "Synthetic list outage" } });
        }
        filtered =
          searchParams.get("search") === "INV-2026" &&
          searchParams.get("supplierId") === "supplier-953";
        return route.fulfill({ json: { items: filtered ? [vendor] : [], nextCursor: null } });
      }
      if (pathname === `${prefix}/supplier/${vendor.id}`) {
        if (failDetail) {
          return route.fulfill({ status: 503, json: { message: "Synthetic detail outage" } });
        }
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
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  failList = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByLabel("Search references and names").fill("INV-2026");
  await page.getByLabel("Search suppliers").fill("Example");
  await expect(page.getByRole("alert").filter({ hasText: "Something went wrong" })).toBeVisible();
  failSupplierLookup = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByLabel("Supplier", { exact: true }).selectOption({ label: "Example Supplies" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("INV-2026-42 · Example Supplies")).toBeVisible();
  expect(filtered).toBe(true);
  await page.getByRole("button", { name: "View documents" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
  failDetail = false;
  await dialog.getByRole("button", { name: "Try again" }).click();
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

  await page.evaluate(() => {
    window.open = () => null;
  });
  await dialog
    .getByRole("listitem")
    .filter({ hasText: original.title })
    .getByRole("button", { name: "Download" })
    .click();
  await expect(page).toHaveURL(/original.pdf/);
  await page.goto(`/finance/documents?source=supplier&recordId=${vendor.id}`);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await page.getByRole("button", { name: "Generate payment PDF" }).click();
  await expect(page).toHaveURL(/payment.pdf/);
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

test("links to documents from an issued invoice without exposing its storage key", async ({
  context,
  page,
}) => {
  const invoice = { ...invoiceFixture(), status: "ISSUED", issuedAt: stamp };
  await context.route(
    (url) => url.pathname === `/api/invoices/${invoice.id}`,
    (route) => route.fulfill({ json: { invoice } })
  );
  await page.goto(`/invoices/${invoice.id}`);
  const documents = page.getByRole("button", { name: "Finance documents" });
  await expect(documents).toBeVisible();
  await documents.click();
  await expect(page).toHaveURL(`/finance/documents?source=invoice&recordId=${invoice.id}`);
});

test("keeps the original and the editor in the same receipt-inbox column", async ({
  context,
  page,
}, info) => {
  const receipt = {
    id: "receipt-953",
    filename: "example-receipt.pdf",
    receivedAt: stamp,
    claimantUserId: "user-a",
    submittedExpenseId: null,
    merchant: "Example supplier",
    expenseDate: "2026-11-19",
    amountCents: 500,
    currency: "EUR",
    category: "Supplies",
  };
  await context.route(
    (url) => url.pathname.endsWith("/expense-receipts"),
    (route) => route.fulfill({ json: { items: [receipt], nextCursor: null, canReview: true } })
  );
  await context.route(
    (url) => url.pathname.endsWith(`/expense-receipts/${receipt.id}`),
    (route) => route.fulfill({ json: receipt })
  );
  await page.goto(`/expenses/receipt-inbox?receipt=${receipt.id}`);
  const inbox = page.getByRole("button", { name: /example-receipt.pdf/ });
  const editor = page.getByRole("region", { name: "Receipt", exact: true });
  const docs = editor.getByRole("link", { name: "View documents" });
  await expect(docs).toHaveAttribute(
    "href",
    `/finance/documents?source=expense&recordId=${receipt.id}`
  );
  await expect(editor.getByLabel("Merchant")).toHaveValue("Example supplier");
  const desktopInbox = await inbox.boundingBox();
  const desktopEditor = await editor.boundingBox();
  expect(desktopEditor?.x).toBeGreaterThan((desktopInbox?.x ?? 0) + (desktopInbox?.width ?? 0));

  await page.screenshot({ path: info.outputPath("desktop-receipt-editor.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(docs).toBeVisible();
  await expect(editor.getByLabel("Merchant")).toHaveValue("Example supplier");
  expect((await editor.boundingBox())?.y).toBeLessThan((await inbox.boundingBox())?.y ?? 0);
});

test("opens privately attached receipts from an ordinary expense", async ({
  context,
  page,
}, info) => {
  const expense = {
    id: "ordinary-expense-953",
    tenantId: "workspace-a",
    merchantName: "Example printer",
    status: "DRAFT",
    currency: "EUR",
    expenseDate: "2026-11-19",
    totalAmountCents: 500,
    createdAt: stamp,
    updatedAt: stamp,
    lines: [],
  };
  const id = `manual:${expense.id}`;
  await context.route(
    (url) =>
      ["/api/platform/dimensions/types", "/api/customization/custom-fields"].includes(url.pathname),
    (route) => route.fulfill({ json: [] })
  );
  await context.route(
    (url) => url.pathname === `/api/expenses/${expense.id}`,
    (route) => route.fulfill({ json: { expense } })
  );
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      return route.fulfill({
        json:
          path === prefix
            ? { items: [], nextCursor: null }
            : { item: { ...claim, id, recordId: expense.id }, files: [original], paymentPdfs: [] },
      });
    }
  );
  await page.goto(`/expenses/${expense.id}`);
  const link = page.getByRole("link", { name: "View documents" });
  await expect(link).toBeVisible();
  await page.screenshot({ path: info.outputPath("desktop-manual-expense.png") });
  await link.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Original · Revision 1")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open business record" })).toHaveAttribute(
    "href",
    `/expenses/${expense.id}`
  );
});

test("finds a supporting-only expense by its filename and opens its evidence", async ({
  context,
  page,
}, info) => {
  const item = {
    id: "manual:expense-963",
    recordId: "expense-963",
    title: "travel-confirmation.pdf",
    reference: "EXP-963",
    counterparty: "Example Rail",
    category: "Travel",
    date: "2026-11-19",
  };
  const evidence = { ...original, id: "evidence-963", title: item.title, kind: "evidence" };
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const request = route.request();
      expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
      const url = new URL(request.url());
      if (url.pathname === prefix) {
        expect(url.searchParams.get("source")).toBe("expense");
        const found = url.searchParams.get("search") === "travel-confirmation";
        return route.fulfill({ json: { items: found ? [item] : [], nextCursor: null } });
      }
      if (decodeURIComponent(url.pathname) === `${prefix}/expense/${item.id}`) {
        return route.fulfill({ json: { item, files: [evidence], paymentPdfs: [] } });
      }
      return route.fulfill({ status: 404 });
    }
  );
  await page.goto("/finance/documents?source=expense");
  await expect(page.getByText("No documents match these filters on this page.")).toBeVisible();
  await page.getByLabel("Search references and names").fill("travel-confirmation");
  await page.getByRole("button", { name: "Apply filters" }).click();
  const row = page.getByRole("row").filter({ hasText: item.title });
  await expect(row.getByText("EXP-963 · Example Rail")).toBeVisible();
  await page.screenshot({ path: info.outputPath("desktop-supporting-expense-search.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await row.getByRole("button", { name: "View documents" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Supporting evidence · Revision 1")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open business record" })).toHaveAttribute(
    "href",
    `/expenses/${item.recordId}`
  );
  await page.screenshot({ path: info.outputPath("phone-supporting-expense-detail.png") });
});
