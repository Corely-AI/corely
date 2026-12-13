import { expect, test } from "@playwright/test";
import type { VendorBillDto, VendorBillReview, VendorBillReviewEntry } from "@corely/contracts";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const revision = "2026-12-13T10:00:00.000Z";
const approvedRevision = "2026-12-13T10:05:00.000Z";
const submission: VendorBillReviewEntry = {
  id: "00000000-0000-4000-8000-000000000001",
  submissionId: "00000000-0000-4000-8000-000000000001",
  userId: "u-requester",
  reviewerUserId: "user-a",
  policyId: "fixture-policy",
  billRevision: revision,
  action: "SUBMIT",
  at: revision,
};

test("approves a bill version and records external scheduling separately from payment", async ({
  page,
  context,
}, info) => {
  const locale =
    info.project.name === "de" || info.project.name === "vi" ? info.project.name : "en";
  const copy = { en, de, vi }[locale].purchasing;
  await legacyInvoiceTransport(context);
  await context.addInitScript((language) => {
    localStorage.setItem("Corely One ERP-language", language);
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  }, locale);
  await page.setViewportSize(
    locale === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  let bill: VendorBillDto = {
    id: "synthetic-review-bill",
    tenantId: "tenant-a",
    billNumber: "INV-42",
    status: "DRAFT",
    supplierPartyId: "supplier-42",
    billDate: "2026-12-09",
    dueDate: "2026-12-15",
    currency: "EUR",
    lineItems: [
      { id: "line-42", description: "Synthetic goods", quantity: 1, unitCostCents: 5000 },
    ],
    totals: { subtotalCents: 5000, taxCents: 0, totalCents: 5000, dueCents: 5000, paidCents: 0 },
    createdAt: revision,
    updatedAt: revision,
  };
  let review: VendorBillReview = {
    billRevision: revision,
    routePolicyId: submission.policyId,
    actions: ["APPROVE", "RETURN", "REJECT", "WITHDRAW"],
    history: [submission],
    externalSchedule: null,
    mayRecordSchedule: false,
    settlement: "UNAPPROVED",
    accounted: false,
  };
  const base = `/api/purchasing/vendor-bills/${bill.id}`;
  await context.route(
    (url) => url.pathname === base,
    (route) => route.fulfill({ json: { vendorBill: bill } })
  );
  await context.route(
    (url) => url.pathname === `${base}/review`,
    (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
        expect(request.headers()["x-idempotency-key"]).toBeTruthy();
        expect(request.postDataJSON()).toEqual({
          action: "APPROVE",
          submissionId: submission.submissionId,
          billRevision: revision,
        });
        bill = { ...bill, status: "APPROVED", updatedAt: approvedRevision };
        review = {
          ...review,
          billRevision: approvedRevision,
          actions: [],
          mayRecordSchedule: true,
          settlement: "OUTSTANDING",
          history: [
            submission,
            {
              ...submission,
              id: "00000000-0000-4000-8000-000000000002",
              userId: "user-a",
              action: "APPROVE",
              at: approvedRevision,
            },
          ],
        };
      }
      return route.fulfill({ json: review });
    }
  );
  await context.route(
    (url) => url.pathname === `${base}/external-schedule`,
    (route) => {
      const body = route.request().postDataJSON();
      expect(body).toEqual({
        billRevision: approvedRevision,
        scheduledDate: "2026-12-14",
        evidenceRef: "External payable 42",
      });
      review = {
        ...review,
        settlement: "SCHEDULED_EXTERNALLY",
        externalSchedule: { scheduledDate: body.scheduledDate, evidenceRef: body.evidenceRef },
      };
      return route.fulfill({ json: review });
    }
  );

  await page.goto(`http://127.0.0.1:5192/purchasing/vendor-bills/${bill.id}`);
  const card = page.getByRole("heading", { name: copy.billReview.title }).locator("..");
  await expect(card.getByText(copy.billReview.pending, { exact: true })).toBeVisible({
    timeout: 25_000,
  });
  await expect(card.getByRole("button", { name: copy.billReview.actions.RETURN })).toBeDisabled();
  await card.screenshot({
    path: info.outputPath("vendor-bill-pending.png"),
    animations: "disabled",
  });
  await card.getByRole("button", { name: copy.billReview.actions.APPROVE }).click();
  await expect(
    card.getByText(copy.billReview.settlement.OUTSTANDING, { exact: true })
  ).toBeVisible();
  await card.getByRole("button", { name: copy.billReview.schedule }).click();
  await card.getByLabel(copy.billReview.scheduleDate).fill("2026-12-14");
  await card.getByLabel(copy.billReview.reference).fill("External payable 42");
  await card
    .locator('button[type="submit"], button:not([type])')
    .filter({ hasText: { en, de, vi }[locale].common.save })
    .click();
  await expect(
    card.getByText(copy.billReview.settlement.SCHEDULED_EXTERNALLY, { exact: true })
  ).toBeVisible();
  await expect(card.getByText(copy.billReview.accounted, { exact: true })).toHaveCount(0);
  await card.screenshot({
    path: info.outputPath("vendor-bill-scheduled.png"),
    animations: "disabled",
  });
});
