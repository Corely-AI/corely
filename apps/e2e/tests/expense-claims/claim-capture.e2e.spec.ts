import { expect, test } from "@playwright/test";
import { checkPage, shot } from "./claims-helpers";
import { ClaimsApiState, open } from "./claims-mock";

// Synthetic API only; run with `--config playwright.expense-claims.config.ts`.
const receipt = {
  name: "ticket.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4 synthetic"),
};

test("employee captures, submits and corrects a claim", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  state.allocations = [
    {
      typeId: "cost-centre",
      name: "Cost centre",
      required: true,
      allowMultiple: false,
      values: [
        { id: "sales", name: "Sales" },
        { id: "support", name: "Support" },
      ],
    },
  ];
  const page = await open(browser, state, "employee");
  await page.goto("/expenses/claims");
  await expect(page.getByText("No claims yet")).toBeVisible();
  await shot(page, testInfo, "claims-empty-desktop.png");

  await page.getByRole("link", { name: "New claim" }).click();
  await page.getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByRole("alert")).toContainText("Merchant, Expense date, Amount, Category");
  await page.getByLabel("Merchant").fill("Synthetic Rail");
  await page.getByLabel("Expense date").fill("2026-12-08");
  await page.getByLabel("Amount").fill("89.505");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("alert")).toContainText("fits the currency");
  await page.getByLabel("Amount").fill("89.50");
  await page.getByLabel("Category").selectOption("travel");
  await page.getByLabel("Cost centre *").selectOption("sales");
  await page.getByLabel("Business purpose").fill("Train to the synthetic customer workshop");
  await page.getByLabel("I paid this with my own money").check();
  await page.getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByRole("alert")).toContainText("Attach the receipt or explain");
  await shot(page, testInfo, "claim-new-missing-receipt-desktop.png");

  // Attaching saves the typed draft first, so nothing is lost.
  await page.getByTestId("claim-receipt-file").setInputFiles(receipt);
  const uploaded = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /^\/api\/expense-claims\/[0-9a-f-]{36}\/receipts$/.test(new URL(response.url()).pathname)
  );
  await page.getByRole("button", { name: "Upload receipt" }).click();
  expect((await uploaded).ok()).toBe(true);
  await expect(page).toHaveURL(/\/expenses\/claims\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Business purpose")).toHaveValue(/customer workshop/);
  await expect(page.getByRole("button", { name: "Open receipt: ticket.pdf" })).toBeVisible();
  await checkPage(page);
  await shot(page, testInfo, "claim-draft-desktop.png");

  await page.getByRole("button", { name: "Submit claim" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("€89.50");
  await expect(dialog).toContainText("does not mean the claim is approved or paid");
  await dialog.getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByText("Claim submitted for review.")).toBeVisible();
  await expect(page.getByText("Waiting for review")).toBeVisible();
  await expect(page.getByText("Sales", { exact: true })).toBeVisible();
  await checkPage(page);
  await shot(page, testInfo, "claim-submitted-desktop.png");

  await page.getByRole("button", { name: "Take back" }).click();
  await page.getByLabel("Amount").fill("79.50");
  await page.getByRole("button", { name: "Submit claim" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByText("€79.50")).toBeVisible();
  await page.getByText(/^Submission 1 ·/).click();
  await expect(page.getByText("€89.50")).toBeVisible();
  await shot(page, testInfo, "claim-corrected-desktop.png");
  expect(state.claims).toHaveLength(1);
  expect(new Set(state.commandKeys).size).toBe(state.commandKeys.length);
});

test("a stale claim asks for a reload and a failed save can be retried", async ({
  browser,
}, testInfo) => {
  const state = new ClaimsApiState();
  const claim = state.create(state.draft());
  const page = await open(browser, state, "employee");
  await page.goto(`/expenses/claims/${claim.id}`);
  await page.getByLabel("Merchant").fill("Edited here");
  state.failures.set(`PATCH /${claim.id}`, 503);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("alert")).toContainText("was not saved");
  await expect(page.getByLabel("Merchant")).toHaveValue("Edited here");
  state.failures.clear();

  claim.workingDraft = state.draft({ merchant: "Edited elsewhere" });
  claim.version += 1;
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("alert")).toContainText("changed somewhere else");
  await shot(page, testInfo, "claim-stale-desktop.png");
  await page.getByRole("button", { name: "Reload claim" }).click();
  await expect(page.getByLabel("Merchant")).toHaveValue("Edited elsewhere");

  await page.getByRole("button", { name: "Withdraw claim" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Withdraw claim" }).click();
  await expect(page.getByText("Claim withdrawn.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit claim" })).toHaveCount(0);
});

test("reviewers read submitted facts but never drafts", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  state.create(state.draft({ merchant: "Private draft" }));
  const claim = state.create(state.draft());
  state.attach(claim);
  state.submit(claim);
  const page = await open(browser, state, "reviewer");
  await page.goto("/expenses/claims/review");
  await expect(page.getByRole("cell", { name: "Ada Synthetic" })).toBeVisible();
  await expect(page.getByText("Private draft")).toHaveCount(0);
  await checkPage(page);
  await shot(page, testInfo, "claim-review-list-desktop.png");
  await page.getByRole("link", { name: "Synthetic Rail" }).click();
  await expect(page.getByRole("definition").filter({ hasText: "€89.50" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Take back" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to claim review" })).toBeVisible();
  const original = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Open receipt: ticket.pdf" }).click();
  await expect(await original).toHaveURL(/synthetic-receipt/);
});

test("mobile, localized, loading, outage and denied states", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  const claim = state.create(state.draft());
  state.attach(claim);
  state.submit(claim);
  const draft = state.create(
    state.draft({ merchant: "Quán Cà Phê Thử", currency: "VND", amountCents: 250000 })
  );
  const english = await open(browser, state, "employee", { mobile: true });
  let release = () => {};
  state.hold = new Promise((resolve) => {
    release = resolve;
  });
  await english.goto("/expenses/claims");
  await expect(
    english.getByRole("status").filter({ hasText: "Loading claims" }).first()
  ).toBeAttached();
  await shot(english, testInfo, "claims-loading-mobile.png");
  release();
  await expect(english.getByRole("listitem").filter({ hasText: "€89.50" })).toBeVisible();
  await expect(english.getByRole("listitem").filter({ hasText: "250,000" })).toBeVisible();
  await checkPage(english);
  await shot(english, testInfo, "claims-list-mobile.png");

  const german = await open(browser, state, "employee", { language: "de", mobile: true });
  await german.goto(`/expenses/claims/${draft.id}`);
  await expect(german.getByLabel("Geschäftlicher Anlass")).toBeVisible();
  await checkPage(german);
  await shot(german, testInfo, "claim-draft-de-mobile.png");
  const vietnamese = await open(browser, state, "employee", { language: "vi" });
  await vietnamese.goto("/expenses/claims");
  await expect(vietnamese.getByText("Chờ duyệt").last()).toBeVisible();
  await shot(vietnamese, testInfo, "claims-list-vi-desktop.png");

  state.failures.set("GET ", 503);
  await english.reload();
  await expect(english.getByRole("alert")).toContainText("could not be loaded");
  state.failures.set("GET ", 403);
  await english.reload();
  await expect(english.getByRole("alert")).toContainText("do not have access");
  await expect(english.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await shot(english, testInfo, "claims-denied-mobile.png");
});
