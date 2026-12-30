import { expect, test } from "@playwright/test";
import type { FinanceInboxItem, ListFinanceInboxOutput } from "@corely/contracts";
import { ClaimsApiState, open } from "../expense-claims/claims-mock";

const baseRow = {
  date: "2026-12-10",
  label: null,
  amountMinor: 12400,
  currency: "EUR",
  amountScale: 2,
  nextAction: "REVIEW",
  responsibleRole: "REVIEWER",
  overdue: null,
  reviewStatus: "PENDING",
  paymentStatus: null,
  filingStatus: null,
} satisfies Omit<FinanceInboxItem, "source" | "id" | "counterparty">;

test("loads a mixed queue, preserves filters through record detail and retries a source failure", async ({
  browser,
}, testInfo) => {
  const claims = new ClaimsApiState();
  const claim = claims.create(claims.draft({ merchant: "Linden Rail" }));
  const items: FinanceInboxItem[] = [
    {
      ...baseRow,
      source: "VENDOR_BILL",
      id: "bill-a",
      label: "TP-31",
      counterparty: "Tamarind Works",
      currency: "JPY",
      amountScale: 0,
      overdue: true,
      paymentStatus: "OUTSTANDING",
      nextAction: "RECORD_PAYMENT",
    },
    { ...baseRow, source: "CLAIM", id: claim.id, counterparty: "Linden Rail" },
  ];
  const statuses: ListFinanceInboxOutput["sources"] = {
    VENDOR_BILL: "AVAILABLE",
    EXPENSE: "AVAILABLE",
    CLAIM: "AVAILABLE",
    RECEIPT_DRAFT: "UNAVAILABLE",
  };
  const page = await open(browser, claims, "employee");
  let releaseInitial: () => void = () => undefined;
  const initial = new Promise<void>((resolve) => {
    releaseInitial = resolve;
  });
  let first = true;
  let failBills = false;
  await page.route(
    (url) => url.pathname === "/api/finance-inbox",
    async (route) => {
      if (first) {
        first = false;
        await initial;
      }
      const filters = new URL(route.request().url()).searchParams;
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      const q = filters.get("q")?.toLowerCase();
      const source = filters.get("source");
      const response: ListFinanceInboxOutput = {
        items: items.filter(
          (row) =>
            (!failBills || row.source !== "VENDOR_BILL") &&
            (!source || row.source === source) &&
            (!q || row.counterparty?.toLowerCase().includes(q))
        ),
        nextCursor: null,
        sources: { ...statuses, VENDOR_BILL: failBills ? "FAILED" : "AVAILABLE" },
      };
      await route.fulfill({ json: response });
    }
  );

  await page.goto("/purchasing/finance-inbox");
  await expect(page.getByRole("heading", { name: "Finance inbox" })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Loading finance inbox" })
  ).toBeAttached();
  await page.screenshot({
    path: testInfo.outputPath("finance-inbox-loading.png"),
    animations: "disabled",
  });
  await page.getByLabel("Search records").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Source", { exact: true })).toBeFocused();
  releaseInitial();
  await expect(page.getByRole("table").getByText("Tamarind Works")).toBeVisible();
  await expect(page.getByRole("table").getByText("Overdue", { exact: true })).toBeVisible();
  await expect(page.getByText(/Sources unavailable.*Receipt draft/)).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("finance-inbox-desktop.png"),
    animations: "disabled",
  });

  await page.getByLabel("Search records").fill("Linden");
  await page.getByLabel("Source", { exact: true }).selectOption("CLAIM");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("Tamarind Works")).toHaveCount(0);
  await page.getByRole("link", { name: /^Open / }).click();
  await expect(page).toHaveURL(new RegExp(`/expenses/claims/${claim.id}`));
  await page.getByRole("link", { name: "Back to finance inbox" }).click();
  await expect(page.getByLabel("Search records")).toHaveValue("Linden");
  await expect(page.getByLabel("Source", { exact: true })).toHaveValue("CLAIM");

  await page.getByLabel("Search records").fill("no matching record");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("No pending records match these filters.")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("finance-inbox-empty.png"),
    animations: "disabled",
  });
  failBills = true;
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("alert")).toContainText("Could not load Supplier bill");
  await expect(page.getByRole("table").getByText("Linden Rail")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("finance-inbox-partial.png"),
    animations: "disabled",
  });
  failBills = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("table").getByText("Tamarind Works")).toBeVisible();
});

