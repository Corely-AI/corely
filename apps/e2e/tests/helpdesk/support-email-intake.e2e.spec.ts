import { createHmac, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CustomerSupportPermissions, SupportEmailIntakeRequestedEvent } from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db";
import { buildAuthHeaders } from "../helpers/auth";
import { helpdeskFixture, openAs } from "./helpdesk-fixture";

const api = process.env.API_URL;
const database = process.env.DATABASE_URL;
const signingKey = process.env.SUPPORT_EMAIL_E2E_SECRET_BASE64;
const providerDirectory = process.env.SUPPORT_EMAIL_E2E_PROVIDER_DIR;
const workerToken = process.env.SUPPORT_EMAIL_E2E_WORKER_TOKEN;
const intake = "/support/customers/email-intake";
const queue = "/support/customers";
const local = new Set(["127.0.0.1", "localhost"]);

test.skip(!providerDirectory, "Requires the isolated local support email provider fixture");
test("reviewers can retry delayed retrieval, inspect quarantine, and release a separate conversation", async ({
  browser,
  request,
  baseURL,
}, testInfo) => {
  if (
    !api ||
    !database ||
    !baseURL ||
    !signingKey ||
    !workerToken ||
    !providerDirectory ||
    ![api, database, baseURL].every((target) => local.has(new URL(target).hostname)) ||
    new URL(database).pathname !== "/helpdesk_test_989_e2e"
  ) {
    throw new Error("The inbox Playwright suite requires an explicit disposable 989 stack");
  }
  const h = await helpdeskFixture(request);
  const reviewer = await h.addEmployee("Synthetic Mail Reviewer");
  const membership = await getPrisma().membership.findFirstOrThrow({
    where: { userId: reviewer.userId, tenantId: h.agent.auth.tenantId },
  });
  await getPrisma().rolePermissionGrant.createMany({
    data: Object.values(CustomerSupportPermissions).map((permissionKey) => ({
      tenantId: h.agent.auth.tenantId,
      roleId: membership.roleId,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  expect(
    (
      await h.call(h.agent.auth, "PUT", `${queue}/settings`, {
        enabled: true,
        reviewerUserIds: [reviewer.userId],
        responseTargetHours: 8,
      })
    ).status
  ).toBe(200);
  const setup = await request.patch(`${api}/support-email/settings`, {
    headers: buildAuthHeaders(h.agent.auth),
    data: { action: "enable", expectedRevision: 0 },
  });
  expect(setup.status()).toBe(200);
  const { address } = (await setup.json()) as { address: string };
  expect((await h.call(h.agent.auth, "GET", intake)).status).toBe(403);

  async function deliver(id: string, expectedStatus = 204) {
    const eventId = randomUUID();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const data = JSON.stringify({
      type: "email.received",
      data: { email_id: id, to: [address], subject: "", attachments: [] },
    });
    const signature = createHmac("sha256", Buffer.from(signingKey!, "base64"))
      .update(`${eventId}.${timestamp}.${data}`)
      .digest("base64");
    const response = await request.post(`${api}/support-email/resend`, {
      headers: {
        "content-type": "application/json",
        "svix-id": eventId,
        "svix-timestamp": timestamp,
        "svix-signature": `v1,${signature}`,
      },
      data,
    });
    expect(response.status()).toBe(expectedStatus);
  }
  async function fixture(
    id: string,
    subject: string,
    verified: boolean,
    missingScreenshot = false
  ) {
    await writeFile(
      join(providerDirectory!, `${id}.json`),
      JSON.stringify({
        object: "email",
        id,
        from: "Synthetic Customer <customer@example.invalid>",
        subject,
        created_at: new Date().toISOString(),
        text: "Xin chào, tôi cần trợ giúp.",
        html: null,
        message_id: `<${id}@example.invalid>`,
        attachments: missingScreenshot
          ? [{ id: randomUUID(), filename: "screen.png", size: 12, content_type: "image/png" }]
          : [],
        authentication: { dmarc: verified ? "pass" : "fail" },
        headers: {},
      }),
      { flag: "wx" }
    );
  }
  async function pollOutbox() {
    const response = await request.post(`${api}/internal/background/outbox/run`, {
      headers: { "x-service-token": workerToken! },
      data: { limit: 30 },
    });
    expect(response.ok()).toBe(true);
    expect(
      await getPrisma().outboxEvent.count({
        where: {
          tenantId: h.agent.auth.tenantId,
          eventType: SupportEmailIntakeRequestedEvent,
          status: { not: "SENT" },
        },
      })
    ).toBe(0);
  }

  const slow = randomUUID();
  const suspicious = randomUUID();
  const stalled = randomUUID();
  const missingImage = randomUUID();
  await fixture(suspicious, "Synthetic sender needs review", false);
  await fixture(missingImage, "Synthetic email with unavailable screenshot", true, true);
  const paused = await request.patch(`${api}/support-email/settings`, {
    headers: buildAuthHeaders(h.agent.auth),
    data: { action: "pause", expectedRevision: 1 },
  });
  expect(paused.status()).toBe(200);
  await deliver(slow, 503);
  const resumed = await request.patch(`${api}/support-email/settings`, {
    headers: buildAuthHeaders(h.agent.auth),
    data: { action: "enable", expectedRevision: 2 },
  });
  expect(resumed.status()).toBe(200);
  await deliver(slow);
  await deliver(suspicious);
  await deliver(missingImage);
  await pollOutbox();
  await fixture(stalled, "Synthetic stalled delivery", true);
  await deliver(stalled);
  await getPrisma().supportEmailReceipt.update({
    where: { providerEmailId: stalled },
    data: { updatedAt: new Date(Date.now() - 16 * 60_000) },
  });

  const page = await openAs(browser, reviewer, { width: 1440, height: 900 });
  await page.goto(queue);
  await page.getByRole("link", { name: "Email intake review" }).click();
  await expect(page.getByText("Email retrieval failed.")).toBeVisible();
  await expect(page.getByText("The original sender could not be verified.")).toBeVisible();
  await expect(
    page.getByText("Processing has not finished. You can retry this email.")
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("desktop-email-review.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await fixture(slow, "", true);
  const failedCard = page.getByRole("listitem").filter({ hasText: "Email retrieval failed." });
  const stalledCard = page
    .getByRole("listitem")
    .filter({ hasText: "Processing has not finished." });
  await page.setViewportSize({ width: 390, height: 844 });
  await stalledCard.getByRole("button", { name: "Retry intake" }).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("phone-stalled-email.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await failedCard.getByRole("button", { name: "Retry intake" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Email queued for processing.")).toBeVisible();
  await stalledCard.getByRole("button", { name: "Retry intake" }).click();
  await expect(stalledCard).toHaveCount(0);
  await pollOutbox();
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("Email retrieval failed.")).toHaveCount(0);

  const dialog = page.getByRole("alertdialog");
  const continueButton = page.getByRole("button", {
    name: "Continue without unavailable screenshots",
  });
  await expect(page.getByText("A screenshot could not be retrieved or stored.")).toBeVisible();
  await continueButton.click();
  await expect(
    dialog.getByText("The email text and any screenshots", { exact: false })
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("phone-email-without-screenshot.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Continue without unavailable screenshots" }).click();
  await expect(dialog).toBeHidden();
  await expect(continueButton).toHaveCount(0);
  await pollOutbox();
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(
    page.getByRole("heading", { name: "Synthetic email with unavailable screenshot" })
  ).toHaveCount(0);

  const releaseButton = page.getByRole("button", { name: "Release into a new conversation" });
  await releaseButton.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(releaseButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("phone-email-release.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Release into a new conversation" }).click();
  await expect(page.getByText("Email queued for processing.")).toBeVisible();
  await pollOutbox();
  await page.getByRole("link", { name: "Customer queue" }).click();
  await expect(page.getByRole("link", { name: "Email without a subject" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Synthetic stalled delivery" })).toHaveCount(1);
  const screenshotConversation = page.getByRole("link", {
    name: "Synthetic email with unavailable screenshot",
  });
  await expect(screenshotConversation).toHaveCount(1);
  await screenshotConversation.click();
  await expect(
    page.getByText("Some attachments were not accepted. The email text was retained.")
  ).toBeVisible();
  await expect(page.getByText("Xin chào, tôi cần trợ giúp.")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: testInfo.outputPath("desktop-email-attachment-warning.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await page.getByRole("link", { name: "Customer queue" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Synthetic sender needs review" }).click();
  await expect(page.getByText("Sender unverified")).toBeVisible();
  await expect(page.getByText("Xin chào, tôi cần trợ giúp.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.context().close();
});
