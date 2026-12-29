import { expect, test } from "@playwright/test";
import type { SpendSafetyReview, VendorBillDto, VendorBillReview } from "@corely/contracts";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const billRevision = "2026-12-01T10:00:00.000Z";
const holdRevision = "a".repeat(64);

test("an authorized bill reviewer clears a hold before approving", async ({
  page,
  context,
}, info) => {
  const language =
    info.project.name === "de" || info.project.name === "vi" ? info.project.name : "en";
  const copy = { en, de, vi }[language];
  await legacyInvoiceTransport(context);
  await context.addInitScript((locale) => {
    localStorage.setItem("Corely One ERP-language", locale);
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  }, language);
  await page.setViewportSize(
    language === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  );

  const bill: VendorBillDto = {
    id: "spend-safety-synthetic",
    tenantId: "tenant-a",
    billNumber: "INV-810",
    status: "DRAFT",
    supplierPartyId: "supplier-a",
    billDate: "2026-12-01",
    dueDate: "2026-12-15",
    currency: "EUR",
    lineItems: [{ id: "line-a", description: "Synthetic goods", quantity: 1, unitCostCents: 5000 }],
    totals: { subtotalCents: 5000, taxCents: 0, totalCents: 5000, dueCents: 5000, paidCents: 0 },
    createdAt: billRevision,
    updatedAt: billRevision,
  };
  const submissionId = "00000000-0000-4000-8000-000000000001";
  const review: VendorBillReview = {
    billRevision,
    routePolicyId: "fixture-policy",
    actions: ["APPROVE", "REJECT"],
    history: [
      {
        id: submissionId,
        submissionId,
        userId: "user-b",
        reviewerUserId: "user-a",
        policyId: "fixture-policy",
        billRevision,
        at: billRevision,
        action: "SUBMIT",
      },
    ],
    managerWithdrawal: false,
    externalSchedule: null,
    mayRecordSchedule: false,
    settlement: "UNAPPROVED",
    accounted: false,
  };
  let safety: SpendSafetyReview = {
    revision: holdRevision,
    status: "HELD",
    reasons: ["VERIFY_BENEFICIARY", "POSSIBLE_DUPLICATE"],
    canClear: true,
    clearance: null,
  };
  const api = `/api/purchasing/vendor-bills/${bill.id}`;
  await context.route(
    (url) => url.pathname === api,
    (route) => route.fulfill({ json: { vendorBill: bill } })
  );
  await context.route(
    (url) => url.pathname === `${api}/review`,
    (route) => route.fulfill({ json: review })
  );
  let available = false;
  await context.route(
    (url) => url.pathname === `${api}/spend-safety`,
    (route) => {
      if (!available) {
        return route.fulfill({ status: 403 });
      }
      return route.fulfill({ json: safety });
    }
  );
  await context.route(
    (url) => url.pathname === `${api}/spend-safety/clear`,
    (route) => {
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      expect(route.request().postDataJSON()).toEqual({
        revision: holdRevision,
        reason: "Synthetic verification",
      });
      safety = {
        ...safety,
        status: "CLEARED",
        canClear: false,
        clearance: { actorId: "user-a", reason: "Synthetic verification", at: billRevision },
      };
      return route.fulfill({ json: safety });
    }
  );

  await page.goto(
    `${process.env.SPEND_SAFETY_WEB_ORIGIN ?? "http://127.0.0.1:5192"}/purchasing/vendor-bills/${bill.id}`
  );
  const unavailable = page.getByText(copy.spendSafety.unavailable);
  await expect(unavailable).toBeVisible({ timeout: 45_000 });
  available = true;
  await page.getByRole("button", { name: copy.spendSafety.retry }).click();
  const hold = page.getByRole("alert").filter({ hasText: copy.spendSafety.held });
  await expect(hold).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width
  );
  const approve = page.getByRole("button", {
    name: copy.purchasing.billReview.actions.APPROVE,
    exact: true,
  });
  await expect(approve).toBeDisabled();
  await hold.screenshot({ path: info.outputPath("spend-hold.png"), animations: "disabled" });
  await hold.getByLabel(copy.spendSafety.reason).fill("Synthetic verification");
  await hold.getByRole("button", { name: copy.spendSafety.clear }).click();
  const cleared = page.getByRole("alert").filter({ hasText: copy.spendSafety.cleared });
  await expect(cleared).toContainText("Synthetic verification");
  await expect(approve).toBeEnabled();
  await cleared.screenshot({
    path: info.outputPath("spend-hold-cleared.png"),
    animations: "disabled",
  });
});

test("a reviewer clears an assigned held receipt from its redacted inbox summary", async ({
  page,
  context,
}, info) => {
  const language =
    info.project.name === "de" || info.project.name === "vi" ? info.project.name : "en";
  const copy = { en, de, vi }[language];
  await legacyInvoiceTransport(context);
  await context.addInitScript((locale) => {
    localStorage.setItem("Corely One ERP-language", locale);
  }, language);
  await page.setViewportSize(
    language === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  );
  const id = "held-receipt-synthetic";
  const endpoint = `/api/expense-receipts/${id}`;
  let cleared = false;
  await context.route(
    (url) => url.pathname === "/api/expense-receipts",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id,
              merchant: null,
              expenseDate: null,
              amountCents: null,
              currency: null,
              category: null,
              filename: "",
              receivedAt: billRevision,
              claimantUserId: "user-b",
              submittedExpenseId: null,
              spendReviewRequested: true,
            },
          ],
          nextCursor: null,
          canReview: true,
        },
      })
  );
  await context.route(
    (url) => url.pathname === endpoint || url.pathname === `${endpoint}/original`,
    (route) => route.fulfill({ status: 404 })
  );
  await context.route(
    (url) => url.pathname === `${endpoint}/spend-safety`,
    (route) =>
      route.fulfill({
        json: {
          revision: holdRevision,
          status: cleared ? "CLEARED" : "HELD",
          reasons: ["POSSIBLE_DUPLICATE"],
          canClear: !cleared,
          clearance: cleared
            ? { actorId: "user-a", reason: "Separate journeys", at: billRevision }
            : null,
        },
      })
  );
  await context.route(
    (url) => url.pathname === `${endpoint}/spend-safety/clear`,
    (route) => {
      expect(route.request().postDataJSON()).toEqual({
        revision: holdRevision,
        reason: "Separate journeys",
      });
      cleared = true;
      return route.fulfill({
        json: {
          revision: holdRevision,
          status: "CLEARED",
          reasons: ["POSSIBLE_DUPLICATE"],
          canClear: false,
          clearance: { actorId: "user-a", reason: "Separate journeys", at: billRevision },
        },
      });
    }
  );
  await page.goto(
    `${process.env.SPEND_SAFETY_WEB_ORIGIN ?? "http://127.0.0.1:5192"}/expenses/receipt-inbox`
  );
  await page.getByRole("button", { name: new RegExp(copy.spendSafety.held) }).click();
  await expect(page.getByRole("alert").filter({ hasText: copy.spendSafety.held })).toBeVisible();
  await expect(page.getByRole("button", { name: copy.expenses.receiptEmail.original })).toHaveCount(
    0
  );
  await page.getByLabel(copy.spendSafety.reason).fill("Separate journeys");
  await page.getByRole("button", { name: copy.spendSafety.clear }).click();
  await expect(page.getByText("Separate journeys")).toBeVisible();
  await page
    .getByRole("main")
    .last()
    .screenshot({ path: info.outputPath("receipt-clearance.png"), animations: "disabled" });
});
