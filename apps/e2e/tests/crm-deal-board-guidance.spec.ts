import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const expectUi = expect.configure({ timeout: 25_000 });
test.use({ hasTouch: true });
test.describe.configure({ timeout: 180_000 });

test("loads guidance on an owner-grouped card and applies a reviewed task", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  const hostLogin = await request.post(apiUrl + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
  const enabled = await request.patch(
    apiUrl + "/platform/tenants/" + testData.tenant.id + "/apps/crm",
    {
      headers: { Authorization: "Bearer " + host.accessToken },
      data: { enabled: true },
    }
  );
  expect(enabled.ok()).toBe(true);
  const credentials = { email: testData.user.email, password: testData.user.password };
  const login = await request.post(apiUrl + "/auth/login", {
    data: { ...credentials, tenantId: testData.tenant.id },
  });
  expect(login.ok()).toBe(true);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = {
    Authorization: "Bearer " + accessToken,
    "X-Workspace-Id": testData.workspace.id,
  };
  const customer = await request.post(apiUrl + "/customers", {
    headers,
    data: { displayName: "Canal Books" },
  });
  expect(customer.ok()).toBe(true);
  const { id: partyId } = (await customer.json()) as { id: string };

  const response = await request.post(apiUrl + "/crm/deals", {
    headers,
    data: { title: "Canal Books renewal", partyId, expectedCloseDate: "2025-11-15" },
  });
  expect(response.ok()).toBe(true);
  const { id: dealId } = (await response.json()) as { id: string };
  const lastAt = new Date(Date.now() - 15 * 86400000).toISOString();
  const past = await request.post(apiUrl + "/crm/activities", {
    headers,
    data: { dealId, type: "NOTE", subject: "Synthetic board history", activityDate: lastAt },
  });
  expect(past.ok()).toBe(true);
  const setAi = async (aiEnabled: boolean) => {
    const settings = await request.patch(apiUrl + "/crm/ai/settings", {
      headers,
      data: { aiEnabled },
    });
    expect(settings.ok()).toBe(true);
  };
  await setAi(false);
  let guidanceRequests = 0;
  let mockSuggestion = false;
  await page.route("**/crm/reports/deal-board/guidance", async (route) => {
    guidanceRequests += 1;
    if (!mockSuggestion) return route.continue();
    await route.fulfill({
      json: {
        checkedAt: new Date().toISOString(),
        expectedCloseDate: "2025-11-15",
        dealCreatedAt: lastAt,
        activity: { lastAt: null, nextDueAt: null },
        overdue: false,
        inactive: true,
        suggestion: { status: "ready", action: "confirmNextStep" },
      },
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/auth/login?tenant=" + encodeURIComponent(testData.tenant.id));
  await page.locator(selectors.auth.loginEmailInput).fill(credentials.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(credentials.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  await page.goto("/crm/deals?view=board&lang=en");
  const board = page.getByTestId("crm-deals-board");

  const card = board.getByTestId("crm-deal-kanban-card-" + dealId);
  const grouping = page.getByRole("combobox", { name: "Group deals by" });
  await expectUi(grouping).toHaveText("By stage");
  await selectCrmOption(page, grouping, "By owner");
  await expectUi(board.getByTestId("crm-board-owner-column")).toHaveCount(1);
  await expectUi(card.getByText("Stage: Discovery", { exact: true })).toBeVisible();
  await expectUi(card.getByRole("button", { name: "Drag deal" })).toHaveCount(0);
  const open = card.getByRole("button", { name: "Why attention is needed" });
  await expectUi(open).toBeVisible();
  expect(guidanceRequests).toBe(0);
  await open.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Deal guidance" });
  await expectUi(
    dialog.getByText("The last visible activity was more than 10 days ago.")
  ).toBeVisible();
  await expectUi(dialog.getByRole("button", { name: "Schedule activity" })).toBeVisible();
  await expectUi(dialog.getByText("AI guidance is disabled for this workspace.")).toBeVisible();
  expect(guidanceRequests).toBe(1);
  await page.screenshot({
    path: testInfo.outputPath("desktop-guidance-fallback.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expectUi(open).toBeFocused();
  await setAi(true);
  mockSuggestion = true;
  await page.setViewportSize({ width: 390, height: 844 });
  await open.tap();
  await expectUi(dialog.getByText("Suggested task: Confirm the next step")).toBeVisible();
  await expectUi(
    dialog.getByText("This deal was created more than 10 days ago and has no visible activity.")
  ).toBeVisible();
  await expectUi(dialog.getByText("Deal created", { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("phone-guidance.png"),
    animations: "disabled",
  });
  for (const [locale, label, title] of [
    ["de", "Warum Handlungsbedarf besteht", "Hinweise zum Deal"],
    ["vi", "V\u00ec sao c\u1ea7n ch\u00fa \u00fd", "G\u1ee3i \u00fd cho c\u01a1 h\u1ed9i"],
  ]) {
    await page.goto("/crm/deals?view=board&lang=" + locale);
    await card.getByRole("button", { name: label }).tap();
    await expectUi(page.getByRole("dialog", { name: title })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("phone-guidance-" + locale + ".png"),
      animations: "disabled",
    });
  }
  await page.goto("/crm/deals?view=board&lang=en");
  await open.tap();
  await dialog.getByRole("button", { name: "Review draft task" }).tap();
  const review = page.getByRole("dialog", { name: "Review follow-up" });
  await expectUi(review.getByLabel("Task subject")).toHaveValue("Confirm the next step");
  const later = new Date(Date.now() + 2 * 86400000);
  later.setMinutes(later.getMinutes() - later.getTimezoneOffset());
  await review.locator("input[type=datetime-local]").fill(later.toISOString().slice(0, 16));
  await review.getByRole("button", { name: "Review follow-up" }).tap();
  const approve = review.getByRole("button", { name: "Confirm and create task" });
  await expectUi(approve).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("phone-reviewed-task.png"),
    animations: "disabled",
  });
  await approve.tap();
  await expectUi(review.getByRole("status")).toHaveText(/Follow-up created/);
  await page.keyboard.press("Escape");
  await expectUi(card.getByText("Confirm the next step", { exact: true })).toBeVisible();
  await selectCrmOption(page, grouping, "By stage");
  await expectUi(card.getByRole("button", { name: "Drag deal" })).toBeVisible();
  await expectUi(card.getByText("Confirm the next step", { exact: true })).toBeVisible();
});
