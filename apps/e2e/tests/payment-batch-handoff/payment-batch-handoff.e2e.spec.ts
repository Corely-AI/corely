import { expect, test } from "@playwright/test";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";
import type { PaymentBatchHandoffDelivery, PaymentBatchHandoffReview } from "@corely/contracts";

const id = "00000000-0000-4000-8000-000000000001";
const documentId = "00000000-0000-4000-8000-000000000002";
const resubmittedId = "00000000-0000-4000-8000-000000000003";
const refreshedId = "00000000-0000-4000-8000-000000000004";
const source = { kind: "BILL", id: documentId };
const currencyExamples = [
  { source, amountMinor: 12025, scale: 2, currency: "VND" },
  {
    source: { kind: "BILL", id: "00000000-0000-4000-8000-000000000005" },
    amountMinor: 200,
    scale: 2,
    currency: "ZZZ",
  },
];
const revision = "a".repeat(64);
const date = "2026-12-29T10:00:00.000Z";
const route = `/finance/payment-batches/${id}/handoff`;
const api = `/api/finance/payment-batch-handoff/${id}`;

test("returns a request and previews a corrected approval before confirming delivery", async ({
  page,
  context,
}, info) => {
  await legacyInvoiceTransport(context);
  await context.addInitScript(() => {
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  let review: PaymentBatchHandoffReview = {
    id,
    version: 1,
    status: "PENDING",
    requesterId: "user-b",
    decisionBy: null,
    reason: null,
    decidedAt: null,
    routeRevision: revision,
  };
  let delivery: PaymentBatchHandoffDelivery | null = null;
  let staleApproval = false;
  let manifestVersion = 1;
  let sourceUnavailable = false;
  const view = () => ({
    review,
    delivery,
    canSubmit: review.status === "RETURNED",
    canDecide: review.status === "PENDING",
    canWithdraw: false,
    canPreview: review.status === "APPROVED",
    canConfigure: false,
    configured: true,
  });
  await context.route(
    (url) => url.pathname === `/api/finance/payment-batches/${id}`,
    (entry) =>
      entry.fulfill({
        json: {
          manifest: {
            id,
            version: manifestVersion,
            status: "DRAFT",
            sourceKinds: ["BILL"],
            createdBy: "user-b",
            createdAt: date,
            updatedAt: date,
            lines: currencyExamples.map(({ source }) => ({ source, revision })),
            cancellation: null,
          },
          lines: currencyExamples.map(({ source, amountMinor, scale, currency }) =>
            sourceUnavailable
              ? {
                  source,
                  revision: null,
                  payee: null,
                  documentRef: null,
                  amountMinor: null,
                  scale: null,
                  currency: null,
                  dueDate: null,
                  state: "INELIGIBLE",
                  holdReason: "SOURCE_UNAVAILABLE",
                  spendReasons: [],
                }
              : {
                  source,
                  revision,
                  payee: "Synthetic Supplier",
                  documentRef: currency === "VND" ? "SYN-121" : "SYN-122",
                  amountMinor,
                  scale,
                  currency,
                  dueDate: null,
                  state: "READY",
                  holdReason: null,
                  spendReasons: [],
                }
          ),
          subtotals: sourceUnavailable
            ? []
            : currencyExamples.map(({ amountMinor, scale, currency }) => ({
                amountMinor,
                scale,
                currency,
              })),
          availableSources: ["BILL"],
        },
      })
  );
  await context.route(
    (url) => url.pathname === api,
    (entry) => {
      const version = new URL(entry.request().url()).searchParams.get("version");
      if (manifestVersion === 2) {
        return entry.fulfill({
          json:
            version === "1"
              ? { ...view(), canPreview: false, canConfigure: true }
              : {
                  ...view(),
                  review: null,
                  delivery: null,
                  canSubmit: true,
                  canPreview: false,
                  canConfigure: true,
                },
        });
      }
      return entry.fulfill({ json: view() });
    }
  );
  await context.route(
    (url) => url.pathname === `${api}/decision`,
    (entry) => {
      const input = entry.request().postDataJSON();
      expect(input.version).toBe(1);
      switch (input.action) {
        case "RETURN":
          expect(input.reviewId).toBe(id);
          review = {
            ...review,
            status: "RETURNED",
            decisionBy: "user-a",
            reason: input.reason,
            decidedAt: date,
          };
          break;
        case "SUBMIT":
          expect(input.reviewId).toBeUndefined();
          review = {
            ...review,
            id: resubmittedId,
            status: "PENDING",
            decisionBy: null,
            reason: null,
            decidedAt: null,
          };
          break;
        case "APPROVE":
          if (!staleApproval) {
            staleApproval = true;
            expect(input.reviewId).toBe(resubmittedId);
            review = { ...review, id: refreshedId };
            return entry.fulfill({
              status: 409,
              contentType: "application/problem+json",
              json: {
                type: "about:blank",
                status: 409,
                title: "Conflict",
                code: "CONFLICT",
                traceId: "synthetic-stale-review",
                detail: "The review changed. Open the current request before deciding.",
              },
            });
          }
          expect(input.reviewId).toBe(refreshedId);
          review = { ...review, status: "APPROVED", decisionBy: "user-a", decidedAt: date };
          break;
      }
      return entry.fulfill({ json: view() });
    }
  );
  await context.route(
    (url) => url.pathname === `${api}/preview`,
    (entry) =>
      entry.fulfill({
        json: {
          version: 1,
          revision,
          recipients: ["finance@example.invalid"],
          subject: "Approved payment request",
          body: "Approved payment request\nTotals by currency\nVND 120.25\nZZZ 2.00",
          canSend: true,
          evidence: [
            {
              source,
              authenticatedPath: `/purchasing/vendor-bills/${documentId}`,
              available: true,
            },
          ],
        },
      })
  );
  let sends = 0;
  await context.route(
    (url) => url.pathname === `${api}/send`,
    (entry) => {
      expect(entry.request().headers()["x-workspace-id"]).toBe("workspace-a");
      expect(entry.request().postDataJSON()).toEqual({
        version: 1,
        previewRevision: revision,
        confirm: true,
      });
      sends += 1;
      delivery = {
        id,
        version: 1,
        status: sends === 1 ? "FAILED" : "DELIVERED",
        previewRevision: revision,
        requestedBy: "user-a",
        deliveredAt: sends === 1 ? null : date,
      };
      return entry.fulfill({ json: delivery });
    }
  );
  await page.goto(route);
  await expect(page.getByRole("heading", { name: "Pending approval" })).toBeVisible();
  await expect(page.getByText("120.25 VND", { exact: true })).toBeVisible();
  await expect(page.getByText("Unsupported currency", { exact: true })).toBeVisible();
  await page.getByLabel("Reason").fill("Check the supporting document");
  await page.getByRole("button", { name: "Return for correction" }).click();
  await expect(page.getByRole("heading", { name: "Returned for correction" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("returned-desktop.png"), fullPage: true });
  await page.getByRole("button", { name: "Request approval" }).click();
  const refreshed = page.waitForResponse(async (response) => {
    const url = new URL(response.url());
    return (
      url.pathname === api &&
      response.request().method() === "GET" &&
      (await response.json()).review?.id === refreshedId
    );
  });
  await page.getByRole("button", { name: "Approve request" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The review changed" })).toBeVisible();
  await refreshed;
  await expect(page.getByRole("heading", { name: "Pending approval" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("stale-review-desktop.png"), fullPage: true });
  await page.getByRole("button", { name: "Approve request" }).click();
  await expect(page.getByRole("heading", { name: "Approved", exact: true })).toBeVisible();
  await expect(page.getByText("Payment request available in Corely.")).toBeVisible();
  await page.getByRole("button", { name: "Preview handoff" }).click();
  await expect(page.getByText("finance@example.invalid")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send approved request" })).toBeDisabled();
  await page.screenshot({ path: info.outputPath("preview-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("checkbox", { name: "I confirm the recipients and contents" }).check();
  await page.getByRole("button", { name: "Send approved request" }).click();
  await expect(page.getByText("Delivery failed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send approved request" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("failed-phone.png"), fullPage: true });
  await page.getByRole("button", { name: "Preview handoff" }).click();
  await page.getByRole("checkbox", { name: "I confirm the recipients and contents" }).check();
  await page.getByRole("button", { name: "Send approved request" }).click();
  await expect(page.getByText("Delivered", { exact: true })).toBeVisible();
  expect(sends).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath("delivered-phone.png"), fullPage: true });

  manifestVersion = 2;
  const pinnedRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === api && url.searchParams.get("version") === "1";
  });
  await page.goto(`${route}?version=1`);
  await pinnedRequest;
  await expect(page.getByRole("heading", { name: "Approved", exact: true })).toBeVisible();
  await expect(page.getByLabel("Review version")).toHaveValue("1");
  for (const action of [
    "Approve request",
    "Preview handoff",
    "Configure handoff",
    "Request approval",
  ]) {
    await expect(page.getByRole("button", { name: action })).toHaveCount(0);
  }
  await page.screenshot({
    path: info.outputPath("historical-review-phone.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.goto(route);
  await expect(page.getByRole("heading", { name: "Awaiting submission" })).toBeVisible();
  await expect(page.getByLabel("Review version")).toHaveValue("2");
  await context.route("**/api/finance/payment-batch-handoff/settings", (entry) =>
    entry.fulfill({ json: { settings: null } })
  );
  await context.route("**/api/workspaces/workspace-a/members", (entry) =>
    entry.fulfill({
      json: {
        members: [
          {
            membershipId: "member-a",
            workspaceId: "workspace-a",
            userId: "user-a",
            role: "ADMIN",
            status: "ACTIVE",
            name: "Alex Example",
          },
        ],
      },
    })
  );
  await page.getByRole("button", { name: "Configure handoff" }).click();
  await expect(page.getByRole("heading", { name: "Workspace handoff settings" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Reviewer", exact: true })).toContainText(
    "Alex Example"
  );
  await page.getByRole("spinbutton", { name: "Review version" }).press("ArrowDown");
  await expect(page.getByRole("heading", { name: "Approved", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Workspace handoff settings" })).toHaveCount(0);

  sourceUnavailable = true;
  await page.goto(`/finance/payment-batches/${id}`);
  await expect(page.getByText("The original record is unavailable.")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Payment approval and handoff" })).toHaveCount(0);
});
