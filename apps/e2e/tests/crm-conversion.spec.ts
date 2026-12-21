import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test("converts without a deal and links a repeat inquiry without converting it", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  test.setTimeout(120_000);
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
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const contactResponse = await request.post(`${apiUrl}/crm/identities`, {
    headers,
    data: {
      displayName: "Mira Chen",
      firstName: "Mira",
      lastName: "Chen",
      kind: "INDIVIDUAL",
      email: "mira@example.test",
      phone: "+49305550142",
    },
  });
  expect(contactResponse.ok()).toBe(true);
  const contact = (await contactResponse.json()) as { id: string };
  const companyResponse = await request.post(`${apiUrl}/crm/identities`, {
    headers,
    data: { displayName: "Canal Books", kind: "ORGANIZATION" },
  });
  expect(companyResponse.ok()).toBe(true);
  const company = (await companyResponse.json()) as { id: string };
  const leadResponse = await request.post(`${apiUrl}/crm/leads`, {
    headers,
    data: {
      firstName: "Mira",
      lastName: "Chen",
      email: "mira@example.test",
      companyName: "Canal Books",
    },
  });
  expect(leadResponse.ok()).toBe(true);
  const { lead } = (await leadResponse.json()) as { lead: { id: string } };
  await page.goto(`/crm/leads/${lead.id}`);
  await page.getByTestId("crm-lead-convert").click();
  const dialog = page.getByRole("dialog", { name: "Convert lead", exact: true });
  await dialog.getByRole("button", { name: "Mira Chen", exact: true }).click();
  await selectCrmOption(
    page,
    dialog.getByLabel("Company (optional)", { exact: true }),
    "Canal Books"
  );
  await dialog.getByLabel("Create a deal", { exact: true }).uncheck();
  await page.setViewportSize({ width: 1440, height: 900 });
  const desktop = testInfo.outputPath("conversion-desktop.png");
  await page.screenshot({ path: desktop });
  await testInfo.attach("conversion-desktop", { path: desktop, contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog
    .getByRole("button", { name: "Use selected record", exact: true })
    .scrollIntoViewIfNeeded();
  const mobile = testInfo.outputPath("conversion-mobile.png");
  await page.screenshot({ path: mobile });
  await testInfo.attach("conversion-mobile", { path: mobile, contentType: "image/png" });
  const converted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith(`/crm/leads/${lead.id}/convert-without-deal`) &&
      response.request().method() === "POST"
  );
  await dialog.getByRole("button", { name: "Use selected record", exact: true }).click();
  const result = await converted;
  expect(result.ok()).toBe(true);
  expect(await result.json()).toMatchObject({
    deal: null,
    contact: { id: contact.id },
    company: { id: company.id },
  });
  await expect(page.getByRole("heading", { name: "Mira Chen", exact: true })).toBeVisible();
  await expect(page.locator(`a[href="/crm/leads/${lead.id}"]`)).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 850 });
  await expect(page.getByText("Lead converted", { exact: true })).toBeHidden({ timeout: 15000 });
  const sales = page.getByRole("heading", { name: "Sales history" }).locator("..").locator("..");
  await testInfo.attach("sales-history", {
    body: await sales.screenshot({ path: testInfo.outputPath("history.png") }),
    contentType: "image/png",
  });
  await page.getByRole("link", { name: "New lead", exact: true }).click();
  await expect(page.getByTestId("crm-lead-email")).toHaveValue("mira@example.test");
  await page.getByLabel("Lead title", { exact: true }).fill("Repeat inquiry");
  await page.locator("#find-ORGANIZATION").fill("Canal");
  await page.getByRole("button", { name: "Canal Books", exact: true }).click();
  await expect(page.getByRole("link", { name: "Canal Books", exact: true })).toBeVisible();
  await testInfo.attach("new-linked-lead", {
    body: await page
      .getByTestId("crm-lead-form")
      .screenshot({ path: testInfo.outputPath("new.png") }),
    contentType: "image/png",
  });
  const saved = page.waitForResponse(
    (r) => new URL(r.url()).pathname.endsWith("/crm/leads") && r.request().method() === "POST"
  );
  await page.getByTestId("crm-lead-save").click();
  const next = await saved;
  expect(next.ok()).toBeTruthy();
  const repeat = (await next.json()).lead;
  expect(repeat).toMatchObject({
    companyId: company.id,
    title: "Repeat inquiry",
    personId: contact.id,
    status: "NEW",
    convertedPartyId: null,
  });
  await page.getByTestId(`crm-leads-row-${repeat.id}`).click();
  await expect(page.getByRole("link", { name: "Canal Books", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Unlink", exact: true }).last().click();
  await expect(page.getByTestId("crm-lead-convert")).toBeDisabled();
  const savedLinks = page.waitForResponse(
    (r) => r.url().endsWith("/" + repeat.id + "/links") && r.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await savedLinks).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator("#find-ORGANIZATION")).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("crm-lead-status")).toHaveText("NEW");
  await expect(page.getByRole("link", { name: "Mira Chen", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await testInfo.attach("lead-mobile", {
    body: await page.screenshot({ path: testInfo.outputPath("mobile.png") }),
    contentType: "image/png",
  });

  await page.goto(`/crm/leads/${lead.id}`);
  await expect(page.getByRole("link", { name: "Mira Chen", exact: true })).toHaveAttribute(
    "href",
    `/crm/contacts/${contact.id}`,
    { timeout: 20_000 }
  );
  await expect(page.getByRole("link", { name: "Open company", exact: true })).toHaveAttribute(
    "href",
    `/crm/companies/${company.id}`
  );
  await expect(page.getByRole("link", { name: "Open deal", exact: true })).toHaveCount(0);
  await page.goto("/crm/leads/new");
  await page.getByTestId("crm-lead-email").fill("mira@example.test");
  await page.getByRole("button", { name: /Mira Chen.*mira@example.test/ }).click();
  await expect(page.getByRole("link", { name: "Mira Chen", exact: true })).toHaveAttribute(
    "href",
    `/crm/contacts/${contact.id}`
  );
  await page.goto("/crm/leads/new");
  await page.getByTestId("crm-lead-phone").fill("+49305550142");
  await expect(page.getByRole("button", { name: /Mira Chen.*mira@example.test/ })).toBeVisible({
    timeout: 10000,
  });
  await page.getByTestId("crm-lead-email").fill("intake@example.test");
  await page.getByRole("button", { name: /Mira Chen.*mira@example.test/ }).click();
  await expect(page.getByTestId("crm-lead-first-name")).toHaveValue("Mira");
  await expect(page.getByTestId("crm-lead-email")).toHaveValue("intake@example.test");
  await page.goto("/crm/leads/new");
  await page.getByTestId("crm-lead-first-name").fill("Ari");
  await page.getByTestId("crm-lead-last-name").fill("Chen");
  await page.getByRole("button", { name: /Create person.*Ari Chen/ }).click();
  await expect(page.getByRole("link", { name: "Ari Chen", exact: true })).toBeVisible();
  const companyLead = await request.post(apiUrl + "/crm/leads", {
    headers,
    data: { companyId: company.id, companyName: "Canal Books" },
  });
  expect(companyLead.ok()).toBeTruthy();
  const companyLeadId = (await companyLead.json()).lead.id;
  await page.goto("/crm/leads/" + companyLeadId);
  await page.getByTestId("crm-lead-convert").click();
  await expect(dialog.getByRole("button", { name: "Create person and convert" })).toHaveCount(0);
  const conversion = page.waitForResponse(
    (r) =>
      r.url().endsWith("/" + companyLeadId + "/convert-with-deal") &&
      r.request().method() === "POST"
  );
  await dialog.getByRole("button", { name: "Use company" }).click();
  expect(await (await conversion).json()).toMatchObject({
    contact: { id: company.id },
    deal: { partyId: company.id },
  });
});
