import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";
test("reviews duplicate evidence, rejects a stale preview and merges while keeping source history readable", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  test.setTimeout(180_000);
  const hostLogin = await request.post(apiUrl + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
  expect(
    (
      await request.patch(`${apiUrl}/platform/tenants/${testData.tenant.id}/apps/crm`, {
        headers: { Authorization: "Bearer " + host.accessToken },
        data: { enabled: true },
      })
    ).ok()
  ).toBe(true);
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: "Bearer " + localStorage.getItem("accessToken"),
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const create = async (displayName: string, jobTitle: string) => {
    const response = await request.post(apiUrl + "/crm/identities", {
      headers,
      data: { displayName, jobTitle, email: "merge@example.test" },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()) as { id: string };
  };
  const source = await create("Harbor Buyer", "Purchasing");
  const target = await create("Harbor Current", "Manager");
  expect(
    (
      await request.post(apiUrl + "/crm/activities", {
        headers,
        data: { type: "NOTE", subject: "Historical requirements", partyId: source.id },
      })
    ).ok()
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crm/contacts/" + source.id);
  await page.getByRole("button", { name: "Review duplicates", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Matching email", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Harbor Current", exact: true }).click();
  await expect(dialog.getByLabel("Name", { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Merge identities", exact: true })
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect((await request.get(apiUrl + "/crm/identities/" + source.id, { headers })).ok()).toBe(true);
  await page.getByRole("button", { name: "Review duplicates", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Harbor Current", exact: true }).click();
  await expect(dialog.getByLabel("Job title", { exact: true })).toBeVisible();
  await selectCrmOption(
    page,
    dialog.getByLabel("Job title", { exact: true }),
    "Source: Purchasing"
  );
  await dialog.getByRole("checkbox").check();
  expect(
    (
      await request.patch(apiUrl + "/crm/identities/" + target.id, {
        headers,
        data: { phone: "+49 170 1234567" },
      })
    ).ok()
  ).toBe(true);
  await dialog.getByRole("button", { name: "Merge identities", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Refresh preview", exact: true }).click();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await selectCrmOption(
    page,
    dialog.getByLabel("Job title", { exact: true }),
    "Source: Purchasing"
  );
  const desktop = testInfo.outputPath("merge-desktop.png");
  await page.screenshot({ path: desktop });
  await testInfo.attach("merge-desktop", { path: desktop, contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    )
  ).toBe(true);
  await expect
    .poll(async () => {
      const box = await dialog.boundingBox();
      return !!box && box.y >= 0 && box.y + box.height <= 844;
    })
    .toBe(true);
  await dialog.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(
    dialog.getByRole("heading", { name: "Review duplicates", exact: true })
  ).toBeInViewport();
  const mobile = testInfo.outputPath("merge-mobile.png");
  await page.screenshot({ path: mobile });
  await testInfo.attach("merge-mobile", { path: mobile, contentType: "image/png" });
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Merge identities", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/crm/contacts/" + target.id + "$"));
  await expect(page.getByRole("heading", { name: "Harbor Current", exact: true })).toBeVisible();
  await expect(page.getByText("Purchasing", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Historical requirements", exact: true })
  ).toBeVisible();
  await page.goto("/crm/contacts/" + source.id);
  await expect(
    page.getByRole("status").filter({ hasText: "This identity was merged" })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Open current identity", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/crm/contacts/" + target.id + "$"));
});
