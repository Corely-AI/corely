import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test("converts a matching contact and selected company without creating a deal", async ({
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
    data: { displayName: "Mira Chen", kind: "INDIVIDUAL", email: "mira@example.test" },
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
});
