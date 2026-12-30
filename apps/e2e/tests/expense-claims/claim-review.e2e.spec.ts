import { expect, test } from "@playwright/test";
import { checkPage, shot } from "./claims-helpers";
import { ClaimsApiState, open } from "./claims-mock";

test("a returned claim is corrected, submitted again and approved", async ({
  browser,
}, testInfo) => {
  const state = new ClaimsApiState();
  state.settings.limits = [{ currency: "EUR", amountCents: 5000 }];
  const claim = state.create(
    state.draft({ missingReceiptReason: "The ticket machine was out of paper" })
  );
  const employee = await open(browser, state, "employee");
  await employee.goto(`/expenses/claims/${claim.id}`);
  await employee.getByRole("button", { name: "Submit claim" }).click();
  await expect(employee.getByRole("alert")).toContainText("above the limit");
  await employee.getByLabel("Why is this above the limit?").fill("Only fare still available");
  await checkPage(employee);
  await shot(employee, testInfo, "claim-over-limit-desktop.png");
  await employee.getByRole("button", { name: "Submit claim" }).click();
  await employee.getByRole("alertdialog").getByRole("button", { name: "Submit claim" }).click();
  await expect(employee.getByText("Waiting for Rita Reviewer.")).toBeVisible();

  const reviewer = await open(browser, state, "reviewer");
  await reviewer.goto("/expenses/claims/review");
  await reviewer.getByRole("link", { name: "Synthetic Rail" }).click();
  await reviewer.getByRole("button", { name: "Return for correction" }).click();
  await expect(reviewer.getByRole("alert")).toContainText("Write a note");
  await reviewer.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(reviewer.getByRole("alert")).toContainText("Accept every policy exception");
  await expect(reviewer.getByRole("alert")).toBeInViewport();
  await checkPage(reviewer);
  await shot(reviewer, testInfo, "claim-decision-refused-desktop.png");
  await reviewer.getByLabel("Note to the employee").scrollIntoViewIfNeeded();
  await shot(reviewer, testInfo, "claim-decision-desktop.png");
  await reviewer.getByLabel("Note to the employee").fill("Please add the e-mail confirmation.");
  await reviewer.getByRole("button", { name: "Return for correction" }).click();
  await expect(reviewer.getByText("Claim returned to the employee.")).toBeVisible();
  await expect(reviewer.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

  await employee.reload();
  await expect(employee.getByText("Please add the e-mail confirmation.").first()).toBeVisible();
  await checkPage(employee);
  await shot(employee, testInfo, "claim-returned-desktop.png");
  await employee.getByTestId("claim-receipt-file").setInputFiles({
    name: "confirmation.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 synthetic"),
  });
  await employee.getByRole("button", { name: "Upload receipt" }).click();
  await expect(employee.getByText("Receipt added.")).toBeVisible();
  await employee.getByRole("button", { name: "Submit claim" }).click();
  await employee.getByRole("alertdialog").getByRole("button", { name: "Submit claim" }).click();
  await expect(employee.getByText("Claim submitted for review.")).toBeVisible();

  await reviewer.reload();
  await reviewer.getByLabel("I accept this exception: Above the limit").check();
  await reviewer.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(reviewer.getByRole("alertdialog")).toContainText("separate step");
  await reviewer.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();
  await expect(reviewer.getByText("Claim approved.")).toBeInViewport();
  await expect(reviewer.getByText("does not mean the money was paid back")).toBeVisible();
  await expect(reviewer.getByText("Accepted exceptions: Above the limit")).toBeVisible();
  await checkPage(reviewer);
  await shot(reviewer, testInfo, "claim-approved-desktop.png");
});

test("a decision on a changed claim asks for a reload", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  const claim = state.create(state.draft());
  state.attach(claim);
  state.submit(claim);
  const reviewer = await open(browser, state, "reviewer", { language: "de", mobile: true });
  await reviewer.goto(`/expenses/claims/${claim.id}`);
  await expect(reviewer.getByRole("heading", { name: "Ihre Entscheidung" })).toBeVisible();
  await checkPage(reviewer);
  await shot(reviewer, testInfo, "claim-decision-de-mobile.png");
  // Taken back, corrected and submitted again while the page was open.
  claim.workingDraft = state.draft({ amountCents: 4200 });
  state.submit(claim);
  await reviewer.getByRole("button", { name: "Genehmigen" }).click();
  await reviewer.getByRole("alertdialog").getByRole("button", { name: "Genehmigen" }).click();
  await expect(reviewer.getByRole("alert")).toContainText("an anderer Stelle geändert");
  expect(claim.status).toBe("SUBMITTED");
  await reviewer.getByRole("button", { name: "Auslage neu laden" }).click();
  await expect(reviewer.getByText("42,00").first()).toBeVisible();
});

test("an administrator configures reviewers, amounts and limits", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  state.settings = { ...state.settings, version: 0, reviewerUserId: null };
  const page = await open(browser, state, "admin");
  await page.goto("/expenses/claims/review");
  await page.getByRole("link", { name: "Review settings" }).click();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("alert")).toContainText("Choose a default reviewer");
  await page.getByLabel("Default reviewer").selectOption({ label: "Rita Reviewer" });
  await page.getByLabel("Alternate reviewer").selectOption({ label: "Omar Admin" });
  await page.getByRole("button", { name: "Add amount" }).click();
  await page.getByLabel("From amount").fill("500");
  await page.getByLabel("Reviewer", { exact: true }).selectOption({ label: "Omar Admin" });
  await page.getByRole("button", { name: "Add limit" }).click();
  await page.getByLabel("Limit", { exact: true }).fill("100.50");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  expect(state.settings).toMatchObject({
    version: 1,
    reviewerUserId: "user-rita",
    alternateReviewerUserId: "user-omar",
    thresholds: [{ currency: "EUR", amountCents: 50_000, reviewerUserId: "user-omar" }],
    limits: [{ currency: "EUR", amountCents: 10_050 }],
  });
  await checkPage(page);
  await shot(page, testInfo, "claim-settings-desktop.png");

  state.settings = { ...state.settings, version: 5, unavailableReviewerIds: ["user-rita"] };
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("alert")).toContainText("settings changed somewhere else");
  await page.getByRole("button", { name: "Reload settings" }).click();
  await expect(page.getByLabel("Default reviewer")).toContainText(
    "Rita Reviewer (can no longer review)"
  );

  const mobile = await open(browser, state, "admin", { language: "vi", mobile: true });
  await mobile.goto("/expenses/claims/settings");
  await expect(mobile.getByLabel("Người duyệt mặc định")).toBeVisible();
  await checkPage(mobile);
  await shot(mobile, testInfo, "claim-settings-vi-mobile.png");
});

test("the employee learns that the reviewer is gone", async ({ browser }, testInfo) => {
  const state = new ClaimsApiState();
  state.settings.unavailableReviewerIds = ["user-rita"];
  const claim = state.create(state.draft());
  state.attach(claim);
  state.submit(claim);
  const page = await open(browser, state, "employee", { mobile: true });
  await page.goto(`/expenses/claims/${claim.id}`);
  await expect(page.getByRole("alert")).toContainText("can no longer review claims");
  await checkPage(page);
  await shot(page, testInfo, "claim-reviewer-unavailable-mobile.png");
});
