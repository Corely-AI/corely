import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
const api = process.env.API_URL ?? "http://localhost:3000";
async function runJob(tenantId: string, workspaceId: string, jobId: string) {
  const container = process.env.CRM_EXPORT_TEST_CONTAINER;
  if (!container) return; // A configured background runtime may process the delivery instead.
  if (container !== "corely-crm-617-api")
    throw new Error("Unrecognized disposable export container");
  await promisify(execFile)(
    "docker",
    [
      "exec",
      "-e",
      "CRM_EXPORT_TEST_DRIVER_ENABLED=1",
      container,
      "node",
      "/app/services/api/dist/crm-export-test-driver.js",
      tenantId,
      workspaceId,
      jobId,
    ],
    { timeout: 90000, maxBuffer: 1024 * 1024 }
  );
}
test("exports filtered records, revalidates stale downloads and confirms removal using shared brand controls", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => console.log("Export browser error:", error.message));
  page.on("console", (message) => {
    if (message.type() === "error") console.log("Export console:", message.text().slice(0, 1000));
  });
  page.on("response", (response) => {
    if (response.status() >= 400)
      console.log("Export request:", new URL(response.url()).pathname, response.status());
  });
  const login = await request.post(api + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(login.ok()).toBe(true);
  const host = await login.json();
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
  const buyer = await request.post(api + "/crm/identities", {
    headers,
    data: { kind: "INDIVIDUAL", displayName: "Buyer =2+2", email: "private@example.test" },
  });
  expect(buyer.ok()).toBe(true);
  const person = await buyer.json();
  expect(
    (
      await request.post(api + "/crm/identities", {
        headers,
        data: { kind: "INDIVIDUAL", displayName: "Other" },
      })
    ).ok()
  ).toBe(true);
  await page.evaluate(() =>
    localStorage.setItem(
      "Corely One ERP-theme",
      JSON.stringify({ state: { theme: "light", resolvedTheme: "light" }, version: 0 })
    )
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  let releaseList = () => {};
  const listGate = new Promise<void>((resolve) => {
    releaseList = resolve;
  });
  await page.route(new RegExp("/api/crm/exports$"), async (route) => {
    if (route.request().method() === "GET") await listGate;
    await route.continue();
  });
  await page.goto("/crm/exports");
  await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("export-loading-light-phone.png"),
    animations: "disabled",
  });
  releaseList();
  await expect(page.getByText("No exports yet", { exact: true })).toBeVisible();
  await page.unroute(new RegExp("/api/crm/exports$"));
  await page.goto("/crm/contacts");
  await page.getByRole("textbox", { name: "Search by name", exact: true }).fill("Buyer");
  let releaseFields = () => {};
  const fieldsGate = new Promise<void>((resolve) => {
    releaseFields = resolve;
  });
  await page.route(new RegExp("/api/crm/exports/metadata/PEOPLE$"), async (route) => {
    await fieldsGate;
    await route.continue();
  });
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Export CSV", exact: true })).toBeVisible();
  await expect(dialog.getByRole("status")).toBeVisible();
  await expect(dialog.locator(".animate-pulse").first()).toHaveCSS("animation-name", "none");
  await page.screenshot({
    path: info.outputPath("export-field-loading-light-phone.png"),
    animations: "disabled",
  });
  releaseFields();
  await expect(dialog.getByRole("checkbox", { name: "Email", exact: true })).toBeChecked();
  await page.unroute(new RegExp("/api/crm/exports/metadata/PEOPLE$"));
  await dialog.getByRole("checkbox", { name: "Email", exact: true }).focus();
  await page.keyboard.press("Space");
  await expect(dialog.getByRole("checkbox", { name: "Email", exact: true })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Export CSV", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Email", exact: true }).uncheck();
  await page.screenshot({
    path: info.outputPath("export-fields-light-phone.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Create export", exact: true }).click();
  await page.waitForURL(/\/crm\/exports\/[^/]+$/);
  const id = page.url().split("/").at(-1)!;
  await runJob(testData.tenant.id, headers["X-Workspace-Id"], id);
  const downloadButton = page.getByRole("button", { name: "Download CSV", exact: true });
  await expect(downloadButton).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("export-ready-light-phone.png"),
    animations: "disabled",
  });
  const downloaded = page.waitForEvent("download");
  await downloadButton.click();
  const download = await downloaded;
  const path = await download.path();
  expect(path).not.toBeNull();
  const csv = await readFile(path!, "utf8");
  expect(csv).toContain("Buyer =2+2");
  expect(csv).not.toContain("Other");
  expect(csv).not.toContain("private@example.test");
  expect(download.suggestedFilename()).toBe("crm-people-export.csv");
  expect(
    (
      await request.patch(api + "/crm/identities/" + person.id, {
        headers,
        data: { displayName: "Buyer changed" },
      })
    ).ok()
  ).toBe(true);
  await downloadButton.click();
  await expect(
    page.getByText(
      "Records changed since this file was created. Retry to generate a current file.",
      { exact: true }
    )
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("export-stale-light-phone.png"),
    animations: "disabled",
  });
  const retryResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/crm/exports/" + id + "/resume") &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  expect((await retryResponse).status()).toBe(201);
  await runJob(testData.tenant.id, headers["X-Workspace-Id"], id);
  await expect(downloadButton).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Remove export", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove export", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Remove export", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove export", exact: true })
    .click();
  await expect(page.getByText("Removed", { exact: true })).toBeVisible();
  await expect(downloadButton).toHaveCount(0);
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
        const copy = {
          en: {
            title: "Exports",
            removed: "Removed",
            detail: "People export",
            create: "Create export",
            close: "Close",
          },
          de: {
            title: "Exporte",
            removed: "Entfernt",
            detail: "Export: Personen",
            create: "Export erstellen",
            close: "Schließen",
          },
          vi: {
            title: "Xuất dữ liệu",
            removed: "Đã xóa",
            detail: "Bản xuất Người",
            create: "Tạo bản xuất",
            close: "Đóng",
          },
        }[lang as "en" | "de" | "vi"];
        await page.goto("/crm/exports?lang=" + lang);
        await expect(page.getByRole("heading", { name: copy.title, exact: true })).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.getByText(copy.removed, { exact: true })).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true);
        await expect(page.locator("main")).toHaveCSS("font-family", /Inter/);
        await page.screenshot({
          path: info.outputPath(
            "export-list-" + theme + "-" + lang + "-" + viewport.width + ".png"
          ),
          animations: "disabled",
        });
        const labels = { en: "Export CSV", de: "CSV exportieren", vi: "Xuất CSV" };
        await page
          .getByRole("button", { name: labels[lang as keyof typeof labels], exact: true })
          .click();
        await expect(
          page.getByRole("dialog").getByRole("button", { name: copy.create, exact: true })
        ).toBeEnabled();
        await expect(
          page.getByRole("dialog").getByRole("button", { name: copy.close, exact: true })
        ).toBeVisible();
        expect(
          await page
            .getByRole("dialog")
            .evaluate((element) => element.scrollWidth <= element.clientWidth)
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath(
            "export-dialog-" + theme + "-" + lang + "-" + viewport.width + ".png"
          ),
          animations: "disabled",
        });
        const submit = page
          .getByRole("dialog")
          .getByRole("button", { name: copy.create, exact: true });
        await submit.scrollIntoViewIfNeeded();
        await expect(submit).toBeInViewport({ ratio: 1 });
        if (viewport.width === 390)
          await page.screenshot({
            path: info.outputPath("export-dialog-bottom-" + theme + "-" + lang + ".png"),
            animations: "disabled",
          });
        await page.keyboard.press("Escape");
        await page.goto("/crm/exports/" + id + "?lang=" + lang);
        await expect(page.getByRole("heading", { name: copy.detail, exact: true })).toBeVisible();
        await expect(page.getByText(copy.removed, { exact: true })).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath(
            "export-detail-" + theme + "-" + lang + "-" + viewport.width + ".png"
          ),
          animations: "disabled",
        });
      }
    }
  }
  await page.route(new RegExp("/api/crm/exports$"), (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/problem+json",
      body: JSON.stringify({ title: "Synthetic export list outage", detail: "Try again shortly." }),
    })
  );
  await page.goto("/crm/exports?lang=en");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("export-error-dark-desktop.png"),
    animations: "disabled",
  });
  await page.unroute(new RegExp("/api/crm/exports$"));
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("link", { name: "People", exact: true }).last()).toBeVisible();
});
