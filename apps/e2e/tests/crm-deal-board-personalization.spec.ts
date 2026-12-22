import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const expectUi = expect.configure({ timeout: 60_000 });
test.use({ hasTouch: true });
test.describe.configure({ timeout: 300_000 });

test("personalizes cards and groups existing deals without changing them", async ({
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

  const create = async (data: {
    title: string;
    currency: string;
    amountCents: number;
    ownerUserId?: string;
  }) => {
    const response = await request.post(apiUrl + "/crm/deals", {
      headers,
      data: { ...data, partyId, probability: 50 },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()) as { id: string; version: number };
  };
  const deal = await create({
    title: "Canal Books renewal",
    amountCents: 85000,
    currency: "EUR",
    ownerUserId: testData.user.id,
  });
  await create({
    title: "Canal Books expansion",
    amountCents: 45000,
    currency: "USD",
    ownerUserId: testData.user.id,
  });
  await create({
    title: "Horizon trial",
    amountCents: 20000,
    currency: "EUR",
    ownerUserId: "former-rep",
  });
  const pipeline = await request.post(apiUrl + "/crm/pipelines", {
    headers,
    data: {
      name: "Retail partnerships",
      stages: [{ id: "review", name: "Review" }],
      idempotencyKey: "personalize-" + testData.tenant.id,
    },
  });
  expect(pipeline.ok()).toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/auth/login?tenant=" + encodeURIComponent(testData.tenant.id));
  await page.locator(selectors.auth.loginEmailInput).fill(credentials.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(credentials.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  await page.goto("/crm/deals?view=board&lang=en");
  const board = page.getByTestId("crm-deals-board");

  const card = page.getByTestId("crm-deal-kanban-card-" + deal.id);
  const group = page.getByRole("combobox", { name: "Group deals by" });
  const customize = page.getByRole("button", { name: "Customize cards" });
  await expectUi(card).toBeVisible();
  await expectUi(group).toHaveText("By stage");
  await customize.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Customize cards" });
  await dialog.getByRole("checkbox", { name: "Deal value" }).click();
  await dialog.getByRole("button", { name: "Move Owner up" }).click();
  const preview = dialog.getByRole("region", { name: "Card preview" });
  await expectUi(preview.getByText(/Canal Books (renewal|expansion)|Horizon trial/)).toBeVisible();
  await expectUi(preview.getByText(/[\u20ac$][0-9]/)).toHaveCount(0);
  await capture("desktop-card-settings.png");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expectUi(customize).toBeFocused();
  await expectUi(card.locator("dt").first()).toHaveText(/Owner/);
  await expectUi(card.getByText(/850/)).toHaveCount(0);
  await selectCrmOption(page, group, "By owner");
  const owners = board.getByTestId("crm-board-owner-column");
  await expectUi(owners).toHaveCount(2);
  const owned = owners.filter({ has: card });
  await expectUi(owned.getByText(/^\u20ac850/)).toBeVisible();
  await expectUi(owned.getByText(/^\$450/)).toBeVisible();
  await expectUi(card.getByText("Stage: Discovery")).toBeVisible();
  await expectUi(card.getByRole("button", { name: "Drag deal" })).toHaveCount(0);
  await expectUi(
    owners.filter({ has: page.getByRole("heading", { name: "Unavailable" }) })
  ).toContainText("Horizon trial");
  await capture("desktop-owner-groups.png");
  const ownerTotals = (url: URL) =>
    url.pathname.endsWith("/crm/deals/board-totals") && url.searchParams.get("groupBy") === "owner";
  await page.route(ownerTotals, (route) =>
    route.fulfill({ status: 503, json: { title: "Synthetic owner totals outage" } })
  );
  await selectCrmOption(page, group, "By stage");
  await selectCrmOption(page, group, "By owner");
  const totalsError = page.getByRole("alert").filter({ hasText: "Board totals are unavailable." });
  await expectUi(totalsError).toBeVisible();
  await expectUi(owned.getByText(/^€850/)).toHaveCount(0);
  await expectUi(owned.getByText(/^\$450/)).toHaveCount(0);
  await expectUi(card).toBeVisible();
  await page.unroute(ownerTotals);
  await totalsError
    .getByRole("button", { name: "Try again", exact: true })
    .click({ timeout: 10_000 });
  await expectUi(owned.getByText(/^€850/)).toBeVisible();
  await expectUi(totalsError).toHaveCount(0);
  await page.reload();
  await expectUi(group).toHaveText("By owner");
  await expectUi(card.getByText(/850/)).toHaveCount(0);
  await selectCrmOption(page, page.getByLabel("Pipeline", { exact: true }), "Retail partnerships");
  await expectUi(group).toHaveText("By stage");
  await selectCrmOption(page, page.getByLabel("Pipeline", { exact: true }), "Default pipeline");
  await expectUi(group).toHaveText("By owner");
  await selectCrmOption(page, group, "By stage");
  await expectUi(card.getByRole("button", { name: "Drag deal" })).toBeVisible();
  await customize.click();
  await dialog.getByRole("button", { name: "Reset to defaults" }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expectUi(card.getByText(/\u20ac850/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [locale, label] of [
    ["de", "Karten anpassen"],
    ["vi", "T\u00f9y ch\u1ec9nh th\u1ebb"],
  ]) {
    await page.goto("/crm/deals?view=board&lang=" + locale);
    await page.getByRole("button", { name: label }).tap();
    await expectUi(page.getByRole("dialog", { name: label })).toBeVisible();
    await capture("phone-card-settings-" + locale + ".png");
  }
  async function capture(name: string) {
    const path = testInfo.outputPath(name);
    await page.screenshot({ path, animations: "disabled" });
    return path;
  }
});
