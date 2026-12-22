import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test.use({ hasTouch: true });
test.describe.configure({ timeout: 180_000 });
const expectUi = expect.configure({ timeout: 25_000 });

test("opens the Deals board by default and restores an explicit List workflow", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  const hostLogin = await request.post(`${apiUrl}/auth/login`, {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
  const enabled = await request.patch(`${apiUrl}/platform/tenants/${testData.tenant.id}/apps/crm`, {
    headers: { Authorization: `Bearer ${host.accessToken}` },
    data: { enabled: true },
  });
  expect(enabled.ok()).toBe(true);
  const credentials = { email: testData.user.email, password: testData.user.password };
  const login = await request.post(`${apiUrl}/auth/login`, {
    data: { ...credentials, tenantId: testData.tenant.id },
  });
  expect(login.ok()).toBe(true);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "X-Workspace-Id": testData.workspace.id,
  };
  const customer = await request.post(`${apiUrl}/customers`, {
    headers,
    data: { displayName: "Canal Books" },
  });
  expect(customer.ok()).toBe(true);
  const { id: partyId } = (await customer.json()) as { id: string };
  const deal = await request.post(`${apiUrl}/crm/deals`, {
    headers,
    data: { title: "Canal Books renewal", partyId, amountCents: 85000, currency: "EUR" },
  });
  expect(deal.ok(), `Deal fixture returned HTTP ${deal.status()}`).toBe(true);
  const pipeline = await request.post(`${apiUrl}/crm/pipelines`, {
    headers,
    data: {
      name: "Retail partnerships",
      stages: [{ id: "review", name: "Review" }],
      idempotencyKey: `review-pipeline-${testData.tenant.id}`,
    },
  });
  expect(pipeline.ok()).toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(credentials.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(credentials.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  await page.goto("/crm/deals");
  const board = page.getByTestId("crm-deals-board");
  const listToggle = page.getByTestId("crm-deals-view-list");
  await expectUi(board.getByText("Discovery", { exact: true })).toBeVisible();
  await expectUi(board.getByText("Canal Books renewal", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("deals-board-desktop.png") });

  await listToggle.focus();
  await page.keyboard.press("Enter");
  await expectUi(listToggle).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expectUi(board).toBeVisible();
  await page.goForward();
  await expectUi(listToggle).toHaveAttribute("aria-pressed", "true");
  await page.goto("/crm/deals");
  await expectUi(listToggle).toHaveAttribute("aria-pressed", "true");
  await page.goto("/crm/deals?view=board");
  await expectUi(board).toBeVisible();
  await page.goto("/crm");
  await page.getByRole("link", { name: "Open pipeline", exact: true }).click();
  await expectUi(page).toHaveURL(/\/crm\/deals\?view=board&pipeline=default$/);
  await expectUi(board).toBeVisible();

  await page.goto("/crm/deals?sort=title&direction=asc");
  await expectUi(listToggle).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Canal Books renewal", exact: true }).click();
  await page.getByRole("link", { name: "Back to Deals", exact: true }).click();
  await expectUi(page).toHaveURL(/\/crm\/deals\?sort=title&direction=asc&view=list$/);
  await page.getByTestId("crm-deals-create").click();
  await expectUi(page).toHaveURL(/\/crm\/deals\/new\?sort=title&direction=asc&view=list$/);
  await page.goBack();
  await expectUi(listToggle).toHaveAttribute("aria-pressed", "true");

  await page.getByTestId("crm-deals-view-board").click();
  await expectUi(board).toBeVisible();
  await page.goto("/crm/deals?stage=lead");
  await expectUi(listToggle).toHaveAttribute("aria-pressed", "true");
  await selectCrmOption(page, page.getByLabel("Pipeline", { exact: true }), "Retail partnerships");
  await expectUi(listToggle).toHaveAttribute("aria-pressed", "true");
  expect(new URL(page.url()).searchParams.has("stage")).toBe(false);
  await selectCrmOption(page, page.getByLabel("Pipeline", { exact: true }), "Default pipeline");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("crm-deals-view-board").tap();
  await expectUi(board).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("deals-board-phone.png") });
  for (const [locale, stage] of [
    ["de", "Bedarfsanalyse"],
    ["es", "Análisis de necesidades"],
    ["vi", "Tìm hiểu nhu cầu"],
  ]) {
    await page.goto(`/crm/deals?view=board&lang=${locale}`);
    await expectUi(board.getByText(stage, { exact: true })).toBeVisible();
    if (locale === "de") {
      await expectUi(page.getByTestId("crm-deals-view-board")).toHaveText("Board");
    }
    await page.screenshot({ path: testInfo.outputPath(`deals-board-phone-${locale}.png`) });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crm?lang=de");
  const stageFilter = page.getByRole("combobox").filter({ hasText: "Bühne: Alle" });
  await selectCrmOption(page, stageFilter, "Bedarfsanalyse");
  await expectUi(page.getByRole("combobox").filter({ hasText: "Bedarfsanalyse" })).toBeVisible();
  const stageSummary = page
    .locator("p")
    .filter({ hasText: /^Bedarfsanalyse$/ })
    .first();
  await expectUi(stageSummary).toBeVisible();
  await stageSummary.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("deals-dashboard-discovery-de.png") });
});
