import { expect, test } from "@playwright/test";
import type { FinanceRegisterRecord, ListFinanceRegisterOutput } from "@corely/contracts";
import { ClaimsApiState, open } from "../expense-claims/claims-mock";

const pending: FinanceRegisterRecord = {
  source: "VENDOR_BILL",
  id: "vendor-partial",
  label: "BILL-1932",
  counterparty: "Synthetic Stationery",
  date: "2026-03-16",
  amountMinor: 620000,
  currency: "VND",
  amountScale: 0,
  nextAction: "RECORD_PAYMENT",
  responsibleRole: "FINANCE",
  overdue: true,
  reviewStatus: "APPROVED",
  paymentStatus: "PARTIAL",
  filingStatus: "NOT_EXPORTED",
  register: {
    reference: "BILL-1932",
    invoiceNumber: "INV-1932-A",
    category: "Office supplies",
    description: "Synthetic workbooks",
    receivedAt: "2026-03-18T10:00:00.000Z",
    invoiceDate: "2026-03-16",
    dueDate: "2026-04-04",
    outstandingMinor: 180000,
    paymentMethod: "BANK_TRANSFER",
    paymentDate: "2026-04-01",
    paymentReference: "SYN-0902",
    submittedBy: "Synthetic operator",
    assignedReviewer: "Synthetic reviewer",
    ownerStatus: "PARTIALLY_PAID",
    hasDocuments: true,
    hasPaymentHistory: true,
  },
};
const expense: FinanceRegisterRecord = {
  ...pending,
  id: "paid-expense",
  source: "EXPENSE",
  label: null,
  counterparty: "Synthetic Rail",
  currency: "EUR",
  amountScale: 2,
  amountMinor: 1925,
  nextAction: null,
  overdue: null,
  paymentStatus: "SETTLED",
  filingStatus: null,
  register: {
    ...pending.register,
    reference: null,
    invoiceNumber: null,
    category: "Travel",
    description: "Synthetic rail visit",
    outstandingMinor: 0,
    ownerStatus: "PAID",
    dueDate: null,
    paymentMethod: null,
    paymentDate: null,
    paymentReference: null,
    assignedReviewer: null,
    hasDocuments: false,
    hasPaymentHistory: false,
  },
};

test("desktop uses the owner export, scopes results and paginates history", async ({
  browser,
}, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "bookkeeper");
  let exported = false;
  await page.route("**/api/purchasing/vendor-bill-exports", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { items: [] } });
    expect(route.request().headers()["x-idempotency-key"]).toBeTruthy();
    expect(route.request().postDataJSON()).toEqual({ billIds: [pending.id] });
    exported = true;
    return route.fulfill({
      json: {
        formatVersion: 1,
        id: "a".repeat(64),
        workspaceId: "workspace-a",
        preparedBy: "user-bea",
        preparedAt: "2026-03-18T10:00:00.000Z",
        rows: [],
        skipped: [{ billId: pending.id, reason: "ALREADY_EXPORTED" }],
      },
    });
  });
  await page.route(
    (url) => url.pathname === "/api/finance-inbox/register",
    (route) => {
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      const filter = new URL(route.request().url()).searchParams;
      const items = filter.get("cursor")
        ? [expense]
        : filter.get("status") === "OPEN"
          ? [pending]
          : [pending, expense];
      const result: ListFinanceRegisterOutput = {
        items,
        nextCursor: filter.get("cursor") ? null : "fixture-page-two",
        sources: {
          VENDOR_BILL: "AVAILABLE",
          EXPENSE: "AVAILABLE",
          CLAIM: "AVAILABLE",
          RECEIPT_DRAFT: "UNAVAILABLE",
        },
        pageTotals: items.map((record) => ({
          currency: record.currency!,
          scale: record.amountScale,
          amountMinor: String(record.amountMinor),
          outstandingMinor: String(record.register.outstandingMinor),
        })),
      };
      return route.fulfill({ json: result });
    }
  );
  await page.goto("/purchasing/finance-inbox?view=register");
  await expect(page.getByRole("heading", { name: "Finance register" })).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByText("INV-1932-A")).toBeVisible();
  const totals = page.getByRole("region", { name: "Page totals by currency" });
  await expect(totals.getByRole("listitem")).toHaveText([
    "VND 620000 · Outstanding 180000",
    "EUR 19.25 · Outstanding 0.00",
  ]);
  await table.locator("summary").first().click();
  await expect(table.getByRole("link", { name: "View payment history" })).toHaveAttribute(
    "href",
    "/purchasing/vendor-bills/vendor-partial#payment-history"
  );
  await expect(table.getByText("SYN-0902")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("finance-register-desktop.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Export vendor bills" }).click();
  await page.getByRole("checkbox", { name: /INV-1932-A/ }).check();
  await page.getByRole("button", { name: "Prepare export" }).click();
  await expect(page.getByText("Already included in an earlier batch")).toBeVisible();
  expect(exported).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("finance-register-export.png"),
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await page.getByRole("combobox", { name: "Payment status", exact: true }).selectOption("OPEN");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(table.getByRole("link", { name: "Synthetic Rail", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(table.getByRole("link", { name: "Synthetic Rail", exact: true })).toBeVisible();
  await expect(totals.getByRole("listitem")).toHaveText(["EUR 19.25 · Outstanding 0.00"]);
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(table.getByText("INV-1932-A")).toBeVisible();
  await page.context().close();
});

test("phone uses owner-visible cards in an Expenses-only workspace", async ({
  browser,
}, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "employee", { mobile: true });
  await page.route(
    (url) => url.pathname === "/api/finance-inbox/register",
    (route) =>
      route.fulfill({
        json: {
          items: [expense],
          nextCursor: null,
          sources: {
            VENDOR_BILL: "UNAVAILABLE",
            EXPENSE: "AVAILABLE",
            CLAIM: "UNAVAILABLE",
            RECEIPT_DRAFT: "AVAILABLE",
          },
          pageTotals: [{ currency: "EUR", scale: 2, amountMinor: "1925", outstandingMinor: "0" }],
        } satisfies ListFinanceRegisterOutput,
      })
  );
  await page.goto("/expenses/finance-inbox?view=register");
  await expect(page.getByRole("link", { name: "Synthetic Rail" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export vendor bills" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Claim accounting exports" })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Supplier bill" })).toHaveCount(0);
  await page.getByText("Details", { exact: true }).filter({ visible: true }).click();
  await expect(page.getByText("Synthetic rail visit").filter({ visible: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({
    path: testInfo.outputPath("finance-register-phone.png"),
    fullPage: true,
  });
  await page.context().close();
});
