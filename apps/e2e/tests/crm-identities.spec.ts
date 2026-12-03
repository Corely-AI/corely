import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test("edits and restores a person with a linked company", async ({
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
  await page.goto("/crm/companies");
  await page.getByRole("link", { name: "New company", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Canal Books");
  await page.getByLabel("Email", { exact: true }).fill("company@example.test");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Canal Books", exact: true })).toBeVisible();
  const companyId = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.goto("/crm/contacts");
  await page.getByRole("link", { name: "New person", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Mira Chen");
  await page.getByLabel("Email", { exact: true }).fill("mira@example.test");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mira Chen", exact: true })).toBeVisible();
  await page.getByLabel("Company", { exact: true }).selectOption(companyId);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "Canal Books", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.getByLabel("Phone", { exact: true }).fill("+49 123 456");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("+49 123 456", { exact: true })).toBeVisible();
  page.once("dialog", async (dialog) => {
    await dialog.accept();
  });
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "Saving a company selection replaces all existing company links for this person. Choose No company to remove them.",
      { exact: true }
    )
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const desktop = testInfo.outputPath("person-company-desktop.png");
  await page.screenshot({ path: desktop });
  await testInfo.attach("person-company-desktop", { path: desktop, contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = testInfo.outputPath("person-company-mobile.png");
  await page.screenshot({ path: mobile });
  await testInfo.attach("person-company-mobile", { path: mobile, contentType: "image/png" });
  await page.getByLabel("Company", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "Canal Books", exact: true })).toHaveCount(0);
  await page.getByLabel("Company", { exact: true }).selectOption(companyId);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "Canal Books", exact: true })).toBeVisible();
});
