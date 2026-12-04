import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const api = process.env.API_URL ?? "http://localhost:3000";
test("reviews branded operational reports, explicit follow-ups and opt-in rules without AI", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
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
  const headers = await page.evaluate(() => ({
    Authorization: "Bearer " + localStorage.getItem("accessToken"),
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  await page.evaluate(() =>
    localStorage.setItem(
      "Corely One ERP-theme",
      JSON.stringify({ state: { theme: "light", resolvedTheme: "light" }, version: 0 })
    )
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reportRoute = /\/crm\/reports\/operational\?/;
  await page.route(
    reportRoute,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 }
  );
  await page.goto("/crm/reports?lang=en");
  try {
    await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeVisible();
    const skeleton = page
      .locator("main [aria-hidden=true]")
      .filter({ has: page.locator(".animate-pulse") });
    if (await skeleton.count())
      expect(
        await skeleton
          .first()
          .locator(".animate-pulse")
          .first()
          .evaluate((element) => getComputedStyle(element).animationName)
      ).toBe("none");
    await page.screenshot({
      path: info.outputPath("report-loading-light-phone.png"),
      animations: "disabled",
    });
  } finally {
    release();
  }
  await expect(page.getByText("No follow-ups to review", { exact: true })).toBeVisible();
  await page.unroute(reportRoute);
  await page.screenshot({
    path: info.outputPath("report-empty-light-phone.png"),
    animations: "disabled",
    fullPage: true,
  });
  const identity = await request.post(api + "/crm/identities", {
    headers,
    data: { displayName: "Harbor Report Buyer", email: "report@example.test" },
  });
  expect(identity.ok()).toBe(true);
  const partyId = ((await identity.json()) as { id: string }).id;
  const create = await request.post(api + "/crm/deals", {
    headers,
    data: { title: "Harbor renewal", partyId, amountCents: 125000, currency: "EUR" },
  });
  expect(create.ok()).toBe(true);
  const deal = (await create.json()) as { id: string; version: number };
  await page.getByRole("button", { name: "Refresh report", exact: true }).click();
  const openCard = page
    .locator("main")
    .getByRole("heading", { name: "Currently open", exact: true })
    .locator("..");
  await expect(openCard.getByText("1", { exact: true })).toBeVisible();
  await expect(page.getByRole("table").getByText("EUR", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("report-populated-light-phone.png"),
    animations: "disabled",
    fullPage: true,
  });
  // Only the old-activity queue is projected here; review/apply/rules and report totals use the local API.
  let showQueue = true;
  await page.route(reportRoute, async (route) => {
    const response = await route.fetch();
    const report = (await response.json()) as Record<string, unknown>;
    if (showQueue)
      report.inactiveDeals = [
        {
          dealId: deal.id,
          title: "Harbor renewal",
          version: deal.version ?? 0,
          currency: "EUR",
          amountCents: 125000,
          sourceVersion: "a".repeat(64),
          lastRecordedAt: "2026-01-01T00:00:00.000Z",
          retrievedAt: new Date().toISOString(),
          path: "/crm/deals/" + deal.id,
        },
      ];
    await route.fulfill({ response, json: report });
  });
  await page.getByRole("button", { name: "Refresh report", exact: true }).click();
  await page.getByRole("button", { name: "Review follow-up", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Task subject", { exact: true }).fill("Review Harbor renewal");
  const due = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16);
  await dialog.getByLabel("Due date", { exact: true }).fill(due);
  await dialog.getByRole("button", { name: "Review follow-up", exact: true }).click();
  await expect(dialog.getByText("Review expires", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Review Harbor renewal", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("follow-up-review-light-phone.png"),
    animations: "disabled",
  });
  expect(
    (
      await request.patch(api + "/crm/deals/" + deal.id, {
        headers,
        data: { title: "Harbor renewal updated" },
      })
    ).ok()
  ).toBe(true);
  await dialog.getByRole("button", { name: "Confirm and create task", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Review the current deal again");
  await page.screenshot({
    path: info.outputPath("follow-up-stale-light-phone.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Review current source again", exact: true }).click();
  await dialog.getByRole("button", { name: "Review follow-up", exact: true }).click();
  await expect(dialog.getByText("Harbor renewal updated", { exact: true })).toBeVisible();
  showQueue = false;
  await dialog.getByRole("button", { name: "Confirm and create task", exact: true }).click();
  await expect(dialog.getByText("Follow-up created.", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("follow-up-success-light-phone.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByLabel("Task subject", { exact: true }).fill("Customer handoff");
  await page.getByLabel("Days after the outcome (1–30)", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Review and enable rule", exact: true }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("future won-deal events");
  await page.keyboard.press("Tab");
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.screenshot({
    path: info.outputPath("rule-confirm-light-phone.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Rule enabled", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause rule", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Rule paused", { exact: true })).toBeVisible();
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
      { width: 1440, height: 1000 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      for (const [locale, title] of [
        ["en", "Operational report"],
        ["de", "Operativer Bericht"],
        ["vi", "Báo cáo vận hành"],
      ]) {
        await page.goto("/crm/reports?lang=" + locale);
        await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        await expect(page.getByRole("table")).toBeVisible();
        expect(
          await page.locator("body").evaluate((element) => getComputedStyle(element).fontFamily)
        ).toContain("Inter");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true
        );
        expect(
          await page.locator("html").evaluate((element) => element.classList.contains("dark"))
        ).toBe(theme === "dark");
        await page.screenshot({
          path: info.outputPath("report-" + locale + "-" + theme + "-" + viewport.width + ".png"),
          animations: "disabled",
          fullPage: true,
        });
        await page.locator("#report-currencies").scrollIntoViewIfNeeded();
        await page.screenshot({
          path: info.outputPath(
            "report-values-" + locale + "-" + theme + "-" + viewport.width + ".png"
          ),
          animations: "disabled",
        });
        if (viewport.width === 390) {
          const currencyScroll = page.getByTestId("report-currency-scroll");
          await currencyScroll.focus();
          await page.keyboard.press("ArrowRight");
          await expect
            .poll(() => currencyScroll.evaluate((element) => element.scrollLeft))
            .toBeGreaterThan(0);
        }
        await page
          .getByRole("heading", {
            name:
              locale === "de"
                ? "Wiedervorlage nach Abschluss"
                : locale === "vi"
                  ? "Chăm sóc sau khi thắng"
                  : "Won-deal follow-up",
            exact: true,
          })
          .scrollIntoViewIfNeeded();
        await page.screenshot({
          path: info.outputPath(
            "report-rule-" + locale + "-" + theme + "-" + viewport.width + ".png"
          ),
          animations: "disabled",
        });
      }
    }
  }
  await page.goto("/crm/reports?lang=en");
  await page.unroute(reportRoute);
  let failReport = true;
  await page.route(reportRoute, (route) =>
    failReport
      ? route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            type: "about:blank",
            code: "Common:Unavailable",
            traceId: "synthetic",
            title: "Report unavailable",
            detail: "Synthetic report unavailable",
            status: 503,
          }),
        })
      : route.continue()
  );
  await page.getByRole("button", { name: "Refresh report", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Synthetic report unavailable", {
    timeout: 15000,
  });
  await page.screenshot({
    path: info.outputPath("report-error-dark-phone.png"),
    animations: "disabled",
  });
  const retryButton = page.getByRole("alert").getByRole("button");
  await expect(retryButton).toBeVisible();
  await retryButton.scrollIntoViewIfNeeded();
  await retryButton.focus();
  failReport = false;
  await page.keyboard.press("Enter");
  await expect(page.getByRole("table")).toBeVisible();
  await page.unroute(reportRoute);
  await page.locator("#report-from").fill("2030-01-02");
  await page.locator("#report-to").fill("2030-01-01");
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Choose valid dates");
  await page.locator("#report-from").fill("2030-01-01");
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await expect(
    page
      .getByRole("heading", { name: "Created in period", exact: true })
      .locator("..")
      .getByText("0", { exact: true })
  ).toBeVisible();
  await expect(openCard.getByText("1", { exact: true })).toBeVisible();
  const grants = await request.get(api + "/identity/permissions/effective", { headers });
  expect(grants.ok()).toBe(true);
  const currentGrants = (await grants.json()) as Record<string, unknown>;
  await page.route(/\/identity\/permissions\/effective$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...currentGrants,
        permissions: {
          allowAll: false,
          allowed: ["crm.deals.read", "crm.reports.read"],
          denied: [],
        },
      }),
    })
  );
  await page.goto("/crm/reports?lang=en");
  await expect(
    page.getByRole("alert").filter({ hasText: "You do not have access to CRM reports." })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("report-denied-dark-phone.png"),
    animations: "disabled",
  });
});