test("shows expense-only work on a phone without sideways scrolling", async ({
  browser,
}, testInfo) => {
  const claims = new ClaimsApiState();
  const page = await open(browser, claims, "employee", { mobile: true });
  const result: ListFinanceInboxOutput = {
    items: [
      { ...baseRow, source: "EXPENSE", id: "expense-phone", counterparty: "Juniper Stationery" },
    ],
    nextCursor: null,
    sources: {
      VENDOR_BILL: "UNAVAILABLE",
      EXPENSE: "AVAILABLE",
      CLAIM: "UNAVAILABLE",
      RECEIPT_DRAFT: "AVAILABLE",
    },
  };
  await page.route(
    (url) => url.pathname === "/api/finance-inbox",
    (route) => route.fulfill({ json: result })
  );
  await page.goto("/expenses/finance-inbox");
  const content = page.getByRole("main");
  await expect(content.getByRole("list").getByText("Juniper Stationery")).toBeVisible();
  await expect(content.getByRole("link", { name: /^Open / })).toHaveAttribute(
    "href",
    "/expenses/expense-phone"
  );
  await expect(page.getByText(/Sources unavailable.*Supplier bill/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("finance-inbox-phone.png"),
    animations: "disabled",
    fullPage: true,
  });
});
test("renders localized payment actions and partial results in Spanish", async ({
  browser,
}, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "employee", { language: "es" });
  await page.route(
    (url) => url.pathname === "/api/finance-inbox",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              ...baseRow,
              source: "EXPENSE",
              id: "approved-localized",
              counterparty: "Estudio Juniper",
              nextAction: "RECORD_PAYMENT",
              responsibleRole: "FINANCE",
              paymentStatus: "OUTSTANDING",
              reviewStatus: "APPROVED",
            },
          ],
          nextCursor: null,
          sources: {
            VENDOR_BILL: "FAILED",
            EXPENSE: "AVAILABLE",
            CLAIM: "UNAVAILABLE",
            RECEIPT_DRAFT: "UNAVAILABLE",
          },
        },
      })
  );
  await page.goto("/expenses/finance-inbox");
  await expect(page.getByRole("heading", { name: "Bandeja de finanzas" })).toBeVisible();
  await expect(page.getByRole("table").getByText("Registrar pago")).toBeVisible();
  await expect(page.getByRole("table").getByText("Por pagar")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Factura de proveedor");
  await page.screenshot({
    path: testInfo.outputPath("finance-inbox-spanish.png"),
    animations: "disabled",
  });
});

test("uses localized receipt and payment terminology in Polish and Turkish", async ({
  browser,
}, testInfo) => {
  const inbox = async (language: "pl" | "tr") => {
    const page = await open(browser, new ClaimsApiState(), "employee", { language });
    const response: ListFinanceInboxOutput = {
      items: [
        {
          ...baseRow,
          source: "RECEIPT_DRAFT",
          id: "local-receipt",
          counterparty: "Juniper Rail",
          nextAction: "COMPLETE_DRAFT",
        },
        {
          ...baseRow,
          source: "EXPENSE",
          id: "local-expense",
          counterparty: "Juniper Studio",
          paymentStatus: "SETTLED",
        },
      ],
      nextCursor: null,
      sources: {
        VENDOR_BILL: "UNAVAILABLE",
        EXPENSE: "AVAILABLE",
        CLAIM: "AVAILABLE",
        RECEIPT_DRAFT: "AVAILABLE",
      },
    };
    await page.route(
      (url) => url.pathname === "/api/finance-inbox",
      (route) => route.fulfill({ json: response })
    );
    await page.goto("/expenses/finance-inbox");
    return page;
  };

  const polish = await inbox("pl");
  await expect(
    polish.getByRole("table").getByText("Szkic paragonu", { exact: true })
  ).toBeVisible();
  await polish.screenshot({ path: testInfo.outputPath("finance-inbox-polish.png") });
  const turkish = await inbox("tr");
  await expect(turkish.getByRole("table").getByText("Ödendi", { exact: true })).toBeVisible();
  await expect(
    turkish.getByText(
      "Bu çalışma alanında veya bu rol için kullanılamayan kaynaklar: Tedarikçi faturası"
    )
  ).toBeVisible();
  await turkish.screenshot({ path: testInfo.outputPath("finance-inbox-turkish.png") });
});
