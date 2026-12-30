import { expect, test } from "@playwright/test";
import { checkPage, shot } from "./claims-helpers";
import { ClaimsApiState, open } from "./claims-mock";

function approved(state: ClaimsApiState, patch: Parameters<ClaimsApiState["draft"]>[0] = {}) {
  const claim = state.create(state.draft(patch));
  state.attach(claim);
  state.submit(claim);
  state.decide(claim, {
    version: claim.version,
    decision: "APPROVE",
    note: null,
    acceptedExceptions: [],
  });
  return claim;
}

test("a bookkeeper records payments and exports each line once", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  const claim = approved(state, { amountCents: 10_000 });
  const page = await open(browser, state, "bookkeeper");
  await page.goto("/expenses/claims/bookkeeping");
  const list = page.getByRole("table");
  await expect(list.getByText("Not paid back")).toBeVisible();
  await expect(list.getByText("Not exported", { exact: true })).toBeVisible();
  await checkPage(page);
  await shot(page, testInfo, "claim-bookkeeping-desktop.png");
  await page.getByRole("link", { name: "Synthetic Rail" }).first().click();

  await expect(page.getByText("Corely does not send money.")).toBeVisible();
  await page.getByLabel("Amount paid (EUR)").fill("40.00");
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Enter an amount, the payment date" })
  ).toBeInViewport();
  await page.getByLabel("Paid on").fill("2026-12-10");
  await page.getByLabel("Payment reference").fill("SEPA 2026-12-10/17");
  await page.getByLabel("Payment method").selectOption("BANK_TRANSFER");
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded.")).toBeInViewport();
  await expect(page.getByText("Partly paid back")).toBeVisible();
  await expect(page.getByText(/SEPA 2026-12-10\/17.*Bank transfer/)).toBeVisible();
  await expect(page.getByLabel("Amount paid (EUR)")).toHaveValue("60.00");
  await expect(page.getByText("does not mean the money was paid back")).toHaveCount(0);
  await checkPage(page);
  await page.getByRole("button", { name: "Record payment" }).scrollIntoViewIfNeeded();
  await shot(page, testInfo, "claim-partly-paid-desktop.png");

  await page.getByRole("link", { name: "Back to claim bookkeeping" }).click();
  await page.getByRole("link", { name: "Exports" }).click();
  await expect(page.getByText("Claims with something new to export: 1")).toBeVisible();
  await page.getByRole("button", { name: "Create export" }).click();
  await expect(page.getByRole("heading", { name: "Export 1" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Lines" }).getByText(/^\d\. /)).toHaveText([
    "1. Claim · Ada Synthetic",
    "2. Payment · Ada Synthetic",
  ]);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toBe("export-1.csv");
  await page.getByRole("link", { name: "Back to exports" }).click();
  await expect(page.getByText("Everything is exported.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create export" })).toBeDisabled();
  await checkPage(page);
  await shot(page, testInfo, "claim-exports-desktop.png");
  expect(claim.payments).toHaveLength(1);
});

test("a correction after the export reverses the old line", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  const claim = approved(state, { amountCents: 10_000 });
  const page = await open(browser, state, "bookkeeper");
  await page.goto("/expenses/claims/exports");
  await page.getByRole("button", { name: "Create export" }).click();
  await page.getByRole("link", { name: "Synthetic Rail" }).click();
  await page.getByRole("button", { name: "Reopen for correction" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Reopen for correction" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a reason");
  await dialog.getByLabel("Reason").fill("The hotel sent a corrected invoice");
  await shot(page, testInfo, "claim-reopen-desktop.png");
  await dialog.getByRole("button", { name: "Reopen for correction" }).click();
  await expect(page.getByText("Claim reopened.")).toBeVisible();

  const employee = await open(browser, state, "employee", { mobile: true });
  await employee.goto(`/expenses/claims/${claim.id}`);
  await expect(employee.getByText("The hotel sent a corrected invoice").first()).toBeVisible();
  await checkPage(employee);
  claim.workingDraft = state.draft({ amountCents: 8000 });
  state.submit(claim);
  state.decide(claim, {
    version: claim.version,
    decision: "APPROVE",
    note: null,
    acceptedExceptions: [],
  });

  await page.goto("/expenses/claims/exports");
  await page.getByRole("button", { name: "Create export" }).click();
  await expect(page.getByText("Reverses a line of export 1")).toBeVisible();
  await expect(page.getByText("-€100.00")).toBeVisible();
  await checkPage(page);
  await shot(page, testInfo, "claim-export-correction-desktop.png");
});

test("a wrong payment is voided on a phone and the employee sees it", async ({
  browser,
}, testInfo) => {
  const state = new ClaimsApiState();
  const claim = approved(state, { amountCents: 10_000 });
  claim.payments = [
    {
      id: "30000000-0000-4000-8000-000000000099",
      amountCents: 10_000,
      currency: "EUR",
      paidOn: "2026-12-10",
      reference: "Gehaltslauf 12/2026",
      note: null,
      recordedAt: "2026-12-10T09:00:00.000Z",
      recordedByName: "Bea Books",
      voided: null,
    },
  ];
  const page = await open(browser, state, "bookkeeper", { language: "de", mobile: true });
  await page.goto(`/expenses/claims/${claim.id}`);
  await expect(page.getByText("Erstattet", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /^Für ungültig erklären/ }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Grund").fill("Falsche Person");
  await dialog.getByRole("button", { name: "Für ungültig erklären" }).click();
  await expect(page.getByText("Der Zahlungseintrag ist jetzt ungültig.")).toBeVisible();
  await expect(page.getByText("Nicht erstattet", { exact: true })).toBeVisible();
  await checkPage(page);
  await page.getByText("Falsche Person").scrollIntoViewIfNeeded();
  await shot(page, testInfo, "claim-payment-voided-de-mobile.png");

  const employee = await open(browser, state, "employee", { language: "vi", mobile: true });
  await employee.goto(`/expenses/claims/${claim.id}`);
  await expect(employee.getByText("Falsche Person")).toBeVisible();
  await expect(employee.getByRole("button", { name: "Ghi khoản trả" })).toHaveCount(0);
  await checkPage(employee);
  await employee.getByText("Falsche Person").scrollIntoViewIfNeeded();
  await shot(employee, testInfo, "claim-payment-employee-vi-mobile.png");
});

test("exports explain an empty list and an outage", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  state.failures.set("GET /exports", 503);
  const page = await open(browser, state, "bookkeeper", { language: "vi", mobile: true });
  await page.goto("/expenses/claims/exports");
  await expect(page.getByRole("alert")).toBeVisible();
  state.failures.clear();
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByText("Chưa có lần xuất nào")).toBeVisible();
  await checkPage(page);
  await shot(page, testInfo, "claim-exports-empty-vi-mobile.png");
});
