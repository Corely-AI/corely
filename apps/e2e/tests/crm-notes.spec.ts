import { readFile } from "node:fs/promises";
import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test("pins a company note, downloads its private file and pages a deal timeline", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  test.setTimeout(180_000);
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
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const buyerResponse = await request.post(`${apiUrl}/crm/identities`, {
    headers,
    data: { displayName: "Canal Books", kind: "ORGANIZATION" },
  });
  expect(buyerResponse.ok()).toBe(true);
  const buyer = (await buyerResponse.json()) as { id: string };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/crm/companies/${buyer.id}`);
  await page.getByLabel("Note subject", { exact: true }).fill("Project context");
  await page
    .getByLabel("Note text", { exact: true })
    .fill("**Review** the delivery plan before our next call.");
  const creation = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith("/crm/activities") &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  const created = await creation;
  expect(created.ok()).toBe(true);
  const note = (await created.json()) as { id: string };
  const entry = page.getByTestId(`crm-timeline-item-${note.id}`);
  await expect(entry).toBeVisible();
  await entry.getByRole("button", { name: "Pin note", exact: true }).click();
  const pinned = page.getByRole("region", { name: "Pinned notes", exact: true });
  await expect(pinned.getByRole("heading", { name: "Project context", exact: true })).toBeVisible();
  await pinned.locator("summary").filter({ hasText: "Upload file" }).click();
  await pinned.getByLabel("Attachment for Project context", { exact: true }).setInputFiles({
    name: "context.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Synthetic project context"),
  });
  const uploadResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith(`/crm/notes/${note.id}/attachments`) &&
      response.request().method() === "POST"
  );
  await pinned.getByRole("button", { name: "Upload file", exact: true }).click();
  expect((await uploadResponse).ok()).toBe(true);
  const file = pinned.getByRole("button", { name: "context.txt", exact: true });
  await expect(file).toBeVisible();
  const downloadPromise = page.waitForEvent("download", { timeout: 15_000 });
  await file.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("context.txt");
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  expect(await readFile(downloadPath!, "utf8")).toBe("Synthetic project context");
  await page.reload();
  await expect(pinned.getByRole("button", { name: "context.txt", exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await pinned.scrollIntoViewIfNeeded();
  const desktop = testInfo.outputPath("notes-desktop.png");
  await page.screenshot({ path: desktop });
  await testInfo.attach("notes-desktop", { path: desktop, contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await pinned.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    )
  ).toBe(true);
  const mobile = testInfo.outputPath("notes-mobile.png");
  await page.screenshot({ path: mobile });
  await testInfo.attach("notes-mobile", { path: mobile, contentType: "image/png" });
  await page.goto(`/crm/notes/${note.id}`);
  const noteFile = page.getByRole("button", { name: "context.txt", exact: true });
  const removeFile = page.getByRole("button", { name: "Remove context.txt", exact: true });
  await expect(noteFile).toBeVisible();
  await expect(removeFile).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("standalone-note-phone.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(noteFile).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("standalone-note-desktop.png") });
  await removeFile.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(removeFile).toBeFocused();
  await expect(noteFile).toBeVisible();
  await removeFile.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(noteFile).toHaveCount(0);
  await page.goto(`/crm/companies/${buyer.id}`);
  await expect(pinned.getByRole("heading", { name: "Project context", exact: true })).toBeVisible();
  await expect(pinned.getByRole("button", { name: "context.txt", exact: true })).toHaveCount(0);
  await pinned.getByRole("button", { name: "Unpin note", exact: true }).click();
  await expect(pinned).toHaveCount(0);
  await expect(entry.getByRole("button", { name: "Pin note", exact: true })).toBeVisible();

  const dealResponse = await request.post(`${apiUrl}/crm/deals`, {
    headers,
    data: { title: "Canal delivery", partyId: buyer.id },
  });
  expect(dealResponse.ok()).toBe(true);
  const deal = (await dealResponse.json()) as { id: string };
  await Promise.all(
    Array.from({ length: 52 }, async (_, index) => {
      const response = await request.post(`${apiUrl}/crm/activities`, {
        headers,
        data: {
          type: "NOTE",
          subject: `Review ${String(index).padStart(2, "0")}`,
          dealId: deal.id,
          idempotencyKey: `review-${index}`,
        },
      });
      expect(response.ok()).toBe(true);
    })
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/crm/deals/${deal.id}`);
  await expect(page.getByRole("heading", { name: "Canal delivery", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("crm-timeline")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId(/^crm-timeline-item-/)).toHaveCount(50);
  await page.getByRole("button", { name: "Load more", exact: true }).click();
  await expect
    .poll(() => page.getByTestId(/^crm-timeline-item-/).count())
    .toBeGreaterThanOrEqual(52);
  await expect(page.getByRole("button", { name: "Load more", exact: true })).toHaveCount(0);
});
