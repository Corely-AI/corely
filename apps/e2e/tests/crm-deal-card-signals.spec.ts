import { expect, test } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const expectUi = expect.configure({ timeout: 25_000 });

test("shows scoped follow-up and close-date signals and keeps cards usable during an outage", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  test.setTimeout(180_000);
  const credentials = { email: testData.user.email, password: testData.user.password };
  const hostLogin = await request.post(`${apiUrl}/auth/login`, {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
  expect(
    (
      await request.patch(`${apiUrl}/platform/tenants/${testData.tenant.id}/apps/crm`, {
        headers: { Authorization: `Bearer ${host.accessToken}` },
        data: { enabled: true },
      })
    ).ok()
  ).toBe(true);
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
  async function createDeal(title: string, currency: string) {
    const response = await request.post(`${apiUrl}/crm/deals`, {
      headers,
      data: {
        title,
        currency,
        partyId,
        amountCents: 87524,
        probability: 0,
        expectedCloseDate: "2020-01-02",
        ownerUserId: testData.user.id,
      },
    });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { id: string }).id;
  }
  const renewal = await createDeal("Bookshop renewal", "EUR");
  const expansion = await createDeal("Bookshop expansion", "USD");
  const activity = await request.post(`${apiUrl}/crm/activities`, {
    headers,
    data: {
      type: "TASK",
      dealId: renewal,
      subject: "Call about renewal",
      dueAt: "2020-01-03T10:00:00Z",
    },
  });
  expect(activity.ok()).toBe(true);
  const { id: activityId } = (await activity.json()) as { id: string };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(credentials.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(credentials.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  await page.goto("/crm/deals?view=board");

  const renewalCard = page.getByTestId(`crm-deal-kanban-card-${renewal}`);
  const expansionCard = page.getByTestId(`crm-deal-kanban-card-${expansion}`);
  await expectUi(renewalCard).toContainText("Canal Books");
  await expectUi(renewalCard).toContainText(testData.user.name);
  await expectUi(renewalCard).toContainText("€875.24");
  await expectUi(renewalCard).toContainText("0%");
  await expectUi(renewalCard).toContainText("Expected close date passed");
  await expectUi(renewalCard).toContainText("Call about renewal");
  await expectUi(renewalCard).toContainText("Overdue");
  await expectUi(expansionCard).toContainText("$875.24");
  await expectUi(expansionCard).toContainText("No scheduled activity");
  await expectUi(expansionCard).not.toContainText("Call about renewal");
  await page.screenshot({ path: testInfo.outputPath("deal-card-signals-desktop.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  const link = renewalCard.getByRole("link", { name: "Bookshop renewal" });
  await link.focus();
  await expectUi(link).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("deal-card-signals-phone.png") });
  await page.keyboard.press("Enter");
  await expectUi(page).toHaveURL((url) => url.pathname === `/crm/deals/${renewal}`);
  await page.goBack();

  expect(
    (
      await request.post(`${apiUrl}/crm/activities/${activityId}/complete`, { headers, data: {} })
    ).ok()
  ).toBe(true);
  await page.reload();
  await expectUi(renewalCard).toContainText("No scheduled activity");

  await page.route("**/crm/deals/board-signals", (route) =>
    route.fulfill({ status: 503, json: { title: "Synthetic board signals outage" } })
  );
  await page.reload();
  await expectUi(renewalCard).toContainText("Activity unavailable");
  await expectUi(renewalCard).toContainText("€875.24");
  await page.screenshot({ path: testInfo.outputPath("deal-card-signals-outage-phone.png") });
  await page.unroute("**/crm/deals/board-signals");
  for (const [locale, label] of [
    ["de", "Keine geplante Aktivität"],
    ["vi", "Chưa lên lịch hoạt động"],
  ]) {
    await page.goto(`/crm/deals?view=board&lang=${locale}`);
    await expectUi(renewalCard).toContainText(label);
    await page.screenshot({ path: testInfo.outputPath(`deal-card-signals-phone-${locale}.png`) });
  }
});
