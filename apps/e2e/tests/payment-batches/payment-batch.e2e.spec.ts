import { expect, test } from "@playwright/test";
import type {
  PaymentBatchDetail,
  PaymentBatchLine,
  PaymentBatchManifest,
  PaymentBatchSource,
} from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const bill: PaymentBatchLine = {
  source: { kind: "BILL", id: "synthetic-bill" },
  revision: "a".repeat(64),
  payee: "Example supplier",
  documentRef: "INV-001",
  amountMinor: 12500,
  currency: "EUR",
  scale: 2,
  dueDate: "2026-12-30",
  state: "READY",
  holdReason: null,
  spendReasons: [],
};
const hold: PaymentBatchLine = {
  ...bill,
  source: { kind: "BILL", id: "blocked-bill" },
  documentRef: "INV-002",
  payee: "Example held supplier",
  state: "HELD",
  holdReason: "SPEND_HOLD",
  spendReasons: ["POSSIBLE_DUPLICATE"],
};
const claim: PaymentBatchLine = {
  ...bill,
  source: { kind: "CLAIM", id: "synthetic-claim" },
  revision: "b".repeat(64),
  payee: "Example employee",
  documentRef: "CL-001",
  amountMinor: 2100,
  currency: "JPY",
  scale: 0,
  dueDate: null,
};
const money = (line: PaymentBatchLine) => ({
  currency: line.currency!,
  amountMinor: line.amountMinor!,
  scale: line.scale!,
});
const totals = [money(bill), money(claim)];
const id = "2ebbd21d-6055-49c7-bebd-ecbd42d1cd7a";
const started = "2026-12-29T10:00:00.000Z";
const api = "/api/finance/payment-batches";
const sourceKinds = ["BILL", "CLAIM"] as const;

