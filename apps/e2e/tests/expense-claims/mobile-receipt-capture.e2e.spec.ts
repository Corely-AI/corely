import { expect, test } from "@playwright/test";
import type { ExpenseReceiptDraft, ExpenseReceiptDraftFields } from "@corely/contracts";
import { checkPage, shot } from "./claims-helpers";
import { ClaimsApiState, open } from "./claims-mock";

const photo = {
  name: "synthetic-meal.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAIAAAACWCAAAAAAz2t+RAAAAt0lEQVR42u3cywmAMBAFQKvyYDM2YRUWY2VWkJMFCCF+kw3zzhIH8lyEQIa9cgYAgHYA6dcAAAAAAAAABABMbwYAICTAHAAAaAAwPwiAEgIAAAAAdADY3o8tAAAAAAAIB1ivJ79AOIAOAADEGES5d/wyiL4E6AAAQLA/olqD6EuADgAAAAAAACQnJk5MAAAAAGoDxtKcVy94DgDAZwgAAAAAcAOwXE5vAB0AAAAAAOgf4DIcgEqAA561rqEHGeWmAAAAAElFTkSuQmCC",
    "base64"
  ),
};

test("a company-paid photo is previewed, uploaded safely and submitted in Expenses", async ({
  browser,
}, testInfo) => {
  const state = new ClaimsApiState();
  const page = await open(browser, state, "employee", { mobile: true });
  await page.context().route(
    (url) => url.pathname === "/api/workspaces",
    (route) =>
      route.fulfill({
        json: {
          workspaces: [
            {
              id: "workspace-a",
              name: "Linden studio",
              legalEntityId: "legal-workspace-a",
              kind: "COMPANY",
              currency: "EUR",
              onboardingStatus: "DONE",
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ],
        },
      })
  );
  const uploads: string[] = [];
  let outage = true;
  let record: ExpenseReceiptDraft | undefined;
  await page.context().route(
    (url) => url.pathname.startsWith("/api/expense-receipts"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      expect((await request.allHeaders())["x-workspace-id"]).toBe("workspace-a");
      if (path === "/api/expense-receipts/settings") {
        return route.fulfill({ json: { requireMealParticipants: true } });
      }
      if (request.method() === "POST") {
        const input = request.postDataJSON();
        expect(input.companyCapture).toBe(true);
        uploads.push(input.idempotencyKey);
        if (outage) {
          return route.fulfill({ status: 503, json: { message: "Synthetic interrupted upload" } });
        }
        record = {
          id: "email-receipt-synthetic",
          claimantUserId: "user-ada",
          receivedAt: "2026-12-10T09:00:00.000Z",
          filename: input.fileName,
          merchant: null,
          expenseDate: null,
          amountCents: null,
          currency: null,
          category: null,
          companyReceipt: { paymentMethod: null, businessPurpose: "" },
          submittedExpenseId: null,
        };
        return route.fulfill({ status: 201, json: record });
      }
      if (path === "/api/expense-receipts") {
        return route.fulfill({
          json: { items: record ? [record] : [], nextCursor: null, canReview: false },
        });
      }
      if (record && request.method() === "PATCH") {
        const { submit, ...fields }: ExpenseReceiptDraftFields & { submit: boolean } =
          request.postDataJSON();
        record = { ...record, ...fields, submittedExpenseId: submit ? record.id : null };
      }
      return route.fulfill({ json: record });
    }
  );

  await page.goto("/expenses/receipt-inbox?capture=1");
  await expect(page.getByRole("link", { name: /I paid personally/ })).toHaveAttribute(
    "href",
    "/expenses/claims/new"
  );
  const camera = page.getByTestId("company-receipt-camera");
  await expect(camera).toHaveAttribute("capture", "environment");
  await camera.setInputFiles(photo);
  await expect(page.getByRole("img", { name: photo.name })).toBeVisible();
  const replacement = { ...photo, name: "synthetic-replacement.png" };
  await page.getByTestId("company-receipt-file").setInputFiles(replacement);
  const preview = page.getByRole("img", { name: replacement.name });
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(128);
  await shot(page, testInfo, "finance-947-company-photo-mobile.png");
  await page.getByRole("button", { name: "Upload receipt" }).click();
  await expect(page.getByRole("alert")).toContainText("upload did not finish");
  outage = false;
  await page.getByRole("button", { name: "Upload receipt" }).click();
  await expect(page).toHaveURL(/receipt=email-receipt-synthetic/);

  await page.getByLabel("Merchant").fill("Synthetic Café");
  await page.getByLabel("Date", { exact: true }).fill("2026-12-10");
  await expect(page.getByLabel("Amount")).toHaveAttribute("inputmode", "decimal");
  await expect(page.getByLabel("Currency")).toHaveValue("EUR");
  await expect(page.getByLabel("Category")).not.toContainText(/70%/);
  await page.getByLabel("Category").selectOption("MEALS_CLIENT_ENTERTAINMENT");
  await page.getByLabel("Who paid?").selectOption("AUTOMATIC_DEBIT");
  await page.getByLabel("Business purpose").fill("Discuss the synthetic design proposal");
  await page.getByLabel("Meal participants").fill("Synthetic attendee");
  const submit = page.getByRole("button", { name: "Submit expense" });
  await expect(submit).toBeDisabled();
  await page.getByLabel("Amount").fill("6.50");
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH");
  await page.getByRole("button", { name: "Save draft" }).click();
  expect((await saved).ok()).toBe(true);
  expect(record).toMatchObject({
    amountCents: 650,
    amountScale: 2,
    currency: "EUR",
    submittedExpenseId: null,
  });
  await page.reload();
  await expect(page.getByLabel("Amount")).toHaveValue("6.50");
  for (const partial of ["", "U", "US"]) {
    await page.getByLabel("Currency").fill(partial);
    await expect(page.getByLabel("Amount")).toHaveValue("6.50");
    await expect(submit).toBeDisabled();
  }
  await page.getByLabel("Currency").fill("JPY");
  await expect(page.getByLabel("Amount")).toHaveValue("6.50");
  await expect(submit).toBeDisabled();
  await page.getByLabel("Amount").scrollIntoViewIfNeeded();
  await shot(page, testInfo, "finance-947-currency-change-mobile.png");
  await page.getByLabel("Amount").fill("650");
  await checkPage(page);
  await submit.click();
  await expect(page.getByRole("link", { name: /View expense/i })).toBeVisible();
  expect(record).toMatchObject({
    amountCents: 650,
    amountScale: 0,
    currency: "JPY",
    companyReceipt: {
      paymentMethod: "AUTOMATIC_DEBIT",
      mealDetails: { participants: "Synthetic attendee" },
    },
  });
  expect(uploads.length).toBeGreaterThan(1);
  expect(new Set(uploads).size).toBe(1);
  expect(state.claims).toHaveLength(0);
  await shot(page, testInfo, "finance-947-company-submitted-mobile.png");
  await page.context().close();
});

test("a personal customer meal requires participants when configured and keeps its receipt locally during a retry", async ({
  browser,
}, testInfo) => {
  const state = new ClaimsApiState();
  state.settings.requireMealParticipants = true;
  const claim = state.create(
    state.draft({ category: "MEALS_CLIENT_ENTERTAINMENT", missingReceiptReason: "No paper copy" })
  );
  const page = await open(browser, state, "employee");
  const attemptKeys: Array<string | undefined> = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === `/api/expense-claims/${claim.id}/receipts`
    ) {
      attemptKeys.push(request.headers()["x-idempotency-key"]);
    }
  });
  await page.goto(`/expenses/claims/${claim.id}`);
  const participants = page.getByLabel("Meal participants");
  await expect(participants).toHaveAttribute("required", "");
  await page.getByRole("button", { name: "Submit claim" }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Add the meal participants");
  await participants.fill("Synthetic attendee");
  await page.getByTestId("claim-receipt-camera").setInputFiles(photo);
  await expect(page.getByRole("img", { name: photo.name })).toBeVisible();
  await shot(page, testInfo, "finance-947-personal-meal-desktop.png");
  // Lose the response from the initial request and both automatic HTTP retries.
  state.failuresAfterCommit.set(`POST /${claim.id}/receipts`, 3);
  await page.getByRole("button", { name: "Upload receipt" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("img", { name: photo.name })).toBeVisible();
  expect(claim.receipts).toHaveLength(1);
  await page.getByRole("button", { name: "Upload receipt" }).click();
  await expect(page.getByText("Receipt added.")).toBeVisible();
  expect(claim.receipts).toHaveLength(1);
  expect(attemptKeys.length).toBeGreaterThanOrEqual(2);
  expect(attemptKeys[0]).toBeTruthy();
  expect([...new Set(attemptKeys)]).toEqual([attemptKeys[0]]);
  await page.getByLabel("I paid this with my own money").check();
  await page.getByRole("button", { name: "Submit claim" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByText("Claim submitted for review.")).toBeVisible();
  expect(state.claims).toHaveLength(1);
  expect(claim.submissions[0].facts.mealDetails?.participants).toBe("Synthetic attendee");
  await page.context().close();
});

test("claim-only users can open personal capture without fetching the receipt inbox", async ({
  browser,
}, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "employee", { mobile: true });
  const inboxRequests: string[] = [];
  await page.context().route("**/api/identity/permissions/effective", (route) =>
    route.fulfill({
      json: { permissions: { allowAll: false, allowed: ["expenses.claims.submit"], denied: [] } },
    })
  );
  await page.context().route(
    (url) => url.pathname.startsWith("/api/expense-receipts"),
    (route) => {
      inboxRequests.push(route.request().url());
      return route.fulfill({ status: 403, json: { message: "Synthetic receipt inbox denial" } });
    }
  );
  await page.goto("/expenses/receipt-inbox?capture=1&receipt=synthetic-unreadable-draft");
  const personal = page.getByRole("link", { name: /I paid personally/ });
  await expect(personal).toBeVisible();
  await expect(page.getByText("Capture a receipt", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Upload receipt" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await shot(page, testInfo, "finance-947-claim-only-capture-mobile.png");
  await personal.click();
  await expect(page).toHaveURL(/\/expenses\/claims\/new$/);
  expect(inboxRequests).toEqual([]);
  await page.context().close();
});

test("reconciles an accepted upload before sending a different receipt", async ({ browser }) => {
  const state = new ClaimsApiState();
  const claim = state.create(state.draft());
  const page = await open(browser, state, "employee");
  await page.goto(`/expenses/claims/${claim.id}`);
  const first = { ...photo, name: "original-capture.png" };
  const replacement = {
    ...photo,
    name: "replacement.png",
    buffer: Buffer.concat([photo.buffer, Buffer.from("second synthetic receipt")]),
  };
  await page.getByTestId("claim-receipt-camera").setInputFiles(first);
  state.failuresAfterCommit.set(`POST /${claim.id}/receipts`, 3);
  await page.getByRole("button", { name: "Upload receipt" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(claim.receipts.map(({ name }) => name)).toEqual([first.name]);
  await page.getByTestId("claim-receipt-camera").setInputFiles(replacement);
  await page.getByRole("button", { name: "Upload receipt" }).click();
  await expect(page.getByText("Receipt added.")).toBeVisible();
  expect(claim.receipts.map(({ name }) => name)).toEqual([first.name, replacement.name]);
  await page.context().close();
});

test("hides the expenses capture entry point for users with read-only access", async ({
  browser,
}) => {
  const page = await open(browser, new ClaimsApiState(), "employee");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.context().route(
    (url) =>
      url.pathname === "/api/platform/dimensions/types" ||
      url.pathname === "/api/platform/custom-fields/indexed",
    (route) => route.fulfill({ json: [] })
  );
  await page.context().route(
    (url) => url.pathname === "/api/expenses",
    (route) =>
      route.fulfill({
        json: { items: [], pageInfo: { page: 1, pageSize: 20, total: 0, hasNextPage: false } },
      })
  );
  await page.context().route(
    (url) => url.pathname === "/api/identity/permissions/effective",
    (route) =>
      route.fulfill({
        json: { permissions: { allowAll: false, allowed: ["expenses.read"], denied: [] } },
      })
  );
  await page.goto("/expenses");
  await expect
    .poll(async () => ({
      loaded: await page.getByRole("link", { name: "Emailed receipts" }).isVisible(),
      errors,
    }))
    .toEqual({ loaded: true, errors: [] });
  await expect(page.getByRole("link", { name: "Capture a receipt" })).toHaveCount(0);
  await page.context().close();
});
