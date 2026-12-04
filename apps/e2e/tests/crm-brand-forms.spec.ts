import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";

const api = process.env.API_URL ?? "http://localhost:3000";

test("keeps CRM create-page headings and actions readable across themes, phone sizes and locales", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(240_000);
  const login = await request.post(api + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(login.ok()).toBe(true);
  const host = (await login.json()) as { accessToken: string };
  expect(
    (
      await request.patch(api + "/platform/tenants/" + testData.tenant.id + "/apps/crm", {
        headers: { Authorization: "Bearer " + host.accessToken },
        data: { enabled: true },
      })
    ).ok()
  ).toBe(true);
  await page.goto("/auth/login?tenant=" + testData.tenant.id);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (theme) =>
        localStorage.setItem(
          "Corely One ERP-theme",
          JSON.stringify({ state: { theme, resolvedTheme: theme }, version: 0 })
        ),
      theme
    );
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      for (const lang of ["en", "de", "vi"]) {
        for (const kind of ["deal", "activity"]) {
          await page.goto(
            "/crm/" + (kind === "deal" ? "deals" : "activities") + "/new?lang=" + lang
          );
          const title = page.locator("main h1").first();
          const submit = page.getByTestId("submit-" + kind + "-button");
          await expect(title).toBeVisible({ timeout: 20_000 });
          await expect(submit).toBeEnabled();
          if (kind === "activity") {
            await expect(page.getByTestId("crm-new-activity-time")).toHaveCSS(
              "color-scheme",
              theme
            );
          }
          await expect(title).toBeInViewport({ ratio: 1 });
          for (const action of await submit.locator("..").getByRole("button").all()) {
            await expect(action).toBeInViewport({ ratio: 1 });
          }
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
            )
          ).toBe(true);
          if (viewport.width === 390) {
            const path = info.outputPath(kind + "-" + theme + "-" + lang + "-390.png");
            await page.screenshot({ path, animations: "disabled" });
            await info.attach(kind + "-" + theme + "-" + lang, { path, contentType: "image/png" });
          }
        }
      }
    }
  }
});
