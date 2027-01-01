import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PrismaAuditAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { NOTIFICATION_EVENTS, type ReviewNotificationBroadcastRequest } from "@corely/contracts";
import type { OutboxPort } from "@corely/kernel";
import { ListWorkspaceMembersUseCase } from "../../workspaces";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { NotificationIntentHandler } from "../../background/runtime/modules/notifications/handlers/notification-intent.handler";
import { NotificationBroadcastUseCase } from "../application/use-cases/notification-broadcast.usecase";
import { PublishNotificationUseCase } from "../application/use-cases/publish-notification.usecase";
import { PrismaNotificationBroadcastRepository } from "../infrastructure/prisma-notification-broadcast.repository";
import { PrismaNotificationRepository } from "../infrastructure/prisma-notification.repository";

const url = process.env.NOTIFICATIONS_TEST_DATABASE_URL;
const enabled =
  !!url && /^postgres(?:ql)?:\/\/[^/]+\/notifications_test_[a-z0-9_]+(?:\?.*)?$/.test(url);

describe.skipIf(!enabled)("Notification broadcasts (PostgreSQL)", () => {
  const tenantId = randomUUID();
  const [workspaceId, otherWorkspaceId] = [randomUUID(), randomUUID()];
  const [owner, lena, ben, disabled, outsider] = Array.from({ length: 5 }, () => randomUUID());
  const ctx = (userId = owner, workspace = workspaceId) => ({
    tenantId,
    workspaceId: workspace,
    userId,
  });
  const message = (
    overrides: Partial<ReviewNotificationBroadcastRequest> = {}
  ): ReviewNotificationBroadcastRequest => ({
    title: "Office closed on Friday",
    body: "We reopen on Monday at 9:00.",
    audience: { kind: "ALL" },
    ...overrides,
  });

  let prisma: PrismaService;
  let inbox: PrismaNotificationRepository;
  let broadcasts: NotificationBroadcastUseCase;
  let now: Date;
  let failOutbox = false;

  const intents = () =>
    prisma.outboxEvent.findMany({ where: { tenantId, eventType: NOTIFICATION_EVENTS.INTENT } });
  const deliver = async () => {
    const handler = new NotificationIntentHandler(new PublishNotificationUseCase(inbox));
    for (const event of await intents()) {
      await handler.handle({
        id: event.id,
        tenantId,
        eventType: event.eventType,
        payload: JSON.parse(event.payloadJson),
      });
    }
  };
  const inboxOf = (userId: string) =>
    inbox.list({ tenantId, workspaceId, userId, status: "all", page: 1, pageSize: 20 });

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.tenant.create({ data: { id: tenantId, name: "Broadcast", slug: tenantId } });
    await prisma.user.createMany({
      data: [owner, lena, ben, disabled, outsider].map((id) => ({
        id,
        email: `${id}@example.test`,
        passwordHash: "test",
      })),
    });
    const legalEntityId = randomUUID();
    await prisma.legalEntity.create({
      data: {
        id: legalEntityId,
        tenantId,
        kind: "COMPANY",
        legalName: "B",
        countryCode: "DE",
        currency: "EUR",
      },
    });
    await prisma.workspace.createMany({
      data: [workspaceId, otherWorkspaceId].map((id) => ({
        id,
        tenantId,
        legalEntityId,
        name: id,
      })),
    });
    const member = (
      userId: string,
      workspace: string,
      status: "ACTIVE" | "DISABLED" = "ACTIVE"
    ) => ({
      workspaceId: workspace,
      userId,
      role: userId === owner ? ("OWNER" as const) : ("MEMBER" as const),
      status,
    });
    await prisma.workspaceMembership.createMany({
      data: [
        member(owner, workspaceId),
        member(lena, workspaceId),
        member(ben, workspaceId),
        member(disabled, workspaceId, "DISABLED"),
        member(owner, otherWorkspaceId),
        member(outsider, otherWorkspaceId),
      ],
    });
    inbox = new PrismaNotificationRepository(prisma);
    const databaseOutbox = new PrismaOutboxAdapter(prisma);
    const outbox: OutboxPort = {
      enqueue: async (event, tx) => {
        await databaseOutbox.enqueue(event, tx);
        if (failOutbox) {
          throw new Error("Synthetic outbox failure");
        }
      },
    };
    broadcasts = new NotificationBroadcastUseCase(
      new PrismaNotificationBroadcastRepository(prisma),
      new ListWorkspaceMembersUseCase(new PrismaWorkspaceRepository(prisma)),
      new PrismaUnitOfWork(prisma),
      outbox,
      new PrismaAuditAdapter(prisma),
      { now: () => now }
    );
  });

  beforeEach(async () => {
    now = new Date("2027-01-01T10:00:00.000Z");
    failOutbox = false;
    await prisma.notificationBroadcast.deleteMany({ where: { tenantId } });
    await prisma.notification.deleteMany({ where: { tenantId } });
    await prisma.outboxEvent.deleteMany({ where: { tenantId } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
  });

  afterAll(async () => {
    if (!prisma) {
      return;
    }
    await prisma.notificationBroadcast.deleteMany({ where: { tenantId } });
    await prisma.notification.deleteMany({ where: { tenantId } });
    await prisma.outboxEvent.deleteMany({ where: { tenantId } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.workspace.deleteMany({ where: { tenantId } });
    await prisma.legalEntity.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.user.deleteMany({
      where: { id: { in: [owner, lena, ben, disabled, outsider] } },
    });
    await prisma.$disconnect();
  });

  it("delivers a reviewed message to every active member of the workspace", async () => {
    const review = await broadcasts.review(message({ destination: "APPS" }), ctx());
    expect(review).toMatchObject({ recipientCount: 3, expiresAt: "2027-01-01T10:15:00.000Z" });
    expect(await intents()).toHaveLength(0);
    expect((await broadcasts.list({ page: 1, pageSize: 20 }, ctx())).items).toEqual([]);

    const sent = await broadcasts.send(review.id, ctx());
    expect(sent).toMatchObject({ status: "SENDING", recipientCount: 3, deliveredCount: 0 });

    await deliver();
    await deliver();
    for (const userId of [owner, lena, ben]) {
      const { items } = await inboxOf(userId);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        title: "Office closed on Friday",
        readAt: null,
        resource: { url: "/apps" },
      });
    }
    for (const userId of [disabled, outsider]) {
      expect((await inboxOf(userId)).items).toEqual([]);
    }
    const history = await broadcasts.list({ page: 1, pageSize: 20 }, ctx());
    expect(history.items).toEqual([
      expect.objectContaining({ id: review.id, status: "DELIVERED", deliveredCount: 3 }),
    ]);
    expect(
      await prisma.auditLog.count({ where: { tenantId, action: "notifications.broadcast.sent" } })
    ).toBe(1);
  });

  it("queues one message when the same review is sent twice at once", async () => {
    const { id } = await broadcasts.review(
      message({ audience: { kind: "SELECTED", userIds: [lena] } }),
      ctx()
    );
    const results = await Promise.all([broadcasts.send(id, ctx()), broadcasts.send(id, ctx())]);
    expect(results.map((result) => result.id)).toEqual([id, id]);
    expect(await intents()).toHaveLength(1);
    await deliver();
    expect((await inboxOf(lena)).items).toHaveLength(1);
    expect((await inboxOf(ben)).items).toEqual([]);
  });

  it("keeps the review sendable when queueing fails", async () => {
    const { id } = await broadcasts.review(message(), ctx());
    failOutbox = true;
    await expect(broadcasts.send(id, ctx())).rejects.toThrow("Synthetic outbox failure");
    expect(await intents()).toHaveLength(0);
    failOutbox = false;
    await expect(broadcasts.send(id, ctx())).resolves.toMatchObject({ id });
  });

  it("rejects an expired review and one that belongs to another person or workspace", async () => {
    const { id } = await broadcasts.review(message(), ctx());
    await expect(broadcasts.send(id, ctx(lena))).rejects.toMatchObject({ status: 409 });
    await expect(broadcasts.send(id, ctx(owner, otherWorkspaceId))).rejects.toMatchObject({
      status: 409,
    });
    now = new Date("2027-01-01T10:15:00.000Z");
    await expect(broadcasts.send(id, ctx())).rejects.toMatchObject({ status: 409 });
    expect(await intents()).toHaveLength(0);
    await broadcasts.review(message(), ctx());
    expect(await prisma.notificationBroadcast.findUnique({ where: { id } })).toBeNull();
  });

  it("only accepts active members of the same workspace", async () => {
    for (const userId of [disabled, outsider]) {
      await expect(
        broadcasts.review(
          message({ audience: { kind: "SELECTED", userIds: [lena, userId] } }),
          ctx()
        )
      ).rejects.toMatchObject({ status: 400 });
    }
    await expect(broadcasts.review(message(), ctx(outsider))).rejects.toMatchObject({
      status: 403,
    });
    await expect(broadcasts.review(message(), { tenantId, userId: owner })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("keeps send history inside its workspace", async () => {
    const { id } = await broadcasts.review(message(), ctx());
    await broadcasts.send(id, ctx());
    const other = await broadcasts.list({ page: 1, pageSize: 20 }, ctx(owner, otherWorkspaceId));
    expect(other.items).toEqual([]);
  });
});
