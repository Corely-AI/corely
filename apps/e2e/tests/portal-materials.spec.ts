import { test, expect } from "@playwright/test";
import { apiClient } from "../utils/api.ts";

interface SeedPortalResult {
  tenantId: string;
  workspaceId: string;
  workspaceSlug: string;
  studentUserId: string;
  studentEmail: string;
  documentTitle: string;
  documentId: string;
  invoiceId: string;
  invoiceNumber: string;
}

/**
 * Helper: seed portal data, get tokens, set auth state on the browser context.
 * Returns the seed result so tests can assert against it.
 */
async function setupPortalSession(
  page: import("@playwright/test").Page,
  context: import("@playwright/test").BrowserContext
) {
  // Seed data
  const seedResult = await apiClient.post<SeedPortalResult>("/test/portal/seed");

  // Get tokens
  const tokens = await apiClient.post<{ refreshToken: string; sessionId: string }>(
    "/test/portal/login",
    {
      email: seedResult.studentEmail,
      tenantId: seedResult.tenantId,
      workspaceId: seedResult.workspaceId,
    }
  );

  const portalPath = `/w/${seedResult.workspaceSlug}/portal`;

  // Set refresh token cookie
  await context.addCookies([
    {
      name: `portal_refresh_token_${tokens.sessionId}`,
      value: tokens.refreshToken,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
    },
  ]);

  // Navigate to portal to establish origin for localStorage
  await page.goto(`${portalPath}/login`);

  // Store the login binding so boot refreshes its matching cookie.
  await page.evaluate((session) => localStorage.setItem("portal-auth", JSON.stringify(session)), {
    workspaceSlug: seedResult.workspaceSlug,
    sessionId: tokens.sessionId,
    user: {
      userId: seedResult.studentUserId,
      email: seedResult.studentEmail,
      displayName: "E2E Test Student",
      role: "STUDENT",
    },
  });

  // Navigate to dashboard (triggers boot → refresh → data fetch)
  await page.goto(portalPath);

  return { ...seedResult, sessionId: tokens.sessionId };
}

test.describe("Portal Materials", () => {
  test("Student can view class materials", async ({ page, context }) => {
    const seedResult = await setupPortalSession(page, context);

    await expect(page.getByText(seedResult.documentTitle)).toBeVisible({ timeout: 15000 });
  });

  test("Student can download a material", async ({ page, context }) => {
    const seedResult = await setupPortalSession(page, context);

    // Wait for materials to render
    await expect(page.getByText(seedResult.documentTitle)).toBeVisible({ timeout: 15000 });

    // Intercept the download-url API call to verify it has the correct document ID
    const downloadRequest = page.waitForRequest(
      (req) => req.url().includes("/portal/materials/") && req.url().includes("/download-url")
    );

    // Click the "Get File" button (only one material card in this test)
    await page.getByRole("button", { name: /get file/i }).click();

    // Verify the API request uses the correct document ID (not "undefined")
    const req = await downloadRequest;
    expect(req.url()).toContain(`/portal/materials/${seedResult.documentId}/download-url`);
    expect(req.url()).not.toContain("/undefined/");
  });

  test("Student can request an invoice download link", async ({ page, context }) => {
    const seedResult = await setupPortalSession(page, context);

    await expect(page.getByText(seedResult.invoiceNumber)).toBeVisible({ timeout: 15000 });

    const downloadRequest = page.waitForRequest(
      (req) => req.url().includes("/portal/invoices/") && req.url().includes("/download-url")
    );

    const invoiceCard = page.locator('[class*="rounded-[2rem]"]').filter({
      hasText: seedResult.invoiceNumber,
    });
    await invoiceCard.getByRole("button", { name: /download invoice/i }).click();

    const req = await downloadRequest;
    expect(req.url()).toContain(`/portal/invoices/${seedResult.invoiceId}/download-url`);
    expect(req.url()).not.toContain("/undefined/");
  });

  test("a stale portal cannot refresh or sign out a different workspace's login", async ({
    page,
    context,
  }) => {
    const older = await setupPortalSession(page, context);
    const olderPortal = `/w/${older.workspaceSlug}/portal`;
    await expect(page.getByText(older.documentTitle)).toBeVisible();
    const olderState = await page.evaluate(() => localStorage.getItem("portal-auth")!);

    const newerTab = await context.newPage();
    const newer = await setupPortalSession(newerTab, context);
    await expect(newerTab.getByText(newer.documentTitle)).toBeVisible();
    await expect(page).toHaveURL(`${olderPortal}/login`);

    const apiUrl = process.env.API_URL || "http://localhost:3000";
    const newerBinding = { sessionId: newer.sessionId, userId: newer.studentUserId };
    const wrongWorkspaceRefresh = await context.request.post(
      `${apiUrl}${olderPortal}/auth/refresh`,
      { data: newerBinding }
    );
    expect(wrongWorkspaceRefresh.status()).toBe(400);

    const wrongWorkspaceLogout = await context.request.post(`${apiUrl}${olderPortal}/auth/logout`, {
      data: newerBinding,
    });
    expect(wrongWorkspaceLogout.ok()).toBeTruthy();
    expect(wrongWorkspaceLogout.headers()["set-cookie"]).toBeUndefined();
    await newerTab.reload();
    await expect(newerTab.getByText(newer.documentTitle)).toBeVisible();

    // Simulate an older tab restoring from its own persisted state with only the newer cookie.
    await context.clearCookies({ name: `portal_refresh_token_${older.sessionId}` });
    await page.evaluate((state) => localStorage.setItem("portal-auth", state), olderState);
    const refresh = page.waitForResponse((response) =>
      response.url().endsWith(`${olderPortal}/auth/refresh`)
    );
    await page.goto(olderPortal);
    expect((await refresh).status()).toBe(400);
    await expect(page).toHaveURL(`${olderPortal}/login`);
  });
});
