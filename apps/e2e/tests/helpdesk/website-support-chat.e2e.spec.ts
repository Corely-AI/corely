import { randomUUID } from "node:crypto";
import { CustomerSupportPermissions, CustomerThreadPageSchema } from "@corely/contracts";
import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db";
import { helpdeskFixture, type Actor } from "./helpdesk-fixture";

test.skip(!process.env.SUPPORT_WEBSITE_CHAT_E2E, "Requires the isolated website and API fixture");
const loopback = new Set(["127.0.0.1", "localhost"]);

async function signIn(page: Page, actor: Actor) {
  await page.goto("/auth/login");
  await page.locator('input[type="email"]').fill(actor.credentials.email);
  await page.locator('input[type="password"]').fill(actor.credentials.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/auth\/login/);
}

async function approveInBackoffice(
  browser: Browser,
  origin: string,
  viewport: { width: number; height: number },
  reviewer: Actor,
  ticketId: string,
  body: string,
  testInfo: TestInfo
) {
  const context = await browser.newContext({ baseURL: origin, viewport, locale: "en" });
  try {
    const page = await context.newPage();
    await signIn(page, reviewer);
    await page.goto("/support/customers/" + ticketId);
    await expect(page.getByText("Website chat", { exact: true })).toBeVisible();
    const conversation = page.getByRole("region", { name: "Customer conversation" });
    await conversation.getByLabel("Reply in the conversation").fill(body);
    await conversation.getByRole("button", { name: "Review reply", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "Confirm conversation reply" });
    await expect(confirmation.getByText(body, { exact: true })).toBeVisible();
    // Capture only the dialog, excluding actor identity and workspace navigation.
    await confirmation.screenshot({
      path: testInfo.outputPath(viewport.width < 500 ? "review-phone.jpg" : "review-desktop.jpg"),
      type: "jpeg",
      quality: 85,
      animations: "disabled",
    });
    await confirmation.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect(conversation.getByText(body, { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(
    "website chat isolates visitors and returns one reviewed response at " + viewport.width,
    async ({ browser, request, baseURL }, testInfo) => {
      const api = process.env.API_URL;
      const database = process.env.DATABASE_URL;
      const backoffice = process.env.SUPPORT_WEBSITE_CHAT_BACKOFFICE_ORIGIN ?? baseURL;
      if (
        !api ||
        !database ||
        !baseURL ||
        ![api, database, baseURL, ...(backoffice ? [backoffice] : [])].every((target) =>
          loopback.has(new URL(target).hostname)
        ) ||
        new URL(database).pathname !== "/helpdesk_test_997"
      ) {
        throw new Error("Chat browser tests require the isolated loopback #997 stack");
      }

      const h = await helpdeskFixture(request);
      const reviewer = await h.addEmployee("Synthetic Chat Reviewer");
      const prisma = getPrisma();
      const tenantId = reviewer.auth.tenantId;
      const workspaceId = reviewer.auth.workspaceId;
      const workspace = await prisma.workspace.update({
        where: { id: workspaceId },
        data: { publicEnabled: true, slug: "chat-" + randomUUID() },
      });
      const membership = await prisma.membership.findFirstOrThrow({
        where: { tenantId, userId: reviewer.userId },
      });
      await prisma.rolePermissionGrant.createMany({
        data: Object.values(CustomerSupportPermissions).map((permissionKey) => ({
          tenantId,
          roleId: membership.roleId,
          permissionKey,
          effect: "ALLOW" as const,
        })),
      });
      const site = await prisma.websiteSite.create({
        data: {
          tenantId,
          slug: "help",
          name: "Synthetic help site",
          defaultLocale: "en",
          isDefault: true,
        },
      });
      const settings = {
        enabled: true,
        reviewerUserIds: [reviewer.userId],
        responseTargetHours: 8,
        websiteChatEnabled: true,
        websiteChatSiteId: site.id,
      };
      expect(
        (await h.call(h.agent.auth, "PUT", "/support/customers/settings", settings)).status
      ).toBe(200);
      const landing = await prisma.websitePage.create({
        data: {
          tenantId,
          siteId: site.id,
          path: "/",
          locale: "en",
          template: "default",
          status: "PUBLISHED",
          cmsEntryId: randomUUID(),
          publishedAt: new Date(),
        },
      });
      await prisma.websitePageSnapshot.create({
        data: {
          tenantId,
          siteId: site.id,
          pageId: landing.id,
          path: "/",
          locale: "en",
          version: 1,
          payloadJson: { template: "default", content: { templateKey: "default", blocks: [] } },
        },
      });
      const path = "/sites/" + workspace.slug + "/help";
      const publishedStatus = await request.post(api + "/public/support-chat", {
        headers: { origin: "https://app.corely.one" },
        data: { action: "status", path, siteId: site.id },
      });
      expect(publishedStatus.ok()).toBe(true);
      expect(await publishedStatus.json()).toEqual({ accepting: true, returning: false });
      const legacyPage = await request.get(baseURL + "/w/" + workspace.slug + "/cms");
      expect(legacyPage.ok()).toBe(true);
      expect(await legacyPage.text()).toContain('id="root"');
      const sibling = await prisma.workspace.create({
        data: {
          tenantId,
          legalEntityId: workspace.legalEntityId,
          name: "Synthetic sibling workspace",
          slug: "sibling-" + randomUUID(),
          publicEnabled: true,
        },
      });
      const siblingStatus = await request.post(baseURL + "/api/support-chat", {
        headers: { origin: baseURL, "content-type": "application/json" },
        data: { action: "status", path: "/sites/" + sibling.slug + "/help", siteId: site.id },
      });
      expect(await siblingStatus.json()).toEqual({ accepting: false, returning: false });
      const oversized = await request.post(api + "/public/support-chat", {
        headers: { origin: baseURL, "content-type": "text/plain" },
        data: "x".repeat(300 * 1024 + 1),
      });
      expect(oversized.status()).toBe(413);
      if (backoffice && viewport.width >= 500) {
        const admin = await browser.newContext({ baseURL: backoffice, viewport, locale: "en" });
        try {
          const adminPage = await admin.newPage();
          await signIn(adminPage, h.agent);
          await adminPage.goto("/support/customers/settings");
          await expect(adminPage.getByRole("checkbox", { name: "Website chat" })).toBeChecked();
          const selectedSite = adminPage.getByLabel("Website for support chat");
          await expect(
            selectedSite.locator("option").filter({ hasText: site.name })
          ).toBeAttached();
          await expect(selectedSite).toHaveValue(site.id);
          await selectedSite.locator("..").screenshot({
            path: testInfo.outputPath("website-selection.jpg"),
            type: "jpeg",
            quality: 85,
            animations: "disabled",
          });
        } finally {
          await admin.close();
        }
      }
      const first = await browser.newContext({ viewport, locale: "en" });
      const second = await browser.newContext({ viewport, locale: "en" });
      const page = await first.newPage();
      const visitor = await second.newPage();
      const question = "Where can I see my upcoming booking?";
      const answer = "Open Schedule and choose Upcoming to find the booking.";
      try {
        await page.goto(path);
        const launcher = page.getByRole("button", { name: "Contact support" });
        await launcher.press("Enter");
        const panel = page.getByRole("region", { name: "Customer support" });
        await expect(panel.getByRole("heading")).toBeFocused();
        await panel.getByLabel("Your message").fill(question);
        const chatSession = (await first.cookies()).find(({ name }) =>
          name.startsWith("corely_support_chat_")
        );
        expect(chatSession).toMatchObject({
          httpOnly: true,
          sameSite: "Strict",
          path: "/api/support-chat",
        });
        const expiresIn = (chatSession?.expires ?? 0) - Date.now() / 1000;
        expect(expiresIn).toBeGreaterThan(7 * 86400 - 60);
        expect(expiresIn).toBeLessThanOrEqual(7 * 86400);
        const screenshot = {
          name: "synthetic-booking.png",
          mimeType: "image/png",
          buffer: Buffer.from("iVBORw0KGgo=", "base64"),
        };
        const chooser = panel.getByLabel("Screenshot (PNG or JPEG, up to 192 KB)");
        await chooser.setInputFiles(screenshot);
        await expect(panel.getByRole("button", { name: "Remove screenshot" })).toBeVisible();
        await panel.getByRole("button", { name: "Close", exact: true }).click();
        await launcher.click();
        await expect(panel.getByLabel("Your message")).toHaveValue(question);
        await expect(panel.getByRole("button", { name: "Remove screenshot" })).toBeHidden();
        const sending = page.waitForRequest(
          (call) =>
            call.url().endsWith("/api/support-chat") && call.postDataJSON()?.action === "start"
        );
        await panel.getByRole("button", { name: "Send message" }).click();
        const submitted = (await sending).postDataJSON();
        expect(submitted.message.screenshot).toBeUndefined();
        await expect(panel.getByText(question, { exact: true })).toBeVisible();
        const replay = await page.evaluate(async (input) => {
          const response = await fetch("/api/support-chat", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
          });
          return response.json();
        }, submitted);
        const thread = CustomerThreadPageSchema.parse(replay);
        expect(thread.messages).toHaveLength(1);
        await visitor.goto(path);
        await visitor.getByRole("button", { name: "Contact support" }).click();
        await expect(visitor.getByLabel("Your message")).toBeVisible();
        const denied = await visitor.evaluate(
          async (input) => {
            const response = await fetch("/api/support-chat", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(input),
            });
            return response.status;
          },
          { action: "read", threadId: thread.thread.id, page: {}, siteId: site.id, path }
        );
        expect(denied).toBe(404);
        const replyPath = "/support/customers/tickets/" + thread.thread.id + "/channel/reply";
        const reply = {
          body: answer,
          version: thread.thread.version,
          idempotencyKey: randomUUID(),
        };
        if (backoffice) {
          await approveInBackoffice(
            browser,
            backoffice,
            viewport,
            reviewer,
            thread.thread.id,
            answer,
            testInfo
          );
        } else {
          const response = await h.call(reviewer.auth, "POST", replyPath, reply);
          expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
        }
        await page.reload();
        await page.getByRole("button", { name: "Contact support" }).click();
        const returningThread = panel.getByRole("button", { name: "Conversation 1 · Open" });
        await expect(returningThread).toBeVisible({ timeout: 30_000 });
        await returningThread.click();
        await expect(panel.getByText(answer, { exact: true })).toBeVisible();
        await expect(visitor.getByText(answer, { exact: true })).toHaveCount(0);
        await expect(panel.getByText(question, { exact: true })).toHaveCount(1);
        await page.screenshot({
          path: testInfo.outputPath(
            viewport.width < 500 ? "chat-return-phone.jpg" : "chat-return-desktop.jpg"
          ),
          type: "jpeg",
          quality: 85,
          animations: "disabled",
        });
        const draft = "Can I change the booking time?";
        const paused = await h.call(h.agent.auth, "PUT", "/support/customers/settings", {
          ...settings,
          websiteChatEnabled: false,
        });
        expect(paused.status, JSON.stringify(paused.body)).toBe(200);
        await panel.getByLabel("Your message").fill(draft);
        const pending = page.waitForRequest(
          (call) =>
            call.url().endsWith("/api/support-chat") && call.postDataJSON()?.action === "follow-up"
        );
        await panel.getByRole("button", { name: "Send message" }).click();
        const held = (await pending).postDataJSON();
        await expect(panel.getByRole("alert")).toHaveText(
          "Support intake is paused. Your draft is still here."
        );
        await expect(panel.getByLabel("Your message")).toHaveValue(draft);
        await expect(panel.getByText(answer, { exact: true })).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath(
            viewport.width < 500 ? "chat-paused-phone.jpg" : "chat-paused-desktop.jpg"
          ),
          type: "jpeg",
          quality: 85,
          animations: "disabled",
        });
        const resumed = await h.call(h.agent.auth, "PUT", "/support/customers/settings", settings);
        expect(resumed.status, JSON.stringify(resumed.body)).toBe(200);
        const retried = page.waitForRequest(
          (call) =>
            call.url().endsWith("/api/support-chat") && call.postDataJSON()?.action === "follow-up"
        );
        await panel.getByRole("button", { name: "Retry message" }).click();
        expect((await retried).postDataJSON()).toEqual(held);
        await expect(panel.getByText(draft, { exact: true })).toHaveCount(1);

        // The PostgreSQL channel suite exercises the capacity error and transaction.
        // Inject its response here to test recovery without writing screenshot blobs.
        const recoverable = "Synthetic follow-up at the screenshot limit";
        await page.route("**/api/support-chat", async (route) => {
          const input = route.request().postDataJSON();
          if (input?.action === "follow-up" && input.message.screenshot) {
            await route.fulfill({ status: 422, body: "" });
          } else {
            await route.continue();
          }
        });
        await panel.getByLabel("Your message").fill(recoverable);
        await chooser.setInputFiles(screenshot);
        await panel.getByRole("button", { name: "Send message" }).click();
        await expect(panel.getByRole("alert")).toContainText(
          "send your message without a screenshot"
        );
        await expect(panel.getByLabel("Your message")).toBeEditable();
        await expect(panel.getByLabel("Your message")).toHaveValue(recoverable);
        await expect(panel.getByRole("button", { name: "Remove screenshot" })).toBeHidden();
        await expect(panel.getByRole("button", { name: "Conversations" })).toBeEnabled();
        await panel.screenshot({
          path: testInfo.outputPath("chat-screenshot-limit-" + viewport.width + ".jpg"),
          type: "jpeg",
          quality: 85,
        });
        await panel.getByRole("button", { name: "Send message" }).click();
        await expect(panel.getByText(recoverable, { exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("button", { name: "Contact support" })).toBeFocused();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          viewport.width
        );
      } finally {
        await first.close();
        await second.close();
      }
    }
  );
}
