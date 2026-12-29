import { expect, test } from "@playwright/test";
import type { SupplierCreditEntry, VendorBillDto, VendorBillTopUpView } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const billId = "synthetic-balance-top-up";
const workspaceId = "workspace-a";
const stamp = "2026-04-04T12:00:00.000Z";
const bill: VendorBillDto = {
  id: billId,
  tenantId: "tenant-a",
  workspaceId,
  billNumber: "TOP-UP-2",
  status: "PAID",
  supplierPartyId: "supplier-a",
  supplierName: "Synthetic Supplies",
  billDate: "2026-04-04",
  dueDate: "2026-04-05",
  currency: "CAD",
  createdAt: stamp,
  updatedAt: stamp,
  lineItems: [
    {
      id: "line-a",
      description: "Prepayment",
      quantity: 1,
      unitCostCents: 10000,
    },
  ],
  totals: { subtotalCents: 10000, taxCents: 0, totalCents: 10000, paidCents: 10000, dueCents: 0 },
};

test("a paid top-up needs separate supplier credit and retains reversed evidence", async ({
  browser,
}, testInfo) => {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  let record: VendorBillTopUpView = {
    version: 1,
    purpose: "BALANCE_TOP_UP",
    suggestedPurpose: "BALANCE_TOP_UP",
    supplierDefaultVersion: 1,
    confirmationCurrent: true,
    sourceReference: "TOP-UP-2",
    supportingEvidence: "Original supplier statement.",
    totalMinor: 10000,
    paidMinor: 10000,
    currency: "CAD",
    amountScale: 2,
    creditStatus: "UNRECORDED",
    matchingCreditMinor: 0,
    followUpCredit: true,
    credits: [],
  };
  for (const context of [desktop, phone]) {
    await legacyInvoiceTransport(context);
    await context.route(`**/api/purchasing/vendor-bills/${billId}`, (route) =>
      route.fulfill({ json: { vendorBill: bill } })
    );
    await context.route(`**/api/purchasing/vendor-bills/${billId}/top-up`, (route) =>
      route.fulfill({ json: record })
    );
    await context.route(
      `**/api/purchasing/vendor-bills/${billId}/supplier-credits`,
      async (route) => {
        const command = route.request().postDataJSON();
        expect(route.request().headers()["x-workspace-id"]).toBe(workspaceId);
        expect(command.expectedVersion).toBe(record.version);
        if (command.action === "RECORD") {
          expect(command).toMatchObject({
            amountMinor: 10000,
            amountScale: 2,
            currency: "CAD",
            externalReference: "Credit statement 4",
          });
          const entry: SupplierCreditEntry = {
            id: "d81ad340-ab91-4e8d-a480-9a7aa1e8e683",
            creditDate: command.creditDate,
            amountMinor: command.amountMinor,
            amountScale: command.amountScale,
            currency: command.currency,
            externalReference: command.externalReference,
            supportingEvidence: command.supportingEvidence,
            recordedAt: stamp,
            recordedBy: "user-a",
            reversal: null,
          };
          record = {
            ...record,
            version: 2,
            creditStatus: "MATCHED",
            matchingCreditMinor: 10000,
            followUpCredit: false,
            credits: [entry],
          };
        } else {
          expect(command).toMatchObject({ action: "REVERSE", reason: "Wrong statement" });
          record = {
            ...record,
            version: 3,
            creditStatus: "REVERSED",
            matchingCreditMinor: 0,
            followUpCredit: true,
            credits: record.credits.map((entry) => ({
              ...entry,
              reversal: { reason: command.reason, actorId: "user-a", at: stamp },
            })),
          };
        }
        return route.fulfill({ json: record });
      }
    );
  }
  const main = await desktop.newPage();
  const path = `/purchasing/vendor-bills/${billId}`;
  await main.goto(path);
  await expect(main.getByText("Awaiting credit", { exact: true })).toBeVisible();
  await main.getByRole("heading", { name: "Purchase purpose" }).scrollIntoViewIfNeeded();
  await main.screenshot({ path: testInfo.outputPath("paid-awaiting-credit-desktop.png") });
  await main.getByRole("button", { name: "Record supplier credit" }).click();
  await main.getByLabel("External credit reference").fill("Credit statement 4");
  await main.getByLabel("Credit date").fill("2026-04-04");
  await main.getByLabel("Credit amount (minor units)").fill("10000");
  await main.getByLabel("Supporting evidence").fill("Supplier credit statement.");
  await main.getByRole("button", { name: "Record supplier credit" }).click();
  await expect(main.getByText("Matched", { exact: true })).toBeVisible();

  const mobile = await phone.newPage();
  await mobile.goto(path);
  await expect(mobile.getByText("Matched", { exact: true })).toBeVisible();
  await mobile.getByRole("heading", { name: "Purchase purpose" }).scrollIntoViewIfNeeded();
  await mobile.screenshot({ path: testInfo.outputPath("matched-credit-phone.png") });
  await mobile.getByRole("button", { name: "Reverse credit evidence" }).click();
  await mobile.getByLabel("Reason", { exact: true }).fill("Wrong statement");
  await mobile.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(mobile.getByText("Credit statement 4", { exact: false })).toBeVisible();
  await expect(mobile.getByText("Wrong statement", { exact: false })).toBeVisible();
  await expect(
    mobile.getByText("Follow up with the supplier to confirm the remaining credit.")
  ).toBeVisible();
  expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390
  );
  await desktop.close();
  await phone.close();
});
