import { randomUUID } from "node:crypto";
import { CustomerSupportPermissions, CustomerThreadPageSchema } from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db";
import { helpdeskFixture } from "./helpdesk-fixture";

test.skip(!process.env.SUPPORT_WEBSITE_CHAT_E2E, "Requires the isolated website and API fixture");
const loopback = new Set(["127.0.0.1", "localhost"]);

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(
    "website chat isolates visitors and returns one reviewed response at " + viewport.width,
    async ({ browser, request, baseURL }, testInfo) => {
      const api = process.env.API_URL;
      const database = process.env.DATABASE_URL;
      if (
        !api ||
        !database ||
        !baseURL ||
        ![api, database, baseURL].every((target) => loopback.has(new URL(target).hostname)) ||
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
      const settings = {
        enabled: true,
        reviewerUserIds: [reviewer.userId],
        responseTargetHours: 8,
        websiteChatEnabled: true,
      };
      expect(
        (await h.call(h.agent.auth, "PUT", "/support/customers/settings", settings)).status
      ).toBe(200);
      const site = await prisma.websiteSite.create({
        data: {
          tenantId,
          slug: "help",
          name: "Synthetic help site",
          defaultLocale: "en",
          isDefault: true,
        },
      });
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
      const path = "/w/" + workspace.slug + "/help";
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
        const sending = page.waitForRequest(
          (call) =>
            call.url().endsWith("/api/support-chat") && call.postDataJSON()?.action === "start"
        );
        await panel.getByRole("button", { name: "Send message" }).click();
        const submitted = (await sending).postDataJSON();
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
        expect((await h.call(reviewer.auth, "POST", replyPath, reply)).status).toBeLessThan(300);
        await page.reload();
        await page.getByRole("button", { name: "Contact support" }).click();
        await panel.getByRole("button", { name: "Conversation 1 · Open" }).click();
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
