import { randomUUID } from "node:crypto";
import {
  CustomerSupportDetailSchema,
  CustomerSupportPermissions,
  CustomerSupportReviewViewSchema,
  type SupportEmailReply,
} from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db";
import { buildAuthHeaders } from "../helpers/auth";
import { helpdeskFixture, openAs } from "./helpdesk-fixture";

const queue = "/support/customers";
const to = "customer@example.invalid";
const from = "support@example.invalid";
const subject = "Re: Sample booking question";
const body = "Thanks for the details. Open Schedule and select the booking to review its history.";
const approvedAt = "2026-12-30T14:00:00.000Z";
const defaults = ["copy-one@example.invalid", "copy-two@example.invalid"];
const extra = "copy-three@example.invalid";

test.skip(
  !process.env.SUPPORT_EMAIL_REPLY_E2E,
  "Use only the dedicated local reply browser fixture"
);
test.use({ actionTimeout: 30_000 });

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`review the exact reply and recover delivery at ${viewport.width}px`, async ({
    browser,
    request,
    baseURL,
  }, testInfo) => {
    const targets = [process.env.API_URL, process.env.DATABASE_URL, baseURL];
    if (
      !targets.every(
        (value) => value && ["127.0.0.1", "localhost"].includes(new URL(value).hostname)
      ) ||
      new URL(process.env.DATABASE_URL!).pathname !== "/corely_990_test"
    ) {
      throw new Error(
        "Reply browser evidence requires a separate local API, Backoffice and corely_990_test database"
      );
    }
    const fixture = await helpdeskFixture(request);
    const reviewer = await fixture.addEmployee("Synthetic Reviewer");
    const prisma = getPrisma();
    const member = await prisma.membership.findFirstOrThrow({
      where: { userId: reviewer.userId, tenantId: fixture.agent.auth.tenantId },
    });
    await prisma.rolePermissionGrant.createMany({
      data: Object.values(CustomerSupportPermissions).map((permissionKey) => ({
        tenantId: member.tenantId,
        roleId: member.roleId,
        permissionKey,
        effect: "ALLOW" as const,
      })),
    });
    expect(
      (
        await fixture.call(fixture.agent.auth, "PUT", `${queue}/settings`, {
          enabled: true,
          reviewerUserIds: [reviewer.userId],
          responseTargetHours: 8,
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request.patch(process.env.API_URL + "/support-email/settings", {
          headers: buildAuthHeaders(reviewer.auth),
          data: { action: "set-default-cc", expectedRevision: 0, defaultCc: defaults },
        })
      ).status()
    ).toBe(403);
    const adminPage = await openAs(browser, fixture.agent, viewport);
    await adminPage.goto("/settings/workspace");
    const settings = adminPage.getByRole("region", { name: "Customer support email" });
    const ccEntry = settings.getByRole("textbox", { name: "Default reply CC" });
    await ccEntry.fill("incomplete");
    await settings.getByRole("button", { name: "Add CC" }).click();
    await expect(settings.getByRole("alert")).toContainText("valid, unique email addresses");
    await ccEntry.fill(defaults.join(", "));
    await ccEntry.press("Enter");
    const save = settings.getByRole("button", { name: "Save default CC" });
    await save.click();
    await expect(save).toBeDisabled();
    await expect
      .poll(
        async () => (await fixture.call(fixture.agent.auth, "GET", "/support-email/settings")).body
      )
      .toMatchObject({ defaultCc: defaults });
    await save.scrollIntoViewIfNeeded();
    await adminPage.screenshot({
      path: testInfo.outputPath(
        viewport.width > 500 ? "cc-settings-desktop.png" : "cc-settings-phone.png"
      ),
      animations: "disabled",
    });
    await adminPage.context().close();
    const saved = await fixture.call(reviewer.auth, "POST", `${queue}/tickets`, {
      title: "Sample booking question",
      description: "Where can I see the history of this booking?",
      contact: { email: to },
      idempotencyKey: randomUUID(),
    });
    const detail = CustomerSupportDetailSchema.parse(saved.body);
    const { id, version } = detail.ticket;
    const path = `${queue}/tickets/${id}`;
    const page = await openAs(browser, reviewer, viewport);
    await page.route(`**/api${path}`, (route) =>
      route.fulfill({ json: { ...detail, ticket: { ...detail.ticket, channel: "EMAIL" } } })
    );
    await page.route(`**/api${path}/email`, (route) =>
      route.fulfill({
        json: {
          messages: [
            {
              id: randomUUID(),
              original: true,
              from: { email: to },
              subject: detail.ticket.title,
              body: detail.ticket.description,
              sentAt: approvedAt,
              senderVerified: true,
              attachmentWarning: false,
            },
          ],
        },
      })
    );
    let delivery: SupportEmailReply | undefined = {
      id: "e".repeat(64),
      from,
      to,
      subject,
      body: "An earlier approval that was never attempted.",
      version,
      approvedBy: fixture.agent.userId,
      approvedAt,
      deliveredAt: null,
      status: "PENDING",
      reason: "PAUSED",
      canRecover: false,
    };
    const approvedProposal = CustomerSupportReviewViewSchema.parse({
      canReview: true,
      submissionsEnabled: true,
      ticketVersion: version,
      stale: false,
      review: {
        state: "APPROVED",
        ticketVersion: version,
        revision: 1,
        updatedAt: approvedAt,
        proposal: {
          agentId: "synthetic-agent",
          language: "en",
          originalBody: delivery.body,
          editedBody: null,
          reason: null,
          evidence: {
            summary: "Check the synthetic booking detail.",
            confidence: "HIGH",
            missingFacts: [],
            sourceRevision: "aaaaaaa",
            investigatedAt: approvedAt,
            sources: [{ path: "docs/example.md", line: 12 }],
          },
        },
        replyId: delivery.id,
        instructions: null,
        disposition: "USED",
      },
    });
    await page.route(`**/api${path}/review`, (route) => route.fulfill({ json: approvedProposal }));
    let received = 0;
    const cc = viewport.width > 500 ? [defaults[1], extra] : [];
    await page.route(
      (url) => url.pathname === `/api${path}/email-replies`,
      async (route) => {
        if (route.request().method() === "GET") {
          await route.fulfill({
            json: {
              version,
              addressing: { from, to, subject },
              paused: false,
              defaultCc: defaults,
              replies: delivery ? [delivery] : [],
            },
          });
          return;
        }
        const request = route.request().postDataJSON();
        expect(request).toEqual({
          from,
          to,
          subject,
          body,
          cc,
          version,
          idempotencyKey: expect.any(String),
        });
        received += 1;
        delivery = {
          id: "f".repeat(64),
          from,
          to,
          subject,
          body,
          cc,
          version,
          approvedBy: reviewer.userId,
          approvedAt,
          deliveredAt: null,
          status: "UNCERTAIN",
          reason: "ACK_UNKNOWN",
          canRecover: viewport.width > 500,
          canAcknowledgeUncertainty: viewport.width < 500,
        };
        await route.fulfill({ status: 202, json: { replyId: delivery.id } });
      }
    );
    await page.route(`**/api${path}/email-replies/*/recover`, async (route) => {
      if (!delivery) throw new Error("No synthetic delivery to recover");
      delivery = {
        ...delivery,
        status: "SENT",
        deliveredAt: approvedAt,
        reason: null,
        canRecover: false,
      };
      await route.fulfill({ status: 204 });
    });
    await page.route(/\/email-replies\/[^/]+\/acknowledge-uncertainty$/, async (route) => {
      if (!delivery) throw new Error("No synthetic delivery to acknowledge");
      delivery = {
        ...delivery,
        canAcknowledgeUncertainty: false,
        uncertaintyAcknowledgedAt: approvedAt,
      };
      await route.fulfill({ status: 204 });
    });
    await page.goto(`${queue}/${id}`);
    const card = page.getByRole("region", { name: "Email replies" });
    await expect(card.getByText(defaults[0], { exact: true })).toBeVisible();
    await card.getByLabel("Reply text").fill(body);
    await expect(card.getByRole("button", { name: "Review reply" })).toBeDisabled();
    expect(received).toBe(0);
    delivery = { ...delivery, canReplace: true };
    await expect(card.getByRole("button", { name: "Review reply" })).toBeEnabled();
    await expect(
      card.getByText("The original reviewer no longer has access.", { exact: false })
    ).toBeVisible();
    await card.getByRole("button", { name: "Review reply" }).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath("reply-replacement.png"),
      animations: "disabled",
    });
    if (viewport.width > 500) {
      delivery = { ...delivery, status: "FAILED", reason: "PROVIDER_REJECTED", canReplace: false };
      await card.getByRole("button", { name: "Refresh delivery" }).click();
      await expect(card.getByText("Delivery failed", { exact: true })).toBeVisible();
      await expect(card.getByRole("button", { name: "Review reply" })).toBeEnabled();
      expect(received).toBe(0);
    }
    if (viewport.width > 500) {
      await card.getByRole("button", { name: "Remove " + defaults[0] }).click();
      await card.getByRole("textbox", { name: "CC", exact: true }).fill(extra);
      await card.getByRole("button", { name: "Add CC" }).click();
    } else {
      await card.getByRole("button", { name: "Clear CC" }).click();
    }
    await card.getByRole("button", { name: "Review reply" }).press("Enter");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText(from)).toBeVisible();
    await expect(dialog.getByText(to)).toBeVisible();
    await expect(dialog.getByText(body)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Back to editing" })).toBeFocused();
    if (viewport.width > 500) {
      await expect(dialog.getByText(cc.join(", "), { exact: true })).toBeVisible();
      await expect(dialog.getByText("Recipients can see each other’s addresses.")).toBeVisible();
    } else {
      await expect(dialog.getByText("None", { exact: true })).toBeVisible();
    }
    await dialog.screenshot({
      path: testInfo.outputPath(
        viewport.width > 500 ? "reply-confirmation-desktop.png" : "reply-confirmation-phone.png"
      ),
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(received).toBe(0);
    await card.getByRole("button", { name: "Review reply" }).click();
    await dialog.getByRole("button", { name: "Confirm and send" }).click();
    await expect(card.getByText("Delivery uncertain")).toBeVisible();
    expect(received).toBe(1);
    if (viewport.width < 500) {
      await card.getByText("Delivery uncertain").scrollIntoViewIfNeeded();
      await card.screenshot({ path: testInfo.outputPath("reply-recovery-phone.png") });
    }
    if (viewport.width > 500) {
      await card.getByRole("button", { name: "Recover delivery" }).click();
      await expect(card.getByText("Sent and delivered")).toBeVisible();
    } else {
      await card.getByRole("button", { name: "Record manual follow-up" }).click();
      const manual = page.getByRole("alertdialog", { name: "Record manual follow-up" });
      await expect(manual.getByText("another reply stays blocked", { exact: false })).toBeVisible();
      await manual.getByRole("button", { name: "Record manual follow-up" }).click();
      await expect(
        card.getByText("Manual follow-up recorded. Delivery is still uncertain.")
      ).toBeVisible();
      await card.getByLabel("Reply text").fill("Synthetic follow-up to check the duplicate guard.");
      await expect(card.getByRole("button", { name: "Review reply" })).toBeDisabled();
      expect(received).toBe(1);
      await card
        .getByText("Manual follow-up recorded. Delivery is still uncertain.")
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath("reply-uncertainty-phone.png"),
        animations: "disabled",
      });
    }
    await expect(card.getByRole("button", { name: "Recover delivery" })).toHaveCount(0);
    expect(
      (await fixture.call(fixture.agent.auth, "GET", "/support-email/settings")).body
    ).toMatchObject({ defaultCc: defaults });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width
    );
    await page.context().close();
  });
}
