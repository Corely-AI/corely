import { expect, test } from "@playwright/test";
import type {
  FinanceDocumentRoutingPreview,
  FinanceDocumentRoutingRequest,
} from "@corely/contracts";
import { ClaimsApiState, open } from "../expense-claims/claims-mock";

const blank = {
  merchant: null,
  expenseDate: null,
  amountCents: null,
  currency: null,
  category: null,
  supplierPartyId: null,
};
const desktopPath = "/finance-inbox/documents/VENDOR_BILL/bill-route";
const phonePath = "/finance-inbox/documents/RECEIPT_DRAFT/mobile-route";

test("confirms a hold from the supplier queue and preserves manual details", async ({
  browser,
}, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "employee");
  let preview: FinanceDocumentRoutingPreview = {
    source: "VENDOR_BILL",
    id: "bill-route",
    revision: "a".repeat(64),
    suggested: { ...blank, merchant: "Juniper Stationery" },
    evidence: { filename: "juniper-forwarded.pdf", mediaType: "application/pdf", sizeBytes: 57001 },
    state: "UNCLASSIFIED",
    target: { kind: "VENDOR_BILL", id: "bill-route" },
    payer: null,
    missingFields: ["expenseDate", "amountCents", "currency"],
    availableRoutes: [
      "SUPPLIER_UNPAID",
      "PERSONAL_PAID",
      "COMPANY_PAID",
      "UNKNOWN",
      "DISPUTED",
      "MIXED",
    ],
  };
  await page.route("**/api/finance-inbox/documents/target/VENDOR_BILL/bill-route/source", (route) =>
    route.fulfill({ json: { kind: "VENDOR_BILL", id: "bill-route" } })
  );
  await page.route(
    (url) => url.pathname === "/api/finance-inbox",
    (route) =>
      route.fulfill({
        json: {
          sources: {
            VENDOR_BILL: "AVAILABLE",
            RECEIPT_DRAFT: "AVAILABLE",
            EXPENSE: "AVAILABLE",
            CLAIM: "AVAILABLE",
          },
          nextCursor: null,
          items: [
            {
              source: "VENDOR_BILL",
              id: "bill-route",
              canRouteDocument: true,
              label: "juniper-forwarded.pdf",
              counterparty: "Juniper Stationery",
              date: "2026-03-20",
              amountMinor: null,
              amountScale: 2,
              currency: null,
              nextAction: "COMPLETE_DRAFT",
              responsibleRole: "OPERATOR",
              overdue: null,
              reviewStatus: "DRAFT",
              paymentStatus: null,
              filingStatus: null,
            },
          ],
        },
      })
  );
  let originalLinks = 0;
  await page.route("**/api" + desktopPath + "/original", (route) =>
    route.fulfill({
      json: {
        url: "https://download.example.invalid/juniper-forwarded.pdf?link=" + ++originalLinks,
      },
    })
  );
  await page.route("**/api/purchasing/suppliers?*", (route) => {
    const search = new URL(route.request().url()).searchParams.get("search");
    return route.fulfill({
      json: {
        suppliers:
          search === "Harbor" ? [{ id: "harbor-supplier", displayName: "Harbor Supply" }] : [],
        nextCursor: null,
      },
    });
  });
  let posted: FinanceDocumentRoutingRequest | null = null;
  await page.route("**/api" + desktopPath + "/routing", async (route) => {
    expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
    if (route.request().method() === "POST") {
      posted = route.request().postDataJSON() as FinanceDocumentRoutingRequest;
      preview = {
        ...preview,
        state: "HELD",
        payer: "MIXED",
        target: null,
        revision: "b".repeat(64),
        suggested: posted.fields,
        missingFields: [],
      };
      return route.fulfill({ status: 201, json: { state: "HELD", payer: "MIXED", target: null } });
    }
    return route.fulfill({ json: preview });
  });
  await page.goto("/purchasing/finance-inbox");
  await page.getByRole("link", { name: "Route document" }).click();
  await expect(page.getByRole("heading", { name: "Route finance document" })).toBeVisible();
  await expect(page.getByText("juniper-forwarded.pdf")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm payer and route" })).toBeDisabled();
  await page.getByRole("button", { name: "Get original link" }).click();
  await expect(page.getByRole("link", { name: "Open original" })).toHaveAttribute(
    "href",
    /link=1$/
  );
  await page.getByRole("button", { name: "Get original link" }).click();
  await expect(page.getByRole("link", { name: "Open original" })).toHaveAttribute(
    "href",
    /link=2$/
  );
  await page.screenshot({
    path: testInfo.outputPath("document-routing-desktop.png"),
    animations: "disabled",
  });

  await page.getByRole("radio", { name: "Supplier is still owed" }).check();
  const search = page.getByRole("searchbox", { name: "Search suppliers" });
  await search.fill("Harbor");
  const supplier = page.getByLabel("Supplier", { exact: true });
  await supplier.selectOption("harbor-supplier");
  const nextSearch = page.waitForResponse((response) => response.url().includes("search=Other"));
  await search.fill("Other");
  await nextSearch;
  await expect(supplier).toHaveValue("harbor-supplier");

  await page.getByRole("radio", { name: "Mixed payment" }).check();
  await page.getByLabel("Document date").fill("2026-03-20");
  await page.getByLabel("Amount in minor units").fill("7400");
  await page.getByLabel("Currency code").fill("EUR");
  expect(posted).toBeNull();
  await page.getByRole("button", { name: "Put on hold" }).click();
  await expect(page.getByRole("status")).toContainText(
    "On hold until the payment evidence is resolved"
  );
  expect(posted).toMatchObject({
    payer: "MIXED",
    revision: "a".repeat(64),
    fields: {
      merchant: "Juniper Stationery",
      expenseDate: "2026-03-20",
      amountCents: 7400,
      currency: "EUR",
    },
  });
  await expect(page.getByRole("radio", { name: "Mixed payment" })).toBeChecked();
  await page.screenshot({
    path: testInfo.outputPath("document-routing-held-desktop.png"),
    animations: "disabled",
  });
});

