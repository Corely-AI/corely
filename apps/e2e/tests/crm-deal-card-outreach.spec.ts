import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const expectUi = expect.configure({ timeout: 25_000 });
test.use({ actionTimeout: 25000, locale: "en-US" });

test("keeps Deal board outreach on the selected opportunity", async ({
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
  const contact = await request.post(`${apiUrl}/customers`, {
    headers,
    data: { displayName: "Canal Books", email: "buyer@example.test" },
  });
  expect(contact.ok()).toBe(true);
  const { id: partyId } = (await contact.json()) as { id: string };
  const company = await request.post(`${apiUrl}/customers`, {
    headers,
    data: { displayName: "Bookshop Group", kind: "ORGANIZATION" },
  });
  expect(company.ok()).toBe(true);
  const { id: companyId } = (await company.json()) as { id: string };
  const companyDeal = await request.post(`${apiUrl}/crm/deals`, {
    headers,
    data: { title: "New company partnership", partyId: companyId },
  });
  expect(companyDeal.ok()).toBe(true);
  const { id: companyDealId } = (await companyDeal.json()) as { id: string };

  const [renewalId, expansionId] = await Promise.all(
    ["Bookshop renewal", "Bookshop expansion"].map(async (title) => {
      const deal = await request.post(`${apiUrl}/crm/deals`, { headers, data: { title, partyId } });
      expect(deal.ok()).toBe(true);
      return ((await deal.json()) as { id: string }).id;
    })
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(credentials.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(credentials.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  await page.goto("/crm/deals?view=board");
  await expectUi(page.getByRole("region", { name: "Board view", exact: true })).toBeVisible();

  const card = page.getByTestId(`crm-deal-kanban-card-${renewalId}`);
  const call = card.getByRole("button", { name: "Log call", exact: true });
  await call.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Discussed this renewal");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const callRequest = page.waitForRequest(
    (pending) => pending.method() === "POST" && pending.url().endsWith("/crm/activities")
  );
  await save.click();
  await expectUi(dialog).toContainText("Activity created");
  expect(
    (
      await request.post(`${apiUrl}/crm/activities`, {
        headers,
        data: (await callRequest).postDataJSON(),
      })
    ).ok()
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("deal-card-call-desktop.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expectUi(call).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  const schedule = card.getByRole("button", { name: "Schedule activity", exact: true });
  await schedule.click();
  await dialog.locator('input[type="datetime-local"]').fill("2030-01-03T10:00");
  await save.click();
  await expectUi(dialog).toContainText("Activity created");
  await page.screenshot({
    path: testInfo.outputPath("deal-card-schedule-phone.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expectUi(schedule).toBeFocused();
  async function activityItems(dealId: string) {
    const response = await request.get(
      `${apiUrl}/crm/activities?dealId=${encodeURIComponent(dealId)}`,
      { headers }
    );
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { items: { type: string; dealId: string }[] }).items;
  }
  const items = await activityItems(renewalId);
  expect(items.map(({ type }) => type).sort()).toEqual(["CALL", "TASK"]);
  expect(await activityItems(expansionId)).toHaveLength(0);

  const existing = new Date().toISOString();
  await page.route("**/crm/mailboxes/accessible", (route) =>
    route.fulfill({
      json: {
        hasMore: false,
        items: [
          {
            id: "board-mailbox",
            tenantId: testData.tenant.id,
            workspaceId: testData.workspace.id,
            integrationConnectionId: "board-connection",
            providerKind: "resend",
            address: "desk@example.test",
            createdAt: existing,
            updatedAt: existing,
            canRead: false,
            canSend: true,
          },
        ],
      },
    })
  );
  let sendAttempts = 0;
  await page.route("**/crm/mailboxes/board-mailbox/send", (route) => {
    sendAttempts++;
    return route.fulfill({ status: 501, json: { title: "Test provider cannot send" } });
  });
  await page.route("**/crm/mailboxes/board-mailbox/review", (route) =>
    route.fulfill({
      json: {
        id: "1".repeat(64),
        state: "PREPARED",
        version: 1,
        providerKind: "resend",
        createdAt: existing,
        expiresAt: existing,
        firstAttemptAt: null,
        acceptedAt: null,
        attempts: 0,
        messageId: null,
        canRetry: true,
      },
    })
  );
  const email = card.getByRole("button", { name: "Email", exact: true });
  await email.click();
  await expectUi(page.locator("#mail-to")).toHaveValue("buyer@example.test");
  await page.locator("#mail-subject").fill("Renewal follow-up");
  await page.locator("#mail-body").fill("Thanks for discussing this renewal.");
  const review = page.waitForRequest((pending) => pending.url().endsWith("/board-mailbox/review"));
  await page.getByRole("button", { name: "Review email", exact: true }).click();
  expect((await review).postDataJSON()).toMatchObject({
    target: { type: "deal", id: renewalId },
    recipientPartyId: partyId,
    to: ["buyer@example.test"],
  });
  await expectUi(page.getByRole("dialog", { name: "Review email", exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("deal-card-email-review-phone.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expectUi(page.getByRole("dialog", { name: "Review email", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expectUi(dialog).toHaveCount(0);
  await expectUi(email).toBeFocused();
  await page
    .getByTestId(`crm-deal-kanban-card-${companyDealId}`)
    .getByRole("button", { name: "Email", exact: true })
    .click();
  await expectUi(dialog).toContainText("Choose the contact who should receive this email.");
  await expectUi(dialog.getByRole("button", { name: "Review email", exact: true })).toBeDisabled();
  await dialog.getByRole("searchbox").fill("Canal Books");
  await selectCrmOption(
    page,
    dialog.getByLabel("Linked CRM record", { exact: true }),
    "Canal Books"
  );
  await expectUi(page.locator("#mail-to")).toHaveValue("buyer@example.test");
  await page.locator("#mail-subject").fill("Partnership follow-up");
  await page.locator("#mail-body").fill("Thanks for considering the partnership.");
  const companyReview = page.waitForRequest((pending) =>
    pending.url().endsWith("/board-mailbox/review")
  );
  await dialog.getByRole("button", { name: "Review email", exact: true }).click();
  expect((await companyReview).postDataJSON()).toMatchObject({
    target: { type: "deal", id: companyDealId },
    recipientPartyId: partyId,
    to: ["buyer@example.test"],
  });
  await expectUi(
    page
      .getByRole("dialog", { name: "Review email", exact: true })
      .getByText("buyer@example.test", { exact: true })
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("deal-card-company-review-phone.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expectUi(page.getByRole("dialog", { name: "Review email", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(sendAttempts).toBe(0);
  await expectUi(page).toHaveURL(/\/crm\/deals\?view=board$/);
  for (const [locale, label] of [
    ["de", "Aktivität planen"],
    ["vi", "Lên lịch hoạt động"],
  ]) {
    await page.goto(`/crm/deals?view=board&lang=${locale}`);
    await expectUi(card.getByRole("button", { name: label, exact: true })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`deal-card-outreach-phone-${locale}.png`),
      animations: "disabled",
    });
  }
});
