import { randomUUID } from "node:crypto";
import {
  CustomerSupportDetailSchema,
  CustomerSupportNoticeRefreshEvent,
  CustomerSupportPermissions,
  NotificationResourceSchema,
} from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db";
import { helpdeskFixture, openAs } from "./helpdesk-fixture";

const queue = "/support/customers";
const api = process.env.API_URL;
const database = process.env.DATABASE_URL;
const token = process.env.SUPPORT_NOTICES_E2E_WORKER_TOKEN;
test.skip(!token, "Requires the isolated local customer notification stack");
test.use({ actionTimeout: 30_000 });

test("schedule summaries, restore an urgent notice, and deny a former reviewer", async ({
  browser,
  request,
  baseURL,
}, testInfo) => {
  if (
    ![api, database, baseURL].every(
      (target) => target && ["127.0.0.1", "localhost"].includes(new URL(target).hostname)
    ) ||
    new URL(database!).pathname !== "/helpdesk_test_994_e2e"
  ) {
    throw new Error("Notification E2E requires the dedicated local #994 API and database");
  }
  const h = await helpdeskFixture(request);
  const reviewer = await h.addEmployee("Synthetic Reviewer");
  const prisma = getPrisma();
  const member = await prisma.membership.findFirstOrThrow({
    where: { userId: reviewer.userId, tenantId: reviewer.auth.tenantId },
  });
  await prisma.rolePermissionGrant.createMany({
    data: Object.values(CustomerSupportPermissions).map((permissionKey) => ({
      tenantId: member.tenantId,
      roleId: member.roleId,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  const settings = { enabled: true, reviewerUserIds: [reviewer.userId], responseTargetHours: 8 };
  const notifications = { enabled: true, digestTime: "09:00", timeZone: "UTC" };
  expect(
    (await h.call(h.agent.auth, "PUT", `${queue}/settings`, { ...settings, notifications })).status
  ).toBe(200);
  const logged = await h.call(reviewer.auth, "POST", `${queue}/tickets`, {
    title: "Synthetic booking question",
    description: "Synthetic message excluded from notices.",
    contact: { email: "customer@example.invalid" },
    idempotencyKey: randomUUID(),
  });
  const { ticket } = CustomerSupportDetailSchema.parse(logged.body);
  expect(
    (
      await h.call(reviewer.auth, "POST", `${queue}/tickets/${ticket.id}/commands`, {
        action: "priority",
        priority: "URGENT",
        version: ticket.version,
      })
    ).status
  ).toBe(200);
  expect(
    (
      await h.call(h.agent.auth, "PUT", `${queue}/settings`, {
        ...settings,
        notifications: { ...notifications, enabled: false },
      })
    ).status
  ).toBe(200);
  const notices = { tenantId: reviewer.auth.tenantId, type: "helpdesk.customer.response" };
  const refreshEvents = {
    tenantId: reviewer.auth.tenantId,
    eventType: CustomerSupportNoticeRefreshEvent,
  };
  const pausedRefreshCount = await prisma.outboxEvent.count({ where: refreshEvents });
  expect(pausedRefreshCount).toBeGreaterThan(0);
  const drain = async () => {
    const tick = await request.post(`${api}/internal/background/outbox/run`, {
      headers: { "x-service-token": token! },
      data: { limit: 30 },
    });
    expect(tick.ok()).toBe(true);
  };
  await expect
    .poll(async () => {
      await drain();
      return prisma.outboxEvent.count({
        where: { ...refreshEvents, status: "SENT" },
      });
    })
    .toBe(pausedRefreshCount);
  expect(await prisma.notification.count({ where: notices })).toBe(0);
  const admin = await openAs(browser, h.agent, { width: 1440, height: 980 });
  await admin.goto(`${queue}/settings`);
  await admin.getByLabel("Notify designated reviewers").check();
  await admin.getByLabel("Daily summary time").fill("08:30");
  await admin.getByLabel("Time zone").fill("Europe/Berlin");
  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("Settings saved.")).toBeVisible();
  const schedule = admin.getByRole("group", { name: "Reviewer notifications" });
  await schedule.screenshot({
    path: testInfo.outputPath("review-notification-settings-desktop.png"),
  });
  await admin.context().close();
  await expect
    .poll(async () => {
      await drain();
      return prisma.notification.count({ where: notices });
    })
    .toBe(1);
  const notice = await prisma.notification.findFirstOrThrow({
    where: notices,
    include: { recipients: true },
  });
  expect(notice.title).toBe("An urgent support conversation needs attention");
  expect(notice.body).toBeNull();
  expect(notice.recipients.map(({ userId }) => userId)).toEqual([reviewer.userId]);
  const link = NotificationResourceSchema.parse(notice.resource).url!;
  const phone = await openAs(browser, reviewer, { width: 390, height: 844 });
  await phone.goto(link);
  await expect(phone.getByRole("heading", { name: ticket.title })).toBeVisible();
  await phone.goto(`${queue}/notices/queue`);
  await expect(
    phone.getByRole("heading", { name: "Customer support daily summary" })
  ).toBeVisible();
  await expect(phone.getByRole("heading", { name: "New or reopened (1)" })).toBeVisible();
  await phone.screenshot({ path: testInfo.outputPath("review-notification-summary-phone.png") });
  expect(
    (await h.call(h.agent.auth, "PUT", `${queue}/settings`, { ...settings, reviewerUserIds: [] }))
      .status
  ).toBe(200);
  await phone.goto(link);
  await expect(phone.getByRole("alert")).toHaveText(
    "This support notice is no longer available to you."
  );
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.screenshot({ path: testInfo.outputPath("review-notification-revoked-phone.png") });
  await phone.context().close();
});
