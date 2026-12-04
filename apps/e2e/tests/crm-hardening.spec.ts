import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const api = process.env.API_URL ?? "http://localhost:3000";
test("keeps cold CRM links, Account recovery and linked Activity validation within brand standards", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  const hostLogin = await request.post(api + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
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
  const headers = await page.evaluate(() => ({
    Authorization: "Bearer " + localStorage.getItem("accessToken"),
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const accountResponse = await request.post(api + "/crm/accounts", {
    headers,
    data: {
      name: "Harbor Operations Account",
      email: "operations@example.test",
      accountType: "CUSTOMER",
    },
  });
  expect(accountResponse.ok()).toBe(true);
  const { account } = (await accountResponse.json()) as {
    account: { id: string; partyId: string };
  };
  const path = "/crm/accounts/" + account.id;
  const noOverflow = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      )
    ).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const accountRoute = new RegExp("/crm/accounts/" + account.id + "$");
  await page.route(
    accountRoute,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 }
  );
  await page.goto(path + "?lang=en");
  try {
    await expect(page.getByTestId("crm-account-detail-loading")).toBeVisible();
    await expect(page.getByRole("heading", { name: "404", exact: true })).toHaveCount(0);
    const pulse = page.getByTestId("crm-account-detail-loading").locator(".animate-pulse").first();
    await expect(pulse).toHaveCSS("animation-name", "none");
    await page.screenshot({
      path: info.outputPath("account-loading-phone.png"),
      animations: "disabled",
    });
  } finally {
    release();
  }
  await expect(page.getByTestId("crm-account-detail-name")).toHaveText("Harbor Operations Account");
  await page.unroute(accountRoute);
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
        await page.goto(path + "?lang=" + lang);
        await expect(page.getByTestId("crm-account-detail-name")).toHaveText(
          "Harbor Operations Account"
        );
        await expect(page.getByTestId("crm-account-edit")).toBeVisible();
        const crmMenuLinks = page.locator("aside nav a[data-testid^='nav-']");
        expect(await crmMenuLinks.count()).toBeGreaterThan(0);
        const crmMenuRoutes = await crmMenuLinks.evaluateAll((links) =>
          links.map((link) => link.getAttribute("href"))
        );
        expect(
          crmMenuRoutes.every(
            (route) =>
              route === "/crm" ||
              route?.startsWith("/crm/") ||
              route === "/settings/engagement/templates"
          )
        ).toBe(true);
        await expect(page.getByTestId("nav-clients")).toHaveCount(0);
        if (lang === "en") {
          await expect(page.getByRole("button", { name: "Time", exact: true })).toHaveCount(0);
          if (viewport.width === 390) {
            await page.getByRole("button", { name: "Open navigation", exact: true }).click();
            const menu = page.locator("aside:visible nav");
            await expect(menu.getByRole("link", { name: "Deals", exact: true })).toBeVisible();
            await expect(menu.getByRole("link", { name: "All apps", exact: true })).toBeVisible();
            await expect(menu.getByRole("link", { name: "Customers", exact: true })).toHaveCount(0);
            await page.screenshot({
              path: info.outputPath("crm-navigation-" + theme + "-390.png"),
              animations: "disabled",
            });
            await page.keyboard.press("Escape");
          } else {
            await page.screenshot({
              path: info.outputPath("crm-navigation-" + theme + "-1440.png"),
              animations: "disabled",
            });
          }
        }
        expect(
          await page.locator("main h1").evaluate((element) => getComputedStyle(element).fontFamily)
        ).toContain("Inter");
        await noOverflow();
        await page.screenshot({
          path: info.outputPath("account-" + theme + "-" + lang + "-" + viewport.width + ".png"),
          animations: "disabled",
          fullPage: true,
        });
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/apps?lang=en");
  await page.getByRole("button", { name: "Open: Customers", exact: true }).click();
  await expect(page.getByTestId("nav-clients").first()).toBeVisible();
  await expect(page.getByTestId("nav-crm-deals")).toHaveCount(0);
  await page
    .locator("aside:visible nav")
    .getByRole("link", { name: "All apps", exact: true })
    .click();
  await page.getByRole("button", { name: "Open: CRM", exact: true }).click();
  await expect(page.getByTestId("nav-crm-deals").first()).toBeVisible();
  await expect(page.getByTestId("nav-clients")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  let failed = true;
  await page.route(accountRoute, async (route) => {
    if (failed)
      await route.fulfill({
        status: 503,
        contentType: "application/problem+json",
        body: JSON.stringify({ status: 503, title: "Synthetic account outage" }),
      });
    else await route.continue();
  });
  await page.goto(path + "?lang=en");
  const retry = page.getByRole("alert").getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible({ timeout: 20_000 });
  await retry.focus();
  await expect(retry).toBeFocused();
  await page.screenshot({
    path: info.outputPath("account-error-retry-dark-phone.png"),
    animations: "disabled",
  });
  failed = false;
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("crm-account-detail-name")).toBeVisible();
  await page.unroute(accountRoute);
  // Client projection only: actual server permission denial is covered by CRM access integration tests.
  const permissionsRoute = /\/identity\/permissions\/effective(?:\?|$)/;
  let mode: "read" | "denied" = "read";
  await page.route(permissionsRoute, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      permissions: { allowAll: boolean; allowed: string[]; denied: string[] };
    };
    body.permissions = {
      allowAll: false,
      allowed: ["crm.deals.read", ...(mode === "read" ? ["party.customers.read"] : [])],
      denied: [],
    };
    await route.fulfill({ response, json: body });
  });
  await page.goto(path + "?lang=en");
  await expect(page.getByTestId("crm-account-detail-name")).toBeVisible();
  await expect(page.getByTestId("crm-account-edit")).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("account-read-only-dark-phone.png"),
    animations: "disabled",
  });
  mode = "denied";
  await page.reload();
  await expect(page.getByRole("heading", { name: "404", exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("account-denied-dark-phone.png"),
    animations: "disabled",
  });
  await page.unroute(permissionsRoute);
  const configRoute = /\/workspaces\/[^/]+\/config(?:\?|$)/;
  let releaseConfig!: () => void;
  const configGate = new Promise<void>((resolve) => {
    releaseConfig = resolve;
  });
  await page.route(
    configRoute,
    async (route) => {
      await configGate;
      await route.continue();
    },
    { times: 1 }
  );
  await page.goto(path + "?lang=en");
  try {
    await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "404", exact: true })).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("workspace-config-loading-dark-phone.png"),
      animations: "disabled",
    });
  } finally {
    releaseConfig();
  }
  await expect(page.getByTestId("crm-account-detail-name")).toBeVisible();
  await page.unroute(configRoute);
  let configFailed = true;
  await page.route(configRoute, async (route) => {
    if (configFailed)
      await route.fulfill({
        status: 503,
        contentType: "application/problem+json",
        body: JSON.stringify({ status: 503, title: "Synthetic workspace outage" }),
      });
    else await route.continue();
  });
  await page.reload();
  const configRetry = page
    .getByRole("alert")
    .getByRole("button", { name: "Try again", exact: true });
  await expect(configRetry).toBeVisible({ timeout: 20_000 });
  await configRetry.focus();
  await page.screenshot({
    path: info.outputPath("workspace-config-error-dark-phone.png"),
    animations: "disabled",
  });
  configFailed = false;
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("crm-account-detail-name")).toBeVisible();
  await page.unroute(configRoute);
  await page.goto("/crm/activities/new?lang=en");
  await page.getByTestId("crm-new-activity-subject").fill("Harbor follow-up");
  await page.getByTestId("submit-activity-button").click();
  await expect(page.getByTestId("crm-activity-link-error")).toBeVisible();
  await page.getByTestId("crm-activity-link-error").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("activity-link-validation-dark-phone.png"),
    animations: "disabled",
  });
  const picker = page.getByTestId("crm-new-activity-party-picker");
  await picker.click();
  await page.getByTestId("crm-new-activity-party-option-" + account.partyId).click();
  await expect(page.getByTestId("crm-activity-link-error")).toHaveCount(0);
  await page.getByTestId("submit-activity-button").click();
  await page.waitForURL("**/crm/activities");
  await expect(page.getByText("Harbor follow-up", { exact: true }).first()).toBeVisible();
  await noOverflow();
  await page.screenshot({
    path: info.outputPath("activity-created-dark-phone.png"),
    animations: "disabled",
  });
});
