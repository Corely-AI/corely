import { createHash, randomUUID } from "node:crypto";
import {
  CustomerSupportDetailSchema,
  CustomerSupportPermissions,
  CustomerSupportReviewRevisionSchema,
} from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db";
import { helpdeskFixture, openAs } from "./helpdesk-fixture";

const queue = "/support/customers";
const customer = { email: "customer@example.invalid", name: "Private Synthetic Customer" };
const approvedBody =
  "Open the booking schedule. The customer is Private Synthetic Customer and the reference is PRIVATE-BOOKING-999.";
const privateCopy =
  /Private Synthetic Customer|PRIVATE-BOOKING-999|customer@example.invalid|private\/schedule/i;

test.skip(!process.env.SUPPORT_INSIGHTS_E2E, "Use an isolated local support knowledge stack");

test("review private recurring topics, publish safe workspace knowledge, and reject a withdrawn source", async ({
  browser,
  request,
  baseURL,
}, testInfo) => {
  const database = process.env.DATABASE_URL;
  const stacks = [
    { api: 3999, web: 7999, pg: 6999, database: "helpdesk_test_999" },
    { api: 4016, web: 8016, pg: 61016, database: "helpdesk_test_1016" },
  ];
  if (
    !database ||
    !stacks.some(
      (stack) =>
        process.env.API_URL === `http://127.0.0.1:${stack.api}` &&
        baseURL === `http://127.0.0.1:${stack.web}` &&
        new URL(database).host === `127.0.0.1:${stack.pg}` &&
        new URL(database).pathname === `/${stack.database}`
    )
  ) {
    throw new Error("Customer support report evidence requires an isolated local stack");
  }
  const fixture = await helpdeskFixture(request);
  const reviewer = await fixture.addEmployee("Synthetic Reviewer");
  const outsider = await fixture.addEmployee("Synthetic Non-reviewer");
  const prisma = getPrisma();
  const { tenantId, workspaceId } = reviewer.auth;
  const knowledgeOnlyRole = await prisma.role.create({
    data: { tenantId, name: "Synthetic Knowledge manager" },
  });
  await prisma.rolePermissionGrant.createMany({
    data: ["knowledge.read", "knowledge.manage"].map((permissionKey) => ({
      tenantId,
      roleId: knowledgeOnlyRole.id,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  await prisma.membership.updateMany({
    where: { userId: outsider.userId, tenantId },
    data: { roleId: knowledgeOnlyRole.id },
  });
  const { roleId } = await prisma.membership.findFirstOrThrow({
    where: { userId: reviewer.userId, tenantId },
  });
  await prisma.rolePermissionGrant.createMany({
    data: [...Object.values(CustomerSupportPermissions), "knowledge.read", "knowledge.manage"].map(
      (permissionKey) => ({ tenantId, roleId, permissionKey, effect: "ALLOW" as const })
    ),
    skipDuplicates: true,
  });
  const installed = {
    tenantId,
    appId: "knowledge",
    enabled: true,
    installedVersion: "1.0.0",
    enabledByUserId: fixture.agent.userId,
    enabledAt: new Date(),
  };
  await prisma.tenantAppInstall.upsert({
    where: { tenantId_appId: { tenantId, appId: "knowledge" } },
    update: { enabled: true },
    create: installed,
  });
  await prisma.tenantFeatureOverride.createMany({
    skipDuplicates: true,
    data: {
      tenantId,
      featureKey: "app.knowledge.enabled",
      valueJson: JSON.stringify(true),
      updatedBy: fixture.agent.userId,
    },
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
  expect((await fixture.call(outsider.auth, "GET", `${queue}/insights`)).status).toBe(403);

  async function seedReply(delivered: boolean) {
    const logged = await fixture.call(reviewer.auth, "POST", `${queue}/tickets`, {
      title: "Private Synthetic Customer booking",
      description: "PRIVATE-BOOKING-999",
      contact: customer,
      idempotencyKey: randomUUID(),
    });
    const { ticket } = CustomerSupportDetailSchema.parse(logged.body);
    const at = new Date().toISOString();
    const message = `<${randomUUID()}@example.invalid>`;
    const replyId = createHash("sha256").update(randomUUID()).digest("hex");
    const pointer = { revision: 2, ticketVersion: 0, state: "APPROVED" as const, updatedAt: at };
    const review = CustomerSupportReviewRevisionSchema.parse({
      ...pointer,
      proposal: {
        evidence: {
          summary: "Private Synthetic Customer source",
          sourceRevision: "abcdef1234567890",
          investigatedAt: at,
          confidence: "HIGH",
          missingFacts: [],
          sources: [{ path: "private/schedule.ts", line: 42 }],
        },
        agentId: "synthetic-agent",
        originalBody: approvedBody,
        editedBody: null,
        reason: null,
        language: "en",
      },
      instructions: null,
      replyId,
      disposition: "USED",
    });
    const scope = `workspace:${workspaceId}:helpdesk:review:${ticket.id}`;
    const from = "support@example.invalid";
    const receipt = await prisma.$transaction(async (tx) => {
      await tx.issue.update({ where: { id: ticket.id }, data: { supportChannel: "EMAIL" } });
      const source = await tx.supportEmailReceipt.create({
        data: {
          tenantId,
          workspaceId,
          ticketId: ticket.id,
          providerEmailId: randomUUID(),
          status: "APPLIED",
          originalMessage: true,
          payload: {
            from: customer,
            sentAt: at,
            subject: "Private Synthetic Customer booking",
            body: "PRIVATE-BOOKING-999",
            senderVerified: true,
            messageId: message,
            references: [],
            referenced: false,
            quarantineReason: null,
            attachments: [],
          },
        },
      });
      await tx.extKv.createMany({
        data: [
          {
            tenantId,
            moduleId: "issues",
            scope: `workspace:${workspaceId}:helpdesk:review-current`,
            key: ticket.id,
            value: pointer,
          },
          { tenantId, moduleId: "issues", scope, key: "revision:2", value: review },
          {
            tenantId,
            moduleId: "issues",
            scope,
            key: "anchor:2",
            value: { appliedMessages: 1, acceptedReplies: 0 },
          },
          {
            id: replyId,
            tenantId,
            moduleId: "issues",
            scope: `workspace:${workspaceId}:email-replies:${ticket.id}`,
            key: replyId,
            value: {
              id: replyId,
              version: 0,
              status: delivered ? "SENT" : "PENDING",
              reason: null,
              from,
              to: customer.email,
              replyTo: from,
              subject: "Private Synthetic Customer booking",
              body: approvedBody,
              approvedBy: reviewer.userId,
              approvedAt: at,
              deliveredAt: delivered ? at : null,
              messageId: message,
              references: [],
              clockStartedAt: at,
              firstAttemptAt: null,
              activeLease: null,
              leaseUntil: null,
              providerId: delivered ? randomUUID() : null,
              generation: 0,
            },
          },
        ],
      });
      return source;
    });
    return { ticket, receipt };
  }

  const first = await seedReply(true);
  const second = await seedReply(true);
  const pending = await seedReply(false);

  const admin = await openAs(browser, fixture.agent, { width: 1440, height: 980 });
  const isSuggestionSettings = (url: URL) => url.pathname.endsWith(`${queue}/insights/settings`);
  await admin.route(isSuggestionSettings, (route) =>
    route.fulfill({ status: 503, json: { message: "Synthetic temporary failure" } })
  );
  await admin.goto(`${queue}/settings`);
  await expect(admin.getByRole("checkbox", { name: "Website chat", exact: true })).toBeVisible();
  const retrySettings = admin.getByRole("button", { name: "Retry", exact: true });
  await retrySettings.scrollIntoViewIfNeeded();
  await admin.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("settings-retry-desktop.png"),
  });
  await admin.unroute(isSuggestionSettings);
  await retrySettings.click();
  await admin.getByLabel("Enable Knowledge and issue suggestions").check();
  await admin.getByRole("button", { name: "Save suggestion settings" }).click();
  await expect(admin.getByText("Settings saved.", { exact: true })).toBeVisible();
  await admin.context().close();

  const desktop = await openAs(browser, reviewer, { width: 1440, height: 980 });
  await desktop.goto(`${queue}/reports`);
  await expect(desktop.getByRole("heading", { name: "Bookings and schedules (2)" })).toBeVisible();
  await expect(desktop.getByRole("link", { name: pending.ticket.reference })).toHaveCount(0);
  await desktop.getByRole("button", { name: "Prepare engineering issue draft" }).click();
  await expect(desktop.getByRole("heading", { name: "Private engineering draft" })).toBeVisible();
  await expect(desktop.getByText(privateCopy)).toHaveCount(0);
  await desktop.screenshot({ path: testInfo.outputPath("reviewed-insights-desktop.png") });

  const phone = await openAs(browser, reviewer, { width: 390, height: 844 });
  await phone.goto(`${queue}/reports`);
  const sourceCard = phone
    .getByRole("region", { name: "Approved replies for Knowledge" })
    .getByRole("listitem");
  const draftFor = async (reference: string) => {
    const row = sourceCard.filter({ has: phone.getByRole("link", { name: reference }) });
    await row.getByRole("button", { name: "Create Knowledge draft" }).click();
    await row.getByRole("link", { name: "Open Knowledge draft" }).click();
    await expect(phone.getByText(privateCopy)).toHaveCount(0);
    await expect(phone.getByRole("button", { name: "Publish draft", exact: true })).toBeVisible();
  };
  await draftFor(first.ticket.reference);
  const firstProcedureId = new URL(phone.url()).pathname.split("/").at(-1);
  const draftPath = new URL(phone.url()).pathname;
  expect((await fixture.call(outsider.auth, "GET", `/knowledge/${firstProcedureId}`)).status).toBe(
    404
  );
  const knowledgeManager = await openAs(browser, outsider, { width: 1440, height: 980 });
  await knowledgeManager.goto(draftPath);
  await expect(knowledgeManager.getByRole("alert")).toHaveText(
    "You do not have access to this procedure."
  );
  await knowledgeManager.screenshot({
    path: testInfo.outputPath("knowledge-draft-denied-desktop.png"),
  });
  await phone.getByRole("link", { name: "Edit draft", exact: true }).click();
  await phone
    .getByLabel("Instructions", { exact: true })
    .fill(`Ask ${customer.name} to check the booking.`);
  await phone.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(phone.getByRole("alert")).toHaveText(
    "Remove private details and links from the article, then try again."
  );
  await phone.getByLabel("Instructions", { exact: true }).fill("Check the booking in Schedule.");
  await phone.screenshot({
    path: testInfo.outputPath("knowledge-private-edit-recovery-phone.png"),
  });
  await phone.getByRole("button", { name: "Save draft", exact: true }).click();
  expect(
    (await fixture.call(reviewer.auth, "GET", `/knowledge/published/${firstProcedureId}`)).status
  ).toBe(404);
  await phone.getByRole("button", { name: "Publish draft", exact: true }).click();
  const publication = phone.getByRole("alertdialog");
  await expect(
    publication.getByText(/safe to share with Knowledge readers in this workspace/)
  ).toBeVisible();
  await phone.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("workspace-publication-phone.png"),
  });
  await publication.getByRole("button", { name: "Publish draft", exact: true }).click();
  await expect(publication).toBeHidden();
  expect(
    (await fixture.call(outsider.auth, "GET", `/knowledge/published/${firstProcedureId}`)).status
  ).toBe(200);
  await knowledgeManager.goto(draftPath);
  await expect(knowledgeManager.getByText("Check the booking in Schedule.")).toBeVisible();
  await knowledgeManager.context().close();

  await phone.goto(`${queue}/reports`);
  await draftFor(second.ticket.reference);
  await prisma.supportEmailReceipt.update({
    where: { id: second.receipt.id },
    data: { status: "DISMISSED", payload: {} },
  });
  await phone.getByRole("button", { name: "Publish draft", exact: true }).click();
  await publication.getByRole("button", { name: "Publish draft", exact: true }).click();
  await expect(publication.getByRole("alert")).toHaveText(/source is no longer available/);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("withdrawn-source-phone.png"),
  });
  await phone.context().close();
  await desktop.context().close();
});
