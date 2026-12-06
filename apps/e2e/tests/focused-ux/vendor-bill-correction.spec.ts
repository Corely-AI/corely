import { expect, test } from "@playwright/test";
import type {
  ReverseBillPaymentInput,
  VendorBillDto,
  VoidVendorBillInput,
} from "@corely/contracts";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const date = "2026-12-01T09:00:00.000Z";
const payment = {
  id: "synthetic-payment",
  vendorBillId: "synthetic-german-bill",
  amountCents: 5_000,
  currency: "EUR",
  paymentDate: "2026-11-25",
  method: "BANK_TRANSFER" as const,
  reference: "Synthetic transfer",
  recordedAt: date,
  journalEntryId: "synthetic-payment-journal",
};
const paidBill: VendorBillDto = {
  id: "synthetic-german-bill",
  tenantId: "tenant-a",
  billNumber: "DE-FIXTURE-01",
  status: "PARTIALLY_PAID",
  supplierPartyId: "synthetic-supplier",
  billDate: "2026-11-20",
  dueDate: "2026-12-31",
  currency: "EUR",
  lineItems: [{ id: "line", description: "Beratung", quantity: 1, unitCostCents: 11_900 }],
  totals: {
    subtotalCents: 11_900,
    taxCents: 0,
    totalCents: 11_900,
    paidCents: 5_000,
    dueCents: 6_900,
  },
  createdAt: date,
  updatedAt: date,
  postedAt: date,
  postedJournalEntryId: "synthetic-bill-journal",
  payments: [payment],
  correctionByReversal: true,
};

test.setTimeout(90_000);