test("uploads the same photo on a phone and retries company-paid handoff", async ({
  browser,
}, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "employee", { mobile: true });
  await page.route("**/api/identity/permissions/effective", (route) =>
    route.fulfill({
      json: {
        permissions: { allowAll: false, allowed: ["expenses.read", "expenses.write"], denied: [] },
      },
    })
  );
  const uploadKeys: string[] = [];
  await page.route("**/api/expense-receipts", (route) => {
    const body = route.request().postDataJSON() as {
      contentType: string;
      idempotencyKey: string;
      base64: string;
    };
    expect(body.contentType).toBe("image/png");
    expect(body.base64).toBe("iVBORw0KGgo=");
    uploadKeys.push(body.idempotencyKey);
    return route.fulfill({ status: 201, json: { id: "mobile-route" } });
  });
  let preview: FinanceDocumentRoutingPreview = {
    source: "RECEIPT_DRAFT",
    id: "mobile-route",
    revision: "a".repeat(64),
    evidence: { filename: "receipt-photo.png", mediaType: "image/png", sizeBytes: 8 },
    suggested: blank,
    missingFields: ["merchant", "expenseDate", "amountCents", "currency"],
    state: "UNCLASSIFIED",
    target: null,
    payer: null,
    availableRoutes: ["COMPANY_PAID", "UNKNOWN", "DISPUTED", "MIXED"],
  };
  const confirmationKeys: string[] = [];
  await page.route("**/api" + phonePath + "/routing", (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as FinanceDocumentRoutingRequest;
      confirmationKeys.push(body.idempotencyKey);
      expect(body.payer).toBe("COMPANY_PAID");
      if (confirmationKeys.length === 1) {
        return route.fulfill({ status: 409, json: { message: "Synthetic handoff failure" } });
      }
      preview = {
        ...preview,
        state: "ROUTED",
        payer: "COMPANY_PAID",
        target: { kind: "EXPENSE", id: "finance-expense-phone" },
        revision: "b".repeat(64),
        suggested: body.fields,
        missingFields: [],
      };
      return route.fulfill({
        status: 201,
        json: { state: "ROUTED", payer: preview.payer, target: preview.target },
      });
    }
    return route.fulfill({ json: preview });
  });
  const pickPhoto = async () => {
    await page.goto("/expenses/finance-inbox/documents/new");
    await page.getByLabel("Choose a photo or file").setInputFiles({
      name: "receipt-photo.png",
      mimeType: "image/png",
      buffer: Buffer.from("89504e470d0a1a0a", "hex"),
    });
    await page.getByRole("button", { name: "Upload document" }).click();
    await expect(page.getByRole("heading", { name: "Route finance document" })).toBeVisible();
  };
  await pickPhoto();
  await pickPhoto();
  expect(uploadKeys).toHaveLength(2);
  expect(uploadKeys[0]).toBe(uploadKeys[1]);
  await expect(page.getByRole("radio", { name: "Supplier is still owed" })).toBeDisabled();
  await expect(page.getByRole("radio", { name: "I paid personally" })).toBeDisabled();
  await page.getByRole("radio", { name: "Company already paid" }).check();
  await page.screenshot({
    path: testInfo.outputPath("document-routing-phone.png"),
    animations: "disabled",
    fullPage: true,
  });
  await page.getByLabel("Merchant or supplier name").fill("Juniper Workspace");
  await page.getByLabel("Document date").fill("2026-03-20");
  await page.getByLabel("Amount in minor units").fill("3800");
  await page.getByLabel("Currency code").fill("EUR");
  await page.getByRole("button", { name: "Confirm payer and route" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Merchant or supplier name")).toHaveValue("Juniper Workspace");
  await page.getByRole("button", { name: "Confirm payer and route" }).click();
  await expect(page.getByRole("link", { name: "Open owner record" })).toHaveAttribute(
    "href",
    "/expenses/finance-expense-phone"
  );
  expect(confirmationKeys).toHaveLength(2);
  expect(confirmationKeys[0]).toBe(confirmationKeys[1]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({
    path: testInfo.outputPath("document-routing-routed-phone.png"),
    animations: "disabled",
    fullPage: true,
  });
});
