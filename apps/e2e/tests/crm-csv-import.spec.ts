import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";
async function select(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
async function runIsolatedJob(tenantId: string, workspaceId: string, jobId: string) {
  const container = process.env.CRM_IMPORT_TEST_CONTAINER;
  if (!container) {
    return;
  } // Otherwise use the configured API-hosted background runtime.
  if (container !== "corely-crm-617-api") {
    throw new Error("Unrecognized disposable import container");
  }
  await promisify(execFile)(
    "docker",
    [
      "exec",
      "-e",
      "CRM_IMPORT_TEST_DRIVER_ENABLED=1",
      container,
      "node",
      "/app/services/api/dist/crm-import-test-driver.js",
      tenantId,
      workspaceId,
      jobId,
    ],
    { timeout: 90000, maxBuffer: 1024 * 1024 }
  );
}
test("maps a private UTF-8 CSV, previews without writes, confirms once and downloads safe row errors", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(240000);
  const hostLogin = await request.post(apiUrl + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = await hostLogin.json();
  expect(
    (
      await request.patch(apiUrl + "/platform/tenants/" + testData.tenant.id + "/apps/crm", {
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
  expect(
    (
      await request.post(apiUrl + "/crm/identities", {
        headers,
        data: { displayName: "Existing buyer", email: "existing@example.test" },
      })
    ).ok()
  ).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/crm\/imports$/, async (route) => {
    if (route.request().method() === "GET") {
      await gate;
    }
    await route.continue();
  });
  await page.goto("/crm/imports");
  await expect(
    page.getByRole("status", { name: "", exact: true }).filter({ hasText: "Loading" })
  ).toBeVisible();
  const skeleton = page.locator("main .animate-pulse").first();
  await expect(skeleton).toBeVisible();
  await expect(page.locator("main tbody tr").nth(1).locator("td:visible")).toHaveCount(3);
  expect(await skeleton.evaluate((element) => getComputedStyle(element).animationName)).toBe(
    "none"
  );
  release();
  await expect(page.getByText("No imports yet", { exact: true })).toBeVisible();
  await page.unroute(/\/api\/crm\/imports$/);
  await page.getByRole("link", { name: "Import CSV", exact: true }).first().click();
  await page.getByLabel("CSV file", { exact: true }).setInputFiles({
    name: "broken.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Name,Name\nA,B"),
  });
  await page.getByRole("button", { name: "Upload and map columns", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  const csv =
    "Name;Email;Birthday\nExisting replacement;existing@example.test;10.12.1988\nJörg Buyer;joerg@example.test;31.12.1990\n=2+2;not-an-email;31.02.1991\nRepeated key;joerg@example.test;01.01.1990";
  await page
    .getByLabel("CSV file", { exact: true })
    .setInputFiles({ name: "buyers.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Upload and map columns", exact: true }).click();
  await page.waitForURL(/\/crm\/imports\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Map columns", exact: true })).toBeVisible();
  const jobId = page.url().split("/").at(-1)!;
  await expect(page.getByText(/Jörg Buyer/).first()).toBeVisible();
  const nameColumn = page.getByRole("combobox", { name: "Name", exact: true });
  await nameColumn.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "Name", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nameColumn).toBeFocused();
  await select(page, "Name", "Name");
  await select(page, "Email", "Email");
  await select(page, "Birthday", "Birthday");
  await select(page, "Match existing records by", "Email");
  await select(page, "When a match exists", "Skip matched rows");
  await select(page, "Date format", "DD.MM.YYYY");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: info.outputPath("import-mapping-dark-desktop.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Validate and preview", exact: true }).click();
  await runIsolatedJob(testData.tenant.id, headers["X-Workspace-Id"], jobId);
  await expect(page.getByText("Ready for review", { exact: true })).toBeVisible({ timeout: 90000 });
  const before = await request.get(apiUrl + "/crm/identities?kind=INDIVIDUAL&pageSize=30", {
    headers,
  });
  expect(before.ok()).toBe(true);
  expect((await before.json()).items).toHaveLength(1);
  await expect(page.getByText("Will create", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Needs correction", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Confirm import", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Confirm import", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("checkbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Confirm import", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => {
      const box = await dialog.boundingBox();
      return (
        !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844
      );
    })
    .toBe(true);
  await page.screenshot({ path: info.outputPath("import-confirm-dark-mobile.png") });
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Confirm import", exact: true }).click();
  await runIsolatedJob(testData.tenant.id, headers["X-Workspace-Id"], jobId);
  await expect(page.getByText("Completed with errors", { exact: true })).toBeVisible({
    timeout: 90000,
  });
  const after = await request.get(apiUrl + "/crm/identities?kind=INDIVIDUAL&pageSize=30", {
    headers,
  });
  const people = await after.json();
  expect(people.items).toHaveLength(2);
  expect(
    people.items.some((person: { displayName: string }) => person.displayName === "Jörg Buyer")
  ).toBe(true);
  expect(
    people.items.some((person: { displayName: string }) => person.displayName === "Existing buyer")
  ).toBe(true);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download errors", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("crm-import-errors.csv");
  const filePath = await download.path();
  expect(filePath).not.toBeNull();
  expect(await readFile(filePath!, "utf8")).toContain("'=2+2");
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
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.reload();
      await expect(page.getByText("Completed with errors", { exact: true })).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
        )
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath("import-partial-" + theme + "-" + viewport.width + ".png"),
        fullPage: true,
      });
    }
  }
  await page.goto("/crm/imports");
  await expect(page.getByRole("link", { name: "buyers.csv", exact: true })).toBeVisible();
  for (const [locale, title, newLabel, openLabel] of [
    ["de", "Importe", "CSV importieren", "Öffnen"],
    ["vi", "Nhập dữ liệu", "Nhập CSV", "Mở"],
  ]) {
    await page.goto("/crm/imports?lang=" + locale);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: newLabel, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: openLabel, exact: true })).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      )
    ).toBe(true);
    await page.screenshot({ path: info.outputPath("import-list-" + locale + "-mobile.png") });
  }
  await page.goto("/crm/imports?lang=en");
  await expect(page.getByRole("heading", { name: "Imports", exact: true })).toBeVisible();
  await page.route(/\/api\/crm\/imports$/, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/problem+json",
      body: JSON.stringify({
        title: "Temporarily unavailable",
        status: 503,
        detail: "Synthetic retry state",
      }),
    })
  );
  await page.reload();
  await expect(page.locator("main").getByRole("alert")).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await page.unroute(/\/api\/crm\/imports$/);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("link", { name: "buyers.csv", exact: true })).toBeVisible();
});