test("a posted German bill is corrected by reversing its payment, then voiding it", async ({
  page,
  context,
}, info) => {
  const projectLocale = info.project.use.locale?.split("-")[0] ?? "en";
  const locale = projectLocale === "de" || projectLocale === "vi" ? projectLocale : "en";
  const strings = { en, de, vi }[locale];
  const copy = strings.purchasing.vendorBills.correction;
  await legacyInvoiceTransport(context);
  await context.addInitScript((language) => {
    localStorage.setItem("Corely One ERP-language", language);
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  }, locale);
  await page.setViewportSize(
    locale === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 980 }
  );
  const shot = (name: string) => info.outputPath(`${name}-${locale}.png`);
  // Wait for entrance animations (not looping ones) so screenshots are not captured mid-fade.
  const settled = () =>
    page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map(({ finished }) => finished.catch(() => undefined))
      )
    );

  const base = `/api/purchasing/vendor-bills/${paidBill.id}`;
  let bill = paidBill;
  const reversals: ReverseBillPaymentInput[] = [];
  const voids: VoidVendorBillInput[] = [];
  await context.route(
    (url) => url.pathname === base,
    (route) => route.fulfill({ json: { vendorBill: bill } })
  );
  await context.route(
    (url) => url.pathname === `${base}/payments/${payment.id}/reverse`,
    async (route) => {
      reversals.push(route.request().postDataJSON() as ReverseBillPaymentInput);
      bill = {
        ...bill,
        status: "POSTED",
        totals: { ...bill.totals, paidCents: 0, dueCents: 11_900 },
        payments: [
          {
            ...payment,
            reversedAt: date,
            reversalJournalEntryId: "synthetic-reversal-journal",
            reversalReason: reversals[0]!.reason,
          },
        ],
      };
      await route.fulfill({ json: { vendorBill: bill } });
    }
  );
  await context.route(
    (url) => url.pathname === `${base}/void`,
    async (route) => {
      voids.push(route.request().postDataJSON() as VoidVendorBillInput);
      bill = { ...bill, status: "VOID", voidedAt: date, correctionByReversal: undefined };
      await route.fulfill({ json: { vendorBill: bill } });
    }
  );

  await page.goto(`http://127.0.0.1:5192/purchasing/vendor-bills/${paidBill.id}`, {
    waitUntil: "domcontentloaded",
  });
  // A bill with active payments cannot be voided yet; the page says to reverse payments first.
  const reverse = page.getByRole("button", { name: copy.reversePayment, exact: true });
  await expect(reverse).toBeVisible({ timeout: 70_000 });
  await expect(page.getByText(copy.paymentsFirst)).toBeVisible();
  await expect(page.getByRole("button", { name: copy.correctBill })).toHaveCount(0);
  await settled();
  await page.screenshot({ path: shot("paid-bill"), fullPage: true });

  await reverse.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: copy.reversePaymentTitle })).toBeVisible();
  const confirmReverse = dialog.getByRole("button", { name: copy.reversePaymentConfirm });
  await expect(confirmReverse).toBeDisabled();
  await dialog.getByLabel(copy.reversalDate).fill("2026-12-01");
  await dialog.getByLabel(copy.reason).fill("Payment was booked to the wrong bill");
  await settled();
  await dialog.screenshot({ path: shot("reverse-payment-dialog") });
  await confirmReverse.click();
  await expect(dialog).toHaveCount(0);
  expect(reversals).toEqual([
    { reason: "Payment was booked to the wrong bill", reversalDate: "2026-12-01" },
  ]);
  await expect(page.getByText(copy.reversed, { exact: true })).toBeVisible();
  await expect(page.getByText("Payment was booked to the wrong bill")).toBeVisible();

  // With every payment reversed, the bill is corrected by reversal with a reason.
  const correct = page.getByRole("button", { name: copy.correctBill, exact: true });
  await expect(correct).toBeVisible();
  await settled();
  await page.screenshot({ path: shot("payment-reversed"), fullPage: true });
  await correct.click();
  await expect(dialog.getByRole("heading", { name: copy.correctBillTitle })).toBeVisible();
  await dialog.getByLabel(copy.reason).fill("Supplier issued a credit note");
  await settled();
  await dialog.screenshot({ path: shot("correct-bill-dialog") });
  await dialog.getByRole("button", { name: copy.correctBillConfirm }).click();
  await expect(dialog).toHaveCount(0);
  expect(voids).toEqual([
    { reason: "Supplier issued a credit note", reversalDate: expect.stringMatching(/^\d{4}-/) },
  ]);
  const header = page.locator("h1").locator("..");
  await expect(header.getByText(strings.purchasing.statuses.void, { exact: true })).toBeVisible();
  await settled();
  await page.screenshot({ path: shot("bill-voided"), fullPage: true });

  const nextBill: VendorBillDto = {
    ...paidBill,
    id: "synthetic-approved-bill",
    billNumber: "DE-FIXTURE-02",
    status: "APPROVED",
    payments: [],
    totals: { ...paidBill.totals, paidCents: 0, dueCents: 11_900 },
    correctionByReversal: undefined,
  };
  const nextPath = `/purchasing/vendor-bills/${nextBill.id}`;
  await context.route(
    (url) => url.pathname === `/api${nextPath}`,
    (route) => route.fulfill({ json: { vendorBill: nextBill } })
  );
  await context.route(
    (url) => url.pathname === `/api${nextPath}/post`,
    (route) => {
      nextBill.status = "POSTED";
      nextBill.correctionByReversal = true;
      return route.fulfill({
        json: { vendorBill: { ...nextBill, correctionByReversal: undefined } },
      });
    }
  );
  const otherBill = {
    ...nextBill,
    id: "synthetic-other-bill",
    billNumber: "DE-FIXTURE-03",
    status: "POSTED",
    correctionByReversal: true,
  };
  const otherPath = `/purchasing/vendor-bills/${otherBill.id}`;
  await context.route(
    (url) => url.pathname === `/api${otherPath}`,
    (route) => route.fulfill({ json: { vendorBill: otherBill } })
  );
  await page.goto(`http://127.0.0.1:5192${nextPath}`);
  await page.getByRole("button", { name: strings.purchasing.actions.post, exact: true }).click();
  await expect(correct).toBeVisible();
  await settled();
  await page.screenshot({ path: shot("correct-after-posting"), fullPage: true });
  await correct.click();
  await dialog.getByLabel(copy.reason).fill("Reason for the posted bill");
  // Simulate an in-app route change that only swaps the bill ID.
  await page.evaluate((path) => {
    history.pushState({ idx: history.state.idx + 1 }, "", path);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, otherPath);
  await expect(page.getByText(otherBill.billNumber, { exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await correct.click();
  await expect(dialog.getByLabel(copy.reason)).toBeEmpty();
});