test("prepares a safe mixed batch and cancels it after removing a stale line", async ({
  page,
  context,
}, info) => {
  await legacyInvoiceTransport(context);
  await context.addInitScript(() => {
    localStorage.setItem("Corely One ERP-language", "en");
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  });
  const selected = [bill, claim].map(({ source, revision }) => ({ source, revision }));
  let manifest: PaymentBatchManifest = {
    id,
    status: "DRAFT",
    version: 1,
    createdBy: "user-a",
    createdAt: started,
    updatedAt: started,
    cancellation: null,
    lines: selected as PaymentBatchManifest["lines"],
    sourceKinds: [...sourceKinds],
  };
  let stale = false;
  function detail(): PaymentBatchDetail {
    const lines = manifest.lines.map(({ source }) =>
      source.kind === "CLAIM"
        ? claim
        : stale
          ? {
              ...bill,
              revision: "c".repeat(64),
              amountMinor: 5000,
              state: "STALE" as const,
              holdReason: "STALE" as const,
            }
          : bill
    );
    return {
      manifest,
      lines,
      subtotals:
        manifest.status === "DRAFT"
          ? lines.filter(({ state }) => state === "READY").map(money)
          : [],
      availableSources: [...sourceKinds],
    };
  }
  await context.route(
    (url) => url.pathname.startsWith(api),
    async (route) => {
      const request = route.request();
      expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
      const url = new URL(request.url());
      if (url.pathname === `${api}/candidates`) {
        return route.fulfill({
          json: {
            items: url.searchParams.get("source") === "CLAIM" ? [claim] : [bill, hold],
            nextCursor: null,
          },
        });
      }
      if (url.pathname === `${api}/preview`) {
        const expected: PaymentBatchSource[] = [bill.source, claim.source];
        expect(request.postDataJSON()).toEqual({ sources: expected });
        return route.fulfill({ json: { lines: [bill, claim], subtotals: totals } });
      }
      if (url.pathname === api && request.method() === "GET") {
        return route.fulfill({
          json: { items: [], nextCursor: null, availableSources: sourceKinds },
        });
      }
      if (url.pathname === api) {
        expect(request.postDataJSON()).toEqual({ lines: selected });
        expect(request.headers()["x-idempotency-key"]).toBeTruthy();
        return route.fulfill({ json: detail() });
      }
      if (url.pathname === `${api}/${id}/reopen`) {
        expect(request.postDataJSON()).toEqual({ version: 1 });
        stale = true;
        manifest = { ...manifest, version: 2 };
        return route.fulfill({ json: detail() });
      }
      if (url.pathname === `${api}/${id}/cancel`) {
        const body = request.postDataJSON();
        expect(body).toEqual({ version: 3, reason: "Synthetic cancellation" });
        manifest = {
          ...manifest,
          status: "CANCELLED",
          version: 4,
          cancellation: { at: started, actorId: "user-a", reason: body.reason },
        };
        return route.fulfill({ json: detail() });
      }
      if (url.pathname === `${api}/${id}` && request.method() === "PATCH") {
        expect(request.postDataJSON()).toEqual({ version: 2, lines: [selected[1]] });
        manifest = { ...manifest, version: 3, lines: [manifest.lines[1]] };
        return route.fulfill({ json: detail() });
      }
      expect(url.pathname).toBe(`${api}/${id}`);
      return route.fulfill({ json: detail() });
    }
  );

  await page.goto("/finance/payment-batches?source=BILL");
  const held = page.getByRole("listitem").filter({ hasText: "Example held supplier" });
  await expect(held.getByText("On hold", { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(held).toContainText("Review the hold on the source record.");
  await expect(held).toContainText("This may be the same cost as another recorded item.");
  await expect(held.getByRole("checkbox")).toHaveCount(0);
  await held.screenshot({ path: info.outputPath("candidate-held.png"), animations: "disabled" });
  await page.getByRole("checkbox", { name: "Select INV-001" }).check();
  await page.getByRole("button", { name: "Expense claims", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select CL-001" }).check();
  await page.getByRole("button", { name: "Preview selection" }).click();
  await expect(page.getByText("Subtotals by currency")).toBeVisible();
  const review = page.getByText("Review selection", { exact: true }).locator("../..");
  const subtotals = review.getByText("Subtotals by currency").locator("..");
  await expect(subtotals).toContainText("2,100 JPY");
  await expect(subtotals).toContainText("125.00 EUR");
  await review.screenshot({ path: info.outputPath("mixed-preview.png"), animations: "disabled" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width
  );
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(new RegExp(`/finance/payment-batches/${id}$`));
  await page.getByRole("button", { name: "Reopen draft" }).click();
  const changed = page.getByRole("listitem").filter({ hasText: "Changed after selection" });
  await expect(changed).toContainText("50.00 EUR");
  await changed.screenshot({ path: info.outputPath("stale-line.png"), animations: "disabled" });
  await changed.getByRole("button", { name: "Remove from batch" }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(changed).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel batch", exact: true }).click();
  await page.getByLabel("Reason for cancellation").fill("Synthetic cancellation");
  await page.getByRole("button", { name: "Cancel batch", exact: true }).last().click();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic cancellation")).toBeVisible();
  await page
    .getByText("Cancelled", { exact: true })
    .locator("..")
    .screenshot({
      path: info.outputPath("cancelled.png"),
      animations: "disabled",
    });
});

for (const canRead of [false, true]) {
  test(`matches the vendor bills payment link to Purchasing access (read: ${canRead})`, async ({
    page,
    context,
  }) => {
    await legacyInvoiceTransport(context);
    await context.addInitScript(() => localStorage.setItem("Corely One ERP-language", "en"));
    await context.route(
      (url) => url.pathname === "/api/identity/permissions/effective",
      (route) =>
        route.fulfill({
          json: {
            permissions: {
              allowAll: false,
              allowed: canRead ? ["purchasing.read", "purchasing.write"] : ["purchasing.write"],
              denied: [],
            },
          },
        })
    );
    await page.goto("/purchasing/vendor-bills");
    await expect(page.getByRole("button", { name: /new bill/i })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("link", { name: "Payment batches" })).toHaveCount(canRead ? 1 : 0);
  });
}
