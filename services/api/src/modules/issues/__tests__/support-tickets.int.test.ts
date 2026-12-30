import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EnvService, envSchema } from "@corely/config";
import {
  PrismaAuditAdapter,
  PrismaExtEntityLinkAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import {
  CUSTOMER_SUPPORT_REVIEW_CHANGED,
  CustomerSupportPermissions,
  CustomerSupportDigestEvent,
  CustomerSupportNoticeBackfillEvent,
  CustomerSupportNoticeRefreshEvent,
  NotificationResourceSchema,
  CustomerSupportResponseDueEvent,
  SupportEmailIntakeRequestedEvent,
  SUPPORT_EMAIL_REPLY_REQUESTED,
  SupportAttachmentCleanupEvent,
  SupportResponseDueEvent,
} from "@corely/contracts";
import type { RawBodyRequest } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { Request } from "express";
import type { ProcedureDocuments } from "../../documents/public";
import { ProceduresUseCase } from "../../knowledge/application/procedures.usecase";
import { ExtProcedureRepository } from "../../knowledge/infrastructure/ext-procedure-repository.adapter";
import { PrismaDocumentRepoAdapter } from "../../documents/infrastructure/prisma/prisma-document-repo.adapter";
import { PrivateEmailOriginalsAdapter } from "../../documents/infrastructure/prisma/private-email-originals.adapter";
import { SupportTicketDocumentsAdapter } from "../../documents/infrastructure/prisma/support-ticket-documents.adapter";
import { CustomerSupportAccessService } from "../application/support/customer-support-access.service";
import { CustomerSupportUseCase } from "../application/support/customer-support.usecase";
import { CustomerChannelConversations } from "../application/support/customer-channel-conversations";
import { MobileSupportSessions } from "../application/support/mobile-support-sessions";
import { MobileSupportController } from "../http/mobile-support.controller";
import { configureMobileSupportTransport } from "../http/mobile-support-transport";
import { mountMobileSupportReference } from "../testkit/mobile-support-reference";
import { PrismaCustomerChannelLock } from "../infrastructure/support-channel/prisma-customer-channel-lock";
import { SupportAttachmentsUseCase } from "../application/support/support-attachments.usecase";
import { PrismaIssueAttachmentRepositoryAdapter } from "../infrastructure/prisma/prisma-issue-attachment-repository.adapter";
import { PrismaIssueCommentRepositoryAdapter } from "../infrastructure/prisma/prisma-issue-comment-repository.adapter";
import { PrismaIssueRepositoryAdapter } from "../infrastructure/prisma/prisma-issue-repository.adapter";
import { PrismaSupportTicketRepositoryAdapter } from "../infrastructure/prisma/prisma-support-ticket-repository.adapter";
import { SupportAccessService } from "../application/support/support-access.service";
import { SupportDeskUseCase } from "../application/support/support-desk.usecase";
import { SupportLinksService } from "../application/support/support-links.service";
import { SupportMessagesUseCase } from "../application/support/support-messages.usecase";
import { SupportSettingsStore } from "../application/support/support-settings.store";
import { SupportTicketsUseCase } from "../application/support/support-tickets.usecase";
import { SupportEmailInbox } from "../application/support-email/support-email-inbox";
import { SupportEmailRouting } from "../application/support-email/support-email-routing";
import type { SupportEmailPayload } from "../application/support-email/support-email-inbox.port";
import { SupportEmailWebhookController } from "../http/support-email-webhook.controller";
import { PrismaSupportEmailInbox } from "../infrastructure/support-email/prisma-support-email-inbox";
import { PrismaSupportEmailStore } from "../infrastructure/support-email/prisma-support-email-store";
import { PrismaSupportEmailReplyStore } from "../infrastructure/support-email/prisma-support-email-reply-store";
import { CustomerSupportReviews } from "../application/support-email/customer-support-reviews";
import { CustomerSupportInsightsService } from "../application/support-email/customer-support-insights";
import { CustomerSupportNotifications } from "../application/support-email/customer-support-notifications";
import { CustomerSupportNoticeSchedule } from "../application/support/customer-support-notice-schedule";
import { PrismaCustomerNoticeState } from "../infrastructure/support-email/prisma-customer-notice-state";
import { PrismaNotificationRepository } from "../../notifications/infrastructure/prisma-notification.repository";
import { PublishNotificationUseCase } from "../../notifications/public/publish-notification";
import { SupportEmailReplies } from "../application/support-email/support-email-replies";
import type { SupportEmailReplyProvider } from "../application/support-email/support-email-reply.port";

const databaseUrl = process.env.HELPDESK_TEST_DATABASE_URL;
const OWN = ["helpdesk.own.read", "helpdesk.own.submit"];
const AGENT = [...OWN, "helpdesk.queue.manage"];

describe.skipIf(!databaseUrl)("helpdesk tickets on isolated PostgreSQL", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (
      !["localhost", "127.0.0.1", "::1"].includes(url.hostname) ||
      !/^\/helpdesk_test_[a-z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error("Expected a disposable local helpdesk_test_* database");
    }
    if (process.env.OUTBOX_DISPATCH_DRIVER === "cloudtasks") {
      throw new Error("Disable external outbox dispatch for this suite");
    }
    const oldUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url.toString();
    try {
      prisma = new PrismaService();
    } finally {
      if (oldUrl) process.env.DATABASE_URL = oldUrl;
      else delete process.env.DATABASE_URL;
    }
    await prisma.$connect();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  function build(now = () => new Date(), helpdeskEnabled = () => true) {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const users = {
      employee: randomUUID(),
      other: randomUUID(),
      agentA: randomUUID(),
      agentB: randomUUID(),
      customerOperator: randomUUID(),
    };
    const grants = new Map([
      [users.employee, OWN],
      [users.other, OWN],
      [users.agentA, AGENT],
      [users.agentB, AGENT],
      [users.customerOperator, Object.values(CustomerSupportPermissions)],
    ]);
    const permissions = {
      execute: async (ctx: { userId?: string }) => ({
        permissions: { allowAll: false, allowed: grants.get(ctx.userId ?? "") ?? [], denied: [] },
      }),
    } as never;
    const access = new SupportAccessService(permissions, {
      getTenantEntitlement: async () => ({ isAppEnabled: helpdeskEnabled }),
    } as never);
    const repo = new PrismaSupportTicketRepositoryAdapter(prisma);
    const uow = new PrismaUnitOfWork(prisma);
    const audit = new PrismaAuditAdapter(prisma);
    const clock = { now };
    const settings = new SupportSettingsStore(new PrismaExtKvAdapter(prisma));
    const links = new SupportLinksService(new PrismaExtEntityLinkAdapter(prisma), {
      task: { canRead: async (id) => /^task-\d+$/.test(id) },
    });
    const published: Array<{ dedupeKey: string; recipientUserIds: string[] }> = [];
    const tickets = new SupportTicketsUseCase(
      access,
      repo,
      new PrismaIssueAttachmentRepositoryAdapter(prisma),
      uow,
      audit,
      new PrismaOutboxAdapter(prisma),
      clock,
      settings,
      links,
      { publish: async (intent) => void published.push(intent as (typeof published)[number]) }
    );
    const messages = new SupportMessagesUseCase(access, tickets, repo, uow, audit, clock, {
      detailPublished: async () => {
        throw new Error("Knowledge is not configured in this fixture");
      },
    });
    let rejectLinkAudit = false;
    const desk = new SupportDeskUseCase(
      access,
      tickets,
      links,
      settings,
      repo,
      uow,
      {
        log: async (entry, tx) => {
          if (rejectLinkAudit) throw new Error("Audit unavailable");
          return audit.log(entry, tx);
        },
      },
      clock
    );
    const objects = new Map<string, Buffer>();
    const storage = {
      provider: () => "gcs",
      bucket: () => "helpdesk-test",
      putObject: async ({ objectKey, bytes }: { objectKey: string; bytes: Buffer }) =>
        void objects.set(objectKey, bytes),
      createSignedDownloadUrl: async ({ objectKey }: { objectKey: string }) => ({
        url: `https://files.invalid/${objectKey}`,
      }),
      deleteObjectsByPrefix: async ({ prefix }: { prefix: string }) => {
        for (const key of objects.keys()) {
          if (key.startsWith(prefix)) objects.delete(key);
        }
      },
    };
    const files = new SupportTicketDocumentsAdapter(
      new PrivateEmailOriginalsAdapter(
        prisma,
        storage as never,
        { STORAGE_KEY_PREFIX: "test" } as never
      )
    );
    const attachments = new PrismaIssueAttachmentRepositoryAdapter(prisma);
    const outbox = new PrismaOutboxAdapter(prisma);
    const noticeState = new PrismaCustomerNoticeState(prisma);
    const notificationRepo = new PrismaNotificationRepository(prisma);
    const notificationPublisher = new PublishNotificationUseCase(notificationRepo);
    const noticeSchedule = new CustomerSupportNoticeSchedule(
      noticeState,
      new PrismaExtKvAdapter(prisma),
      outbox,
      clock,
      notificationPublisher
    );
    const customers = new CustomerSupportAccessService(
      access,
      permissions,
      {
        execute: async ({ userId }: { userId: string }) => ({ canManage: userId === users.agentA }),
      } as never,
      new PrismaExtKvAdapter(prisma),
      uow,
      audit,
      noticeSchedule
    );
    const customerTickets = new CustomerSupportUseCase(
      customers,
      repo,
      attachments,
      files,
      uow,
      audit,
      outbox,
      clock,
      { publish: async () => {} }
    );
    const images = new SupportAttachmentsUseCase(
      access,
      tickets,
      repo,
      attachments,
      files,
      uow,
      audit,
      clock,
      new PrismaOutboxAdapter(prisma)
    );
    const as = (userId: string, ws = workspaceId) => ({ tenantId, workspaceId: ws, userId });
    return {
      noticeSchedule,
      noticeState,
      notificationPublisher,
      tenantId,
      workspaceId,
      users,
      tickets,
      customerTickets,
      customers,
      grants,
      attachments,
      files,
      uow,
      images,
      messages,
      desk,
      repo,
      published,
      objects,
      audit,
      outbox,
      clock,
      as,
      rejectLinkAudit: (value: boolean) => {
        rejectLinkAudit = value;
      },
    };
  }

  it("isolates anonymous and mobile chat history, deduplicates messages and delivers only explicitly reviewed replies", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const reviewer = h.as(h.users.customerOperator);
    const settings = {
      enabled: true,
      websiteChatEnabled: true,
      websiteChatSiteId: "synthetic-booking-site",
      replyProposalsEnabled: true,
      reviewerUserIds: [reviewer.userId],
      responseTargetHours: 8,
    };
    const channels = new CustomerChannelConversations(
      h.customers,
      h.customerTickets,
      h.repo,
      new PrismaExtKvAdapter(prisma),
      new PrismaCustomerChannelLock(prisma),
      h.uow,
      h.audit,
      h.clock
    );
    const visitor = {
      tenantId: h.tenantId,
      workspaceId: h.workspaceId,
      channel: "WEB_CHAT" as const,
      siteId: settings.websiteChatSiteId,
      subjectId: randomUUID(),
    };
    expect(await channels.available(visitor)).toBe(false);
    await h.customers.updateSettings(settings, admin);
    expect(await channels.available(visitor)).toBe(true);
    expect(await channels.available({ ...visitor, siteId: "different-site" })).toBe(false);
    expect(
      await channels.matchesWebsiteSite({ ...visitor, workspaceId: randomUUID() }, visitor.siteId)
    ).toBe(false);
    const first = {
      idempotencyKey: randomUUID(),
      body: "Synthetic question about my booking",
      screenshot: { contentType: "image/png", base64: "iVBORw0KGgo=" },
    };
    const [started, replay] = await Promise.all([
      channels.start(visitor, first),
      channels.start(visitor, first),
    ]);
    const id = started.thread.id;
    expect(replay).toEqual(started);
    expect(started.messages).toHaveLength(1);
    const screenshotId = started.messages[0].screenshotId!;
    expect(await channels.attachment(visitor, id, screenshotId)).toHaveProperty("url");
    for (const other of [
      { ...visitor, subjectId: randomUUID() },
      { ...visitor, workspaceId: randomUUID() },
      { ...visitor, channel: "MOBILE" as const },
    ]) {
      await expect(channels.read(other, id, {})).rejects.toMatchObject({ status: 404 });
      await expect(channels.attachment(other, id, screenshotId)).rejects.toMatchObject({
        status: 404,
      });
      expect((await channels.list(other, {})).threads).toEqual([]);
    }
    await expect(
      channels.start(visitor, { ...first, body: "Different synthetic question" })
    ).rejects.toMatchObject({ status: 409 });
    const next = { idempotencyKey: randomUUID(), body: "Additional synthetic details" };
    await Promise.all([channels.followUp(visitor, id, next), channels.followUp(visitor, id, next)]);
    const page = await channels.read(visitor, id, { limit: 1 });
    expect(page.nextAfter).toBe(1);
    const remainder = await channels.read(visitor, id, { after: page.nextAfter! });
    expect(remainder.messages.map(({ body }) => body)).toEqual([next.body]);
    const quarantine = await channels.followUp(visitor, id, {
      idempotencyKey: randomUUID(),
      body: "https://one.invalid https://two.invalid https://three.invalid https://four.invalid",
      screenshot: first.screenshot,
    });
    const moderated = quarantine.messages.at(-1)!;
    expect(moderated).toMatchObject({ state: "PENDING_REVIEW", body: "", screenshotId: null });
    expect(quarantine.thread.version).toBe(remainder.thread.version);
    expect(await channels.reviewAnchor(visitor, id)).toEqual({
      appliedMessages: 2,
      acceptedReplies: 0,
    });
    await expect(channels.attachment(visitor, id, moderated.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(channels.operatorRead(id, {}, h.as(h.users.employee))).rejects.toMatchObject({
      status: 403,
    });
    const answer = {
      body: "Synthetic reply",
      idempotencyKey: randomUUID(),
      version: quarantine.thread.version,
    };
    await channels.moderate(id, moderated.id, "release", quarantine.thread.version, reviewer);
    expect(await channels.reviewAnchor(visitor, id)).toEqual({
      appliedMessages: 3,
      acceptedReplies: 0,
    });
    expect(await channels.attachment(visitor, id, moderated.id)).toHaveProperty("url");
    await expect(channels.operatorReply(id, answer, reviewer)).rejects.toMatchObject({
      status: 409,
    });
    const delayedBody = "https://a.invalid https://b.invalid https://c.invalid https://d.invalid";
    const updated = await channels.followUp(visitor, id, {
      idempotencyKey: randomUUID(),
      body: delayedBody,
      screenshot: first.screenshot,
    });
    const delayed = updated.messages.at(-1)!;
    expect(delayed.state).toBe("PENDING_REVIEW");
    const approved = { ...answer, version: updated.thread.version };
    const [sent, sentReplay] = await Promise.all([
      channels.operatorReply(id, approved, reviewer),
      channels.operatorReply(id, approved, reviewer),
    ]);
    expect(sent).toEqual(sentReplay);
    expect((await channels.read(visitor, id, {})).messages.at(-1)).toMatchObject({
      direction: "OUTBOUND",
      body: answer.body,
    });
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: h.tenantId, eventType: SUPPORT_EMAIL_REPLY_REQUESTED },
      })
    ).toBe(0);
    const investigate = () =>
      h.uow.withinTransaction((tx) => channels.investigationMessages(visitor, id, 1, tx));
    expect(await investigate()).toEqual([]);
    const current = await channels.read(visitor, id, {});
    await channels.moderate(id, delayed.id, "release", current.thread.version, reviewer);
    expect(await investigate()).toMatchObject([{ direction: "INBOUND", body: delayedBody }]);
    const released = await channels.read(visitor, id, {});
    expect(released.messages.at(-2)?.id).toBe(delayed.id);
    expect(released.messages.at(-1)?.direction).toBe("OUTBOUND");

    for (let count = 0; count < 2; count++) {
      await channels.followUp(visitor, id, {
        idempotencyKey: randomUUID(),
        body: delayedBody,
        screenshot: first.screenshot,
      });
    }
    const beforeLimit = await channels.read(visitor, id, {});
    const capacity = { idempotencyKey: randomUUID(), body: "Follow-up without room for an image" };
    await expect(
      channels.followUp(visitor, id, { ...capacity, screenshot: first.screenshot })
    ).rejects.toMatchObject({ status: 422 });
    expect(await channels.read(visitor, id, {})).toEqual(beforeLimit);
    const newMessage = await channels.followUp(visitor, id, capacity);
    expect(await investigate()).toMatchObject([{ direction: "INBOUND", body: capacity.body }]);
    const reviews = new CustomerSupportReviews(
      h.customers,
      {} as SupportEmailReplies,
      h.repo,
      new PrismaExtKvAdapter(prisma),
      h.uow,
      h.audit,
      h.outbox,
      h.clock,
      channels
    );
    const proposedText = "Synthetic reply from the reviewed investigation";
    const proposal = await h.uow.withinTransaction((tx) =>
      reviews.propose(
        {
          ticketId: id,
          ticketVersion: newMessage.thread.version,
          idempotencyKey: randomUUID(),
          outcome: "DRAFT",
          language: "en",
          body: proposedText,
          evidence: {
            summary: "Private synthetic evidence",
            confidence: "MEDIUM",
            missingFacts: [],
            sourceRevision: "a".repeat(40),
            investigatedAt: new Date().toISOString(),
            sources: [],
          },
        },
        { ...reviewer, agentId: "synthetic-channel-agent" },
        tx
      )
    );
    expect(
      (await channels.read(visitor, id, {})).messages.some(({ body }) => body === proposedText)
    ).toBe(false);
    await reviews.command(
      id,
      {
        action: "approve-channel",
        reviewRevision: proposal.revision,
        ticketVersion: newMessage.thread.version,
        confirmation: {
          version: newMessage.thread.version,
          idempotencyKey: randomUUID(),
          body: proposedText,
        },
      },
      reviewer
    );
    expect((await channels.read(visitor, id, {})).messages.at(-1)).toMatchObject({
      direction: "OUTBOUND",
      body: proposedText,
    });
    expect(JSON.stringify(await channels.read(visitor, id, {}))).not.toContain(
      "Private synthetic evidence"
    );
    const firstHeld = await channels.start(visitor, {
      idempotencyKey: randomUUID(),
      body: "https://one.invalid https://two.invalid https://three.invalid https://four.invalid",
    });
    const lookup = { ...visitor, kind: "CUSTOMER" as const };
    expect(await h.repo.find(lookup, firstHeld.thread.id)).toMatchObject({
      clockStartedAt: null,
      responseDueAt: null,
    });
    await channels.moderate(firstHeld.thread.id, firstHeld.messages[0].id, "release", 0, reviewer);
    expect(await h.repo.find(lookup, firstHeld.thread.id)).toMatchObject({
      clockStartedAt: expect.any(Date),
      responseDueAt: expect.any(Date),
    });
    const concurrentThread = await channels.start(visitor, {
      idempotencyKey: randomUUID(),
      body: "Can I change my booking?",
    });
    const concurrentId = concurrentThread.thread.id;
    await Promise.all([
      channels.operatorReply(
        concurrentId,
        {
          idempotencyKey: randomUUID(),
          version: concurrentThread.thread.version,
          body: "Open the booking details to see the available changes.",
        },
        reviewer
      ),
      channels.followUp(visitor, concurrentId, {
        idempotencyKey: randomUUID(),
        body: "https://one.invalid https://two.invalid https://three.invalid https://four.invalid",
      }),
    ]);
    expect((await channels.read(visitor, concurrentId, {})).messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: "PENDING_REVIEW", direction: "INBOUND" }),
        expect.objectContaining({ state: "VISIBLE", direction: "OUTBOUND" }),
      ])
    );
    expect((await channels.read(visitor, concurrentId, {})).messages).toHaveLength(3);
    await h.customers.updateSettings({ ...settings, websiteChatEnabled: false }, admin);
    expect(await channels.available(visitor)).toBe(false);
    expect((await channels.read(visitor, id, {})).messages.at(-1)?.body).toBe(proposedText);
    await expect(
      channels.followUp(visitor, id, { ...next, idempotencyKey: randomUUID() })
    ).rejects.toMatchObject({ status: 409 });
  });

  it(
    "binds signed-in mobile sessions and retries to an external identity without leaking other conversations",
    async () => {
      const h = build();
      const admin = h.as(h.users.agentA);
      const reviewer = h.as(h.users.customerOperator);
      const settings = {
        enabled: true,
        reviewerUserIds: [reviewer.userId],
        responseTargetHours: 8,
      };
      await h.customers.updateSettings(settings, admin);
      const store = new PrismaExtKvAdapter(prisma);
      const lock = new PrismaCustomerChannelLock(prisma);
      const integrationCredential = randomBytes(32).toString("base64url");
      const config = new EnvService(
        envSchema.parse({
          DATABASE_URL: databaseUrl,
          SUPPORT_MOBILE_INTEGRATION_REGISTRATION: JSON.stringify({
            id: "synthetic",
            tenantId: h.tenantId,
            workspaceId: h.workspaceId,
            keyHash: createHash("sha256").update(integrationCredential).digest("hex"),
          }),
        })
      );
      let time = Date.now();
      const sessions = new MobileSupportSessions(config, store, lock, h.uow, h.audit, {
        now: () => new Date(time),
      });
      const channels = new CustomerChannelConversations(
        h.customers,
        h.customerTickets,
        h.repo,
        store,
        lock,
        h.uow,
        h.audit,
        h.clock
      );
      const module = await Test.createTestingModule({
        controllers: [MobileSupportController],
        providers: [
          { provide: MobileSupportSessions, useValue: sessions },
          { provide: CustomerChannelConversations, useValue: channels },
        ],
      }).compile();
      const app = module.createNestApplication({ logger: false, forceCloseConnections: true });
      configureMobileSupportTransport(app);
      const referenceBundle = process.env.HELPDESK_MOBILE_REFERENCE_BUNDLE;
      let waitForReference: Promise<void> | undefined;
      if (referenceBundle) {
        const controlKey = process.env.HELPDESK_MOBILE_REFERENCE_CONTROL_KEY;
        if (new URL(databaseUrl!).pathname !== "/helpdesk_test_998" || !controlKey) {
          throw new Error(
            "The mobile reference requires the dedicated disposable database and fixture control key"
          );
        }
        const fixture = await mountMobileSupportReference(app, {
          sessions,
          credential: integrationCredential,
          bundlePath: referenceBundle,
          controlKey,
          review: ({ threadId, reply }) => channels.operatorReply(threadId, reply, reviewer),
        });
        waitForReference = fixture.done;
      }
      await app.init();
      const http = request(app.getHttpServer());
      const root = "/public/support-mobile/synthetic";
      const product = (subject: string, sessionId: string, ttl = 60 * 60_000) => ({
        subject,
        sessionId,
        signedInUntil: new Date(time + ttl).toISOString(),
      });
      const issue = (identity: ReturnType<typeof product>, key = integrationCredential) =>
        http
          .post(root + "/session")
          .auth(key, { type: "bearer" })
          .send(identity);
      try {
        const ownerIdentity = product("account-a", "product-session-a");
        await http
          .post(root + "/session")
          .auth(integrationCredential, { type: "bearer" })
          .type("form")
          .send(ownerIdentity)
          .expect(415, "");
        await http
          .post(root + "/session")
          .auth(integrationCredential, { type: "bearer" })
          .type("json")
          .send('{"synthetic":')
          .expect(400, "");
        await issue(ownerIdentity, randomBytes(32).toString("base64url")).expect(401);
        await issue({
          ...ownerIdentity,
          tenantId: "untrusted-tenant",
        } as typeof ownerIdentity).expect(400);
        const owner = await issue(ownerIdentity)
          .expect(200)
          .expect("Cache-Control", /no-store/);
        expect(Date.parse(owner.body.expiresAt)).toBe(time + 15 * 60_000);
        const other = await issue(product("account-b", "product-session-b")).expect(200);
        const question = {
          body: "Synthetic mobile question",
          idempotencyKey: randomUUID(),
          screenshot: { contentType: "image/png", base64: "iVBORw0KGgo=" },
        };
        const ownerToken: string = owner.body.accessToken;
        const otherToken: string = other.body.accessToken;
        const ownerBinding: string = owner.body.accountBinding;
        const otherBinding: string = other.body.accountBinding;
        expect(ownerBinding).not.toBe(otherBinding);
        await http.get(root + "/status").expect(401);
        await http
          .get(root + "/status")
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(200, { accepting: true });
        await http
          .get(root + "/status")
          .auth(ownerToken, { type: "bearer" })
          .expect(401);
        await http
          .post(root + "/threads")
          .auth(otherToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .send(question)
          .expect(401);
        const started = await http
          .post(root + "/threads")
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .send(question)
          .expect(200);
        const threadId: string = started.body.thread.id;
        const screenshotId: string = started.body.messages[0].screenshotId;
        const detail = `${root}/threads/${threadId}`;
        await http
          .get(detail)
          .auth(otherToken, { type: "bearer" })
          .set("x-corely-mobile-account", otherBinding)
          .expect(404);
        await http
          .get(`${detail}/attachments/${screenshotId}`)
          .auth(otherToken, { type: "bearer" })
          .set("x-corely-mobile-account", otherBinding)
          .expect(404);
        await http
          .get(`${detail}/attachments/${screenshotId}`)
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(200);
        expect(
          (
            await http
              .get(root + "/threads")
              .auth(otherToken, { type: "bearer" })
              .set("x-corely-mobile-account", otherBinding)
              .expect(200)
          ).body.threads
        ).toEqual([]);
        await http
          .post(root + "/threads")
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .send(question)
          .expect(200, started.body);
        await expect(
          channels.read(
            {
              tenantId: h.tenantId,
              workspaceId: h.workspaceId,
              channel: "WEB_CHAT",
              subjectId: (await sessions.principal("synthetic", ownerToken, ownerBinding))
                .subjectId,
            },
            threadId,
            {}
          )
        ).rejects.toMatchObject({ status: 404 });
        const answer = {
          body: "Synthetic approved response",
          version: started.body.thread.version,
          idempotencyKey: randomUUID(),
        };
        await expect(
          channels.operatorReply(threadId, answer, h.as(h.users.employee))
        ).rejects.toMatchObject({ status: 403 });
        await channels.operatorReply(threadId, answer, reviewer);
        const afterReply = await http
          .get(detail)
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(200);
        expect(afterReply.body.messages.at(-1)).toMatchObject({
          direction: "OUTBOUND",
          body: answer.body,
        });
        const follow = { body: "Synthetic offline follow-up", idempotencyKey: randomUUID() };
        const followed = await http
          .post(detail + "/messages")
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .send(follow)
          .expect(200);
        await http
          .post(detail + "/messages")
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .send(follow)
          .expect(200, followed.body);
        expect(
          followed.body.messages.filter(({ body }: { body: string }) => body === follow.body)
        ).toHaveLength(1);
        const renewed = await issue(ownerIdentity).expect(200);
        expect(renewed.body.accountBinding).toBe(ownerBinding);
        await http
          .get(detail)
          .auth(ownerToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(401);
        await http
          .get(detail)
          .auth(renewed.body.accessToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(200);
        await http
          .post(root + "/revoke")
          .auth(integrationCredential, { type: "bearer" })
          .send({
            subject: ownerIdentity.subject,
            sessionId: ownerIdentity.sessionId,
          })
          .expect(204);
        await http
          .get(detail)
          .auth(renewed.body.accessToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(401);
        await issue(ownerIdentity).expect(401);
        const short = await issue(product("account-a", "product-session-c", 30_000)).expect(200);
        expect(short.body.accountBinding).toBe(ownerBinding);
        expect(Date.parse(short.body.expiresAt)).toBe(time + 30_000);
        time += 30_000;
        await http
          .get(detail)
          .auth(short.body.accessToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(401);
        const otherSession = await issue(product("account-a", "product-session-d")).expect(200);
        await h.customers.updateSettings({ ...settings, enabled: false }, admin);
        await http
          .get(root + "/status")
          .auth(otherSession.body.accessToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(200, { accepting: false });
        await http
          .get(detail)
          .auth(otherSession.body.accessToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(200);
        await http
          .delete(root + "/session")
          .auth(otherSession.body.accessToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(204);
        await http
          .get(detail)
          .auth(otherSession.body.accessToken, { type: "bearer" })
          .set("x-corely-mobile-account", ownerBinding)
          .expect(401);
        if (waitForReference) {
          await h.customers.updateSettings(settings, admin);
          time = Date.now();
          await app.listen(55999, "127.0.0.1");
          console.info(
            "Synthetic mobile support reference ready at http://127.0.0.1:55999/fixture/"
          );
          await waitForReference;
        }
      } finally {
        await app.close();
      }
    },
    process.env.HELPDESK_MOBILE_REFERENCE_BUNDLE ? 900_000 : 30_000
  );

  it("keeps reviewed support insights private and publishes only current workspace knowledge", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const reviewer = h.as(h.users.customerOperator);
    const observer = h.as(h.users.agentB);
    const knowledgeManager = h.as(h.users.employee);
    h.grants.set(knowledgeManager.userId, []);
    h.grants.set(observer.userId, [CustomerSupportPermissions.manage]);
    const customerSettings = {
      enabled: true,
      reviewerUserIds: [reviewer.userId],
      responseTargetHours: 8,
      replyProposalsEnabled: true,
    };
    await h.customers.updateSettings(customerSettings, admin);
    const email = await emailFixture(h, admin);
    const kv = new PrismaExtKvAdapter(prisma);
    const store = new PrismaSupportEmailReplyStore(prisma);
    const provider: SupportEmailReplyProvider = {
      identity: {
        tenantId: h.tenantId,
        workspaceId: h.workspaceId,
        from: "support@example.invalid",
        replyTo: "support@example.invalid",
      },
      dispatchEnabled: true,
      sendEmail: vi.fn(async () => ({ provider: "resend", providerMessageId: "unexpected-send" })),
      lookup: vi.fn(async () => null),
    };
    const replies = new SupportEmailReplies(
      store,
      provider,
      h.repo,
      h.uow,
      h.outbox,
      h.audit,
      h.clock,
      h.customers,
      email.inbox,
      email.routing
    );
    const reviews = new CustomerSupportReviews(
      h.customers,
      replies,
      h.repo,
      kv,
      h.uow,
      h.audit,
      h.outbox,
      h.clock
    );
    const procedureRepo = new ExtProcedureRepository(prisma, kv);
    const knowledge = new ProceduresUseCase(
      procedureRepo,
      {} as ProcedureDocuments,
      {
        execute: async ({ userId }) => ({
          permissions: {
            allowed:
              userId === reviewer.userId || userId === knowledgeManager.userId
                ? ["knowledge.read", "knowledge.manage"]
                : ["knowledge.read"],
            denied: [],
            allowAll: false,
          },
        }),
      },
      { isAppEnabled: async () => true },
      { findById: async () => null },
      h.audit,
      h.outbox
    );
    const service = new CustomerSupportInsightsService(
      h.customers,
      reviews,
      email.inbox,
      h.repo,
      store,
      knowledge,
      kv,
      h.uow,
      h.audit
    );
    service.onModuleInit();
    expect(await service.list(reviewer)).toEqual({
      enabled: false,
      limited: false,
      topics: [],
      articles: [],
    });
    await expect(service.updateSettings({ enabled: true }, reviewer)).rejects.toMatchObject({
      status: 403,
    });
    await service.updateSettings({ enabled: true }, admin);
    const customer = { name: "佐藤葵", email: "customer@example.invalid" };

    async function approved(delivered: boolean, language: "en" | "vi" = "en") {
      const emailId = randomUUID();
      const message = `<${emailId}@example.invalid>`;
      email.inbound.set(emailId, {
        ...testEmail(message),
        from: customer,
        body: "Synthetic private input: QUOTED-RECORD-100",
      });
      await email.deliver(emailId);
      await email.process(emailId);
      const receipt = await prisma.supportEmailReceipt.findUniqueOrThrow({
        where: { providerEmailId: emailId },
      });
      const ticketId = receipt.ticketId!;
      const body =
        language === "vi"
          ? "Vui lòng kiểm tra đặt chỗ trong lịch."
          : `Hi ${customer.name}, open the booking schedule. Customer account reference QUOTED-RECORD-100.`;
      await h.uow.withinTransaction((tx) =>
        reviews.propose(
          {
            ticketId,
            ticketVersion: 0,
            idempotencyKey: randomUUID(),
            outcome: "DRAFT",
            body,
            language,
            evidence: {
              summary: "Synthetic private source evidence",
              sourceRevision: "abcdef12",
              confidence: "HIGH",
              investigatedAt: h.clock.now().toISOString(),
              sources: [{ path: "private/source.ts", line: 42 }],
              missingFacts: [],
            },
          },
          { ...reviewer, agentId: "fixture-agent" },
          tx
        )
      );
      const { addressing } = await replies.list(ticketId, reviewer);
      const approved = await reviews.command(
        ticketId,
        {
          action: "approve",
          ticketVersion: 0,
          reviewRevision: 1,
          confirmation: { ...addressing, body, version: 0, idempotencyKey: randomUUID() },
        },
        reviewer
      );
      if (delivered) {
        await h.uow.withinTransaction(async (tx) => {
          const scope = { ...reviewer, ticketId };
          const queued = await store.get(scope, approved.replyId!, tx);
          expect(queued?.status).toBe("PENDING");
          await store.save(
            scope,
            {
              ...queued!,
              status: "SENT",
              deliveredAt: h.clock.now().toISOString(),
              providerId: randomUUID(),
            },
            tx
          );
        });
      }
      return { ticketId, message, reviewRevision: approved.review.revision };
    }

    const first = await approved(true);
    const second = await approved(true, "vi");
    const pending = await approved(false);
    await expect(service.list(observer)).rejects.toMatchObject({ status: 403 });
    await expect(service.list(h.as(reviewer.userId, randomUUID()))).rejects.toMatchObject({
      status: 403,
    });
    const report = await service.list(reviewer);
    expect(report.articles).toHaveLength(2);
    expect(report.articles).not.toContainEqual(
      expect.objectContaining({ ticketId: pending.ticketId })
    );
    expect(report.topics).toEqual([expect.objectContaining({ topic: "BOOKING", count: 2 })]);
    expect(JSON.stringify(report)).not.toMatch(/佐藤葵|private\/source|QUOTE|example\.invalid/i);
    const engineering = await service.engineering("BOOKING", reviewer);
    expect(engineering.description).toContain("2 reviewed support conversations");
    expect(JSON.stringify(engineering)).not.toMatch(
      /佐藤葵|private\/source|QUOTE|example\.invalid|HD-/i
    );

    const draft = await service.createKnowledge(first.ticketId, first.reviewRevision, reviewer);
    const duplicate = await service.createKnowledge(first.ticketId, first.reviewRevision, reviewer);
    expect(duplicate.id).toBe(draft.id);
    expect(draft).toMatchObject({
      requiresSupportApproval: true,
      published: null,
      draft: { title: "Bookings and schedules" },
    });
    expect(JSON.stringify(draft)).not.toMatch(/佐藤葵|private\/source|QUOTE|example\.invalid/i);
    await expect(knowledge.detailPublished(draft.id, observer)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      knowledge.command("publish", draft.id, { revision: draft.revision }, randomUUID(), reviewer)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      knowledge.command(
        "edit",
        draft.id,
        {
          ...draft.draft,
          revision: draft.revision,
          content: { kind: "page", text: "customer@example.invalid" },
        },
        randomUUID(),
        reviewer
      )
    ).rejects.toMatchObject({ status: 400 });
    const unsafeFields = {
      title: `Booking help for ${customer.name}`,
      reviewDate: draft.draft!.reviewDate,
      content: { kind: "page" as const, text: `予約は${customer.name}にご確認ください。` },
    };
    for (const fields of [
      { ...unsafeFields, title: "Booking help" },
      { ...unsafeFields, content: { kind: "page", text: "Check the schedule." } },
    ]) {
      await expect(
        knowledge.command(
          "edit",
          draft.id,
          { ...fields, revision: draft.revision },
          randomUUID(),
          reviewer
        )
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(await knowledge.detail(draft.id, reviewer)).toEqual(draft);

    // Older builds stored names in ordinary draft fields. Preserve them for authorized cleanup.
    await procedureRepo.transaction(reviewer, async (tx) => {
      const current = await procedureRepo.get(reviewer, draft.id, tx);
      if (!current) throw new Error("Missing knowledge fixture");
      await procedureRepo.save(reviewer, { ...current, draft: unsafeFields }, tx);
    });
    expect((await knowledge.list(knowledgeManager)).items).not.toContainEqual(
      expect.objectContaining({ id: draft.id })
    );
    await expect(knowledge.detail(draft.id, knowledgeManager)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      knowledge.command(
        "archive",
        draft.id,
        { revision: draft.revision },
        randomUUID(),
        knowledgeManager
      )
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      knowledge.command(
        "edit",
        draft.id,
        { ...draft.draft, revision: draft.revision },
        randomUUID(),
        knowledgeManager
      )
    ).rejects.toMatchObject({ status: 403 });
    expect((await knowledge.detail(draft.id, reviewer)).draft).toEqual(unsafeFields);
    await expect(
      service.publishKnowledge(draft.id, draft.revision, randomUUID(), reviewer)
    ).rejects.toMatchObject({ status: 400 });
    const revised = await knowledge.command(
      "edit",
      draft.id,
      {
        ...draft.draft,
        revision: draft.revision,
        content: { kind: "page", text: "The schedule update applies from 2026-04-15." },
      },
      randomUUID(),
      reviewer
    );
    const publicationKey = randomUUID();
    const publication = await service.publishKnowledge(
      draft.id,
      revised.revision,
      publicationKey,
      reviewer
    );
    expect(publication.published).toBeTruthy();
    expect(await knowledge.detail(draft.id, knowledgeManager)).toMatchObject({
      draft: null,
      published: publication.published,
    });
    expect(await knowledge.detailPublished(draft.id, observer)).not.toHaveProperty(
      "requiresSupportApproval"
    );

    const staleDraft = await service.createKnowledge(
      second.ticketId,
      second.reviewRevision,
      reviewer
    );
    for (const original of [first.message, second.message]) {
      const followup = randomUUID();
      email.inbound.set(followup, {
        ...testEmail(`<${followup}@example.invalid>`),
        from: customer,
        references: [original],
        referenced: true,
      });
      await email.deliver(followup);
      await email.process(followup);
    }
    await expect(
      service.publishKnowledge(staleDraft.id, staleDraft.revision, randomUUID(), reviewer)
    ).rejects.toMatchObject({ status: 409 });
    expect((await service.list(reviewer)).topics).toHaveLength(0);
    await service.updateSettings({ enabled: false }, admin);
    expect((await service.list(reviewer)).enabled).toBe(false);
    expect(
      await service.publishKnowledge(draft.id, revised.revision, publicationKey, reviewer)
    ).toEqual(publication);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: h.tenantId, eventType: "knowledge.procedure.publish" },
      })
    ).toBe(1);
    h.grants.set(reviewer.userId, [CustomerSupportPermissions.manage]);
    await expect(
      service.publishKnowledge(draft.id, revised.revision, publicationKey, reviewer)
    ).rejects.toMatchObject({ status: 403 });
    expect(await knowledge.detailPublished(draft.id, observer)).toMatchObject({ id: draft.id });
    expect(provider.sendEmail).not.toHaveBeenCalled();
    expect(provider.lookup).not.toHaveBeenCalled();
  });

  function noticeFixture(
    h: ReturnType<typeof build>,
    email?: Awaited<ReturnType<typeof emailFixture>>
  ) {
    const reviewer = h.as(h.users.customerOperator);
    const admin = h.as(h.users.agentA);
    const kv = new PrismaExtKvAdapter(prisma);
    const replies = email
      ? new SupportEmailReplies(
          new PrismaSupportEmailReplyStore(prisma),
          {} as SupportEmailReplyProvider,
          h.repo,
          h.uow,
          h.outbox,
          h.audit,
          h.clock,
          h.customers,
          email.inbox,
          email.routing
        )
      : ({} as SupportEmailReplies);
    const reviews = new CustomerSupportReviews(
      h.customers,
      replies,
      h.repo,
      kv,
      h.uow,
      h.audit,
      h.outbox,
      h.clock
    );
    const notices = new CustomerSupportNotifications(
      h.customers,
      h.noticeSchedule,
      reviews,
      h.notificationPublisher,
      h.repo,
      h.noticeState,
      h.uow,
      h.clock
    );
    const settings = {
      enabled: true,
      reviewerUserIds: [reviewer.userId],
      responseTargetHours: 1,
      replyProposalsEnabled: true,
      notifications: { enabled: true, digestTime: "09:00", timeZone: "UTC" },
    };
    const jobs = (eventType: string) =>
      prisma.outboxEvent.findMany({ where: { tenantId: h.tenantId, eventType } });
    return { admin, reviewer, kv, reviews, notices, settings, jobs };
  }

  it("keeps one alert after saved edits and starts a distinct notice only after regeneration", async () => {
    const time = new Date("2026-03-30T08:00:00Z");
    const h = build(() => time);
    const email = await emailFixture(h, h.as(h.users.agentA));
    const { admin, reviewer, kv, reviews, notices, settings, jobs } = noticeFixture(h, email);
    await h.customers.updateSettings(settings, admin);
    const emailId = randomUUID();
    email.inbound.set(emailId, {
      ...testEmail(`<${emailId}@example.invalid>`),
      sentAt: time.toISOString(),
    });
    await email.deliver(emailId);
    await email.process(emailId);
    const { ticketId } = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: emailId },
    });
    const submit = (ticketVersion = 0) =>
      h.uow.withinTransaction((tx) =>
        reviews.propose(
          {
            ticketId,
            ticketVersion,
            outcome: "DRAFT",
            body: "Synthetic answer",
            language: "en",
            idempotencyKey: randomUUID(),
            evidence: {
              summary: "Synthetic private evidence",
              confidence: "HIGH",
              missingFacts: [],
              sourceRevision: "abcdef12",
              investigatedAt: time.toISOString(),
              sources: [{ path: "test/schedule.ts", line: 42 }],
            },
          },
          { ...reviewer, agentId: "fixture-agent" },
          tx
        )
      );
    const generated = await submit();
    const originalJob = (await jobs(CUSTOMER_SUPPORT_REVIEW_CHANGED))[0];
    const edit = {
      action: "edit",
      ticketVersion: 0,
      reviewRevision: generated.revision,
      body: "Saved edit",
    };
    const edited = await reviews.command(ticketId!, edit, reviewer);
    await kv.delete({
      tenantId: h.tenantId,
      moduleId: "issues",
      scope: `workspace:${h.workspaceId}:helpdesk:review:${ticketId}`,
      key: "proposal-generation",
    });
    const ordinary = { workspaceId: h.workspaceId, ticketId };
    await notices.refreshTicket(h.tenantId, ordinary);
    const payload = JSON.parse(originalJob.payloadJson);
    await Promise.all([notices.changed(h.tenantId, payload), notices.changed(h.tenantId, payload)]);
    const unread = () =>
      prisma.notificationRecipient.findMany({
        where: {
          tenantId: h.tenantId,
          readAt: null,
          notification: { type: "helpdesk.customer.review" },
        },
        include: { notification: true },
      });
    const first = await unread();
    expect(first).toHaveLength(1);
    const stableLink = `review:${ticketId}:${generated.revision}`;
    expect(NotificationResourceSchema.parse(first[0].notification.resource).url).toContain(
      encodeURIComponent(stableLink)
    );
    const addedNote = await h.customerTickets.addNote(
      ticketId!,
      {
        body: "Synthetic private note",
        version: 0,
        idempotencyKey: randomUUID(),
      },
      reviewer
    );
    await notices.refreshTicket(h.tenantId, ordinary);
    expect((await unread()).map(({ id }) => id)).toEqual([first[0].id]);
    expect(await notices.landing(stableLink, reviewer)).toEqual({ ticketId });
    expect(await notices.landing("queue", reviewer)).toMatchObject({
      groups: { ready: { count: 1, ticketIds: [ticketId] } },
    });
    const nextEdit = await reviews.command(
      ticketId!,
      {
        ...edit,
        ticketVersion: addedNote.ticket.version,
        reviewRevision: edited.review.revision,
        body: "Another saved edit",
      },
      reviewer
    );
    expect((await reviews.view(ticketId!, reviewer)).review).not.toHaveProperty("proposalRevision");
    expect(await reviews.workState(reviewer, ticketId!)).not.toHaveProperty("proposalRevision");
    await notices.refreshTicket(h.tenantId, ordinary);
    await notices.changed(h.tenantId, payload);
    expect((await unread()).map(({ id }) => id)).toEqual([first[0].id]);
    expect(await notices.landing(stableLink, reviewer)).toEqual({ ticketId });
    await reviews.command(
      ticketId!,
      {
        action: "return",
        reviewRevision: nextEdit.review.revision,
        ticketVersion: addedNote.ticket.version,
        instructions: "Verify the guide",
      },
      reviewer
    );
    const replacement = await submit(addedNote.ticket.version);
    await notices.changed(h.tenantId, payload);
    expect(await unread()).toHaveLength(0);
    await expect(notices.landing(stableLink, reviewer)).rejects.toMatchObject({ status: 404 });
    const replacementPayload = (await jobs(CUSTOMER_SUPPORT_REVIEW_CHANGED))
      .map(({ payloadJson }) => JSON.parse(payloadJson))
      .find(({ reviewRevision }) => reviewRevision === replacement.revision);
    await notices.changed(h.tenantId, replacementPayload);
    await notices.changed(h.tenantId, payload);
    expect(await unread()).toHaveLength(1);
    expect(await notices.landing(`review:${ticketId}:${replacement.revision}`, reviewer)).toEqual({
      ticketId,
    });
    const followup = randomUUID();
    email.inbound.set(followup, {
      ...testEmail(`<${followup}@example.invalid>`),
      sentAt: time.toISOString(),
      referenced: true,
      references: [`<${emailId}@example.invalid>`],
    });
    await email.deliver(followup);
    await email.process(followup);
    await notices.refreshTicket(h.tenantId, ordinary);
    expect(await unread()).toHaveLength(0);
    await expect(
      notices.landing(`review:${ticketId}:${replacement.revision}`, reviewer)
    ).rejects.toMatchObject({ status: 404 });
  });

  it("delivers late and next-day digests and rearms a terminal schedule through workspace settings", async () => {
    let time = new Date("2026-03-30T08:00:00Z");
    const h = build(() => time);
    const { admin, reviewer, notices, settings, jobs } = noticeFixture(h);
    await h.customers.updateSettings(settings, admin);
    await h.customerTickets.log(
      {
        title: "Synthetic question",
        description: "Synthetic details",
        contact: { email: "customer@example.invalid" },
        idempotencyKey: randomUUID(),
      },
      reviewer
    );
    const current = async () => ({
      workspaceId: h.workspaceId,
      ...(await h.uow.withinTransaction((tx) => h.noticeSchedule.current(admin, tx))),
    });
    const first = await current();
    time = new Date("2026-03-30T20:30:00Z");
    await Promise.all([notices.digest(h.tenantId, first), notices.digest(h.tenantId, first)]);
    const second = await current();
    expect(second.dueAt).toBe("2026-03-31T09:00:00.000Z");
    time = new Date(second.dueAt!);
    await notices.digest(h.tenantId, second);
    const digests = () =>
      prisma.notification.findMany({
        where: { tenantId: h.tenantId, type: "helpdesk.customer.digest" },
        orderBy: { createdAt: "asc" },
      });
    expect((await digests()).map(({ dedupeKey }) => dedupeKey)).toEqual([
      "helpdesk-customer-notice:digest:2026-03-30",
      "helpdesk-customer-notice:digest:2026-03-31",
    ]);
    const failed = await current();
    const failedEvent = (await jobs(CustomerSupportDigestEvent)).find(
      ({ payloadJson }) => JSON.parse(payloadJson).id === failed.id
    )!;
    await prisma.outboxEvent.update({ where: { id: failedEvent.id }, data: { status: "FAILED" } });
    await h.customers.updateSettings(
      { ...settings, notifications: { ...settings.notifications, enabled: false } },
      admin
    );
    await h.customers.updateSettings(settings, admin);
    const recovered = await current();
    expect(recovered.id).not.toBe(failed.id);
    expect(recovered.dueAt).toBe(failed.dueAt);
    time = new Date(recovered.dueAt!);
    await notices.digest(h.tenantId, failed);
    expect(await digests()).toHaveLength(2);
    await notices.digest(h.tenantId, recovered);
    expect(await digests()).toHaveLength(3);
  });

  it("preserves the next digest when tenant Helpdesk is disabled at delivery time", async () => {
    let time = new Date("2026-03-30T08:00:00Z");
    let helpdeskEnabled = true;
    const h = build(
      () => time,
      () => helpdeskEnabled
    );
    const { admin, reviewer, notices, settings } = noticeFixture(h);
    await h.customers.updateSettings(settings, admin);
    await h.customerTickets.log(
      {
        title: "Synthetic question",
        description: "Synthetic details",
        contact: { email: "customer@example.invalid" },
        idempotencyKey: randomUUID(),
      },
      reviewer
    );
    const current = async () => ({
      workspaceId: h.workspaceId,
      ...(await h.uow.withinTransaction((tx) => h.noticeSchedule.current(admin, tx))),
    });
    const digestCount = () =>
      prisma.notification.count({
        where: { tenantId: h.tenantId, type: "helpdesk.customer.digest" },
      });

    helpdeskEnabled = false;
    const first = await current();
    time = new Date(first.dueAt!);
    await notices.digest(h.tenantId, first);
    expect(await digestCount()).toBe(0);
    const next = await current();
    expect(next.dueAt).toBe("2026-03-31T09:00:00.000Z");

    helpdeskEnabled = true;
    time = new Date(next.dueAt!);
    await notices.digest(h.tenantId, next);
    expect(await digestCount()).toBe(1);
  });

  it("reconciles an unanswered response when notifications resume or a reviewer is replaced", async () => {
    let time = new Date("2026-03-30T08:00:00Z");
    const h = build(() => time);
    const { admin, reviewer, notices, settings, jobs } = noticeFixture(h);
    const replacement = h.as(h.users.agentB);
    h.grants.set(replacement.userId, Object.values(CustomerSupportPermissions));
    const paused = { ...settings, notifications: { ...settings.notifications, enabled: false } };
    await h.customers.updateSettings(paused, admin);
    const manual = await h.customerTickets.log(
      {
        title: "Synthetic question",
        description: "Synthetic details",
        contact: { email: "customer@example.invalid" },
        idempotencyKey: randomUUID(),
      },
      reviewer
    );
    const target = { workspaceId: h.workspaceId, ticketId: manual.ticket.id };
    time = new Date("2026-03-30T09:05:00Z");
    await notices.refreshTicket(h.tenantId, target);
    const recipients = () =>
      prisma.notificationRecipient.findMany({
        where: {
          tenantId: h.tenantId,
          readAt: null,
          notification: { type: "helpdesk.customer.response" },
        },
      });
    expect(await recipients()).toHaveLength(0);
    const alreadyScheduled = new Set(
      (await jobs(CustomerSupportNoticeBackfillEvent)).map(({ id }) => id)
    );
    const runBackfill = async () => {
      const before = new Set((await jobs(CustomerSupportNoticeRefreshEvent)).map(({ id }) => id));
      const scheduled = (await jobs(CustomerSupportNoticeBackfillEvent)).find(
        ({ id }) => !alreadyScheduled.has(id)
      )!;
      alreadyScheduled.add(scheduled.id);
      const payload = JSON.parse(scheduled.payloadJson);
      await Promise.all([
        notices.backfill(h.tenantId, payload),
        notices.backfill(h.tenantId, payload),
      ]);
      const refresh = (await jobs(CustomerSupportNoticeRefreshEvent)).filter(
        ({ id }) => !before.has(id)
      );
      expect(refresh.map(({ payloadJson }) => JSON.parse(payloadJson))).toEqual([
        { ...target, restoreReviewers: true },
      ]);
      const replay = JSON.parse(refresh[0].payloadJson);
      await notices.refreshTicket(h.tenantId, replay);
      return replay;
    };
    await h.customers.updateSettings(settings, admin);
    await runBackfill();
    expect((await recipients()).map(({ userId }) => userId)).toEqual([reviewer.userId]);
    await h.customers.updateSettings(paused, admin);
    expect(await recipients()).toHaveLength(0);
    await h.customers.updateSettings(settings, admin);
    await runBackfill();
    expect((await recipients()).map(({ userId }) => userId)).toEqual([reviewer.userId]);
    await h.customers.updateSettings({ ...settings, reviewerUserIds: [replacement.userId] }, admin);
    await runBackfill();
    const [remaining] = await recipients();
    expect(remaining.userId).toBe(replacement.userId);
    await prisma.notificationRecipient.update({
      where: { id: remaining.id },
      data: { readAt: time },
    });
    time = new Date("2026-03-30T09:10:00Z");
    await h.customers.updateSettings(
      { ...settings, reviewerUserIds: [reviewer.userId, replacement.userId] },
      admin
    );
    const replay = await runBackfill();
    const [restored] = await recipients();
    expect(restored).toMatchObject({
      userId: reviewer.userId,
      notificationId: remaining.notificationId,
    });
    await prisma.notificationRecipient.update({
      where: { id: restored.id },
      data: { readAt: time },
    });
    await notices.refreshTicket(h.tenantId, replay);
    expect(await recipients()).toHaveLength(0);
  });

  it("deduplicates private proposal notices and clock-driven summaries, marks obsolete alerts, and denies a revoked link", async () => {
    let time = new Date("2026-03-28T07:00:00Z");
    const h = build(() => time);
    const admin = h.as(h.users.agentA);
    const reviewer = h.as(h.users.customerOperator);
    const backup = h.as(h.users.agentB);
    h.grants.set(backup.userId, Object.values(CustomerSupportPermissions));
    const settings = {
      enabled: true,
      reviewerUserIds: [reviewer.userId, backup.userId],
      responseTargetHours: 1,
      replyProposalsEnabled: true,
      notifications: { enabled: true, digestTime: "09:00", timeZone: "Europe/Berlin" },
    };
    await h.customers.updateSettings(settings, admin);
    const manual = await h.customerTickets.log(
      {
        title: "Synthetic private title",
        description: "Synthetic private body",
        contact: { email: "secret@example.invalid" },
        idempotencyKey: randomUUID(),
      },
      reviewer
    );
    const ticketId = manual.ticket.id;
    // A verified integration thread carries evidence that must remain private to reviewers.
    const email = await emailFixture(h, admin);
    const { reviews, notices } = noticeFixture(h, email);
    const emailId = randomUUID();
    email.inbound.set(emailId, {
      ...testEmail(`<${emailId}@example.invalid>`),
      sentAt: time.toISOString(),
    });
    await email.deliver(emailId);
    await email.process(emailId);
    const row = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: emailId },
    });
    const emailTicketId = row.ticketId!;
    await h.uow.withinTransaction((tx) =>
      reviews.propose(
        {
          outcome: "NEEDS_INVESTIGATION",
          ticketId: emailTicketId,
          ticketVersion: 0,
          idempotencyKey: randomUUID(),
          reason: "Synthetic confidential reason",
          evidence: {
            summary: "Synthetic private evidence",
            confidence: "LOW",
            missingFacts: [],
            sourceRevision: "abcdef12",
            investigatedAt: time.toISOString(),
            sources: [{ path: "private/source.ts", line: 42 }],
          },
        },
        { ...reviewer, agentId: "fixture-agent" },
        tx
      )
    );
    const reviewJob = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: h.tenantId, eventType: CUSTOMER_SUPPORT_REVIEW_CHANGED },
    });
    const reviewPayload: unknown = JSON.parse(reviewJob.payloadJson);
    await Promise.all([
      notices.changed(h.tenantId, reviewPayload),
      notices.changed(h.tenantId, reviewPayload),
    ]);
    const reviewNotice = await prisma.notification.findMany({
      where: { tenantId: h.tenantId, type: "helpdesk.customer.review" },
      include: { recipients: true },
    });
    expect(reviewNotice).toHaveLength(1);
    expect(reviewNotice[0].recipients.map(({ userId }) => userId).sort()).toEqual(
      [reviewer.userId, backup.userId].sort()
    );
    expect(JSON.stringify(reviewNotice)).not.toMatch(
      /Synthetic private evidence|private\/source|confidential reason|example\.invalid/
    );
    expect(await notices.landing(emailTicketId, reviewer)).toEqual({ ticketId: emailTicketId });

    await h.customers.updateSettings({ ...settings, reviewerUserIds: [backup.userId] }, admin);
    await expect(notices.landing(emailTicketId, reviewer)).rejects.toMatchObject({ status: 403 });
    time = new Date("2026-03-28T08:01:00Z");
    await notices.refreshTicket(h.tenantId, { workspaceId: h.workspaceId, ticketId });
    const digestJob = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: h.tenantId, eventType: CustomerSupportDigestEvent },
    });
    const digestPayload: unknown = JSON.parse(digestJob.payloadJson);
    await Promise.all([
      notices.digest(h.tenantId, digestPayload),
      notices.digest(h.tenantId, digestPayload),
    ]);
    const summaries = await prisma.notification.findMany({
      where: { tenantId: h.tenantId, type: "helpdesk.customer.digest" },
      include: { recipients: true },
    });
    expect(summaries).toHaveLength(1);
    expect(summaries[0].body).toContain("Further investigation: 1");
    expect(summaries[0].body).toContain("Overdue responses: 2");
    expect(summaries[0].recipients.map(({ userId }) => userId)).toEqual([backup.userId]);
    expect(await notices.landing("queue", backup)).toMatchObject({
      ticketId: null,
      groups: { investigation: { count: 1, ticketIds: [emailTicketId] }, overdue: { count: 2 } },
    });
    expect(
      await prisma.notificationRecipient.findFirstOrThrow({
        where: { notificationId: reviewNotice[0].id, userId: reviewer.userId },
      })
    ).toMatchObject({ readAt: expect.any(Date) });
    await h.customers.updateSettings(
      {
        ...settings,
        reviewerUserIds: [backup.userId],
        notifications: { enabled: true, digestTime: "08:05", timeZone: "UTC" },
      },
      admin
    );
    const updatedSchedule = await h.uow.withinTransaction((tx) =>
      h.noticeSchedule.current(admin, tx)
    );
    time = new Date("2026-03-28T08:06:00Z");
    await notices.digest(h.tenantId, { workspaceId: h.workspaceId, ...updatedSchedule });
    expect(
      await prisma.notification.count({
        where: { tenantId: h.tenantId, type: "helpdesk.customer.digest" },
      })
    ).toBe(1);
    await h.customers.updateSettings(
      {
        ...settings,
        reviewerUserIds: [backup.userId],
        notifications: { ...settings.notifications, enabled: false },
      },
      admin
    );
    await notices.digest(h.tenantId, digestPayload);
    expect(
      await prisma.notificationRecipient.count({ where: { tenantId: h.tenantId, readAt: null } })
    ).toBe(0);
    expect(
      (await h.customerTickets.detail(ticketId, backup)).ticket.queue.responseTarget?.state
    ).toBe("OVERDUE");
  });

  it("persists one receipt, retries a missing screenshot, and applies a verified follow-up once", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const operator = h.as(h.users.customerOperator);
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [operator.userId], responseTargetHours: 8 },
      admin
    );
    const fixture = await emailFixture(h, admin);
    const original = randomUUID();
    const attachmentId = randomUUID();
    fixture.inbound.set(original, {
      ...testEmail("<original@mail.example.invalid>"),
      attachments: [
        {
          id: attachmentId,
          filename: "screen.png",
          contentType: "image/png",
          size: 12,
          inline: false,
        },
      ],
    });

    await expect(fixture.deliver(original, fixture.address, false)).rejects.toMatchObject({
      status: 401,
    });
    expect(await prisma.supportEmailReceipt.count({ where: { providerEmailId: original } })).toBe(
      0
    );
    await Promise.all([fixture.deliver(original), fixture.deliver(original)]);
    const first = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: original },
    });
    expect(first).toMatchObject({ status: "PENDING", ticketId: null });
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: h.tenantId, eventType: SupportEmailIntakeRequestedEvent },
      })
    ).toBe(1);
    await fixture.process(original);
    const failure = (await fixture.inbox.review({}, operator)).items[0];
    expect(failure).toMatchObject({ status: "FAILED", reason: "ATTACHMENT_UNAVAILABLE" });
    fixture.screenshots.set(
      attachmentId,
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
    );
    await fixture.inbox.reviewAction(
      failure.id,
      { revision: failure.revision, action: "retry" },
      operator
    );
    await fixture.process(original);
    const accepted = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: original },
    });
    expect(accepted.status).toBe("APPLIED");
    const ticketId = accepted.ticketId!;
    let detail = await h.customerTickets.detail(ticketId, operator);
    expect(detail.ticket).toMatchObject({
      title: "Email without a subject",
      description: "Xin chào, tôi cần trợ giúp.",
      contact: { email: "customer@example.invalid" },
      createdAt: testEmail("").sentAt,
    });
    expect(detail.attachments).toHaveLength(1);
    await expect(
      h.customerTickets.download(ticketId, detail.attachments[0].id, operator)
    ).resolves.toHaveProperty("url");
    await h.customerTickets.command(
      ticketId,
      { action: "status", status: "RESOLVED", version: detail.ticket.version },
      operator
    );
    detail = await h.customerTickets.detail(ticketId, operator);
    await h.uow.withinTransaction(async (tx) => {
      expect(
        await fixture.inbox.registerOutboundReference(
          { tenantId: h.tenantId, workspaceId: h.workspaceId },
          ticketId,
          "<sent-reference@mail.example.invalid>",
          tx
        )
      ).toBe(true);
    });
    const reply = randomUUID();
    fixture.inbound.set(reply, {
      ...testEmail("<reply@mail.example.invalid>"),
      references: ["<sent-reference@mail.example.invalid>"],
      referenced: true,
      body: "Cảm ơn, lỗi vẫn còn.",
    });
    await fixture.deliver(reply);
    await Promise.all([fixture.process(reply), fixture.process(reply)]);
    await fixture.deliver(reply);
    expect(await h.customerTickets.detail(ticketId, operator)).toMatchObject({
      ticket: { version: detail.ticket.version + 1, status: "REOPENED" },
    });
    expect((await fixture.inbox.conversation(ticketId, operator)).messages).toHaveLength(2);
    expect(
      await fixture.inbox.getReplyContext(
        { tenantId: h.tenantId, workspaceId: h.workspaceId },
        ticketId
      )
    ).toMatchObject({
      to: "customer@example.invalid",
      messageId: "<reply@mail.example.invalid>",
    });
  });

  it("targets a delayed receipt that was applied after a more recently received message", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const reviewer = h.as(h.users.customerOperator);
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [reviewer.userId], responseTargetHours: 8 },
      admin
    );
    const fixture = await emailFixture(h, admin);
    const initial = randomUUID();
    const initialReference = "<initial@example.invalid>";
    fixture.inbound.set(initial, testEmail(initialReference));
    await fixture.deliver(initial);
    await fixture.process(initial);
    const first = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: initial },
    });

    const delayed = randomUUID();
    const later = randomUUID();
    await fixture.deliver(delayed);
    await fixture.process(delayed);
    const failed = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: delayed },
    });
    expect(failed.status).toBe("FAILED");
    const followUp = (messageId: string, subject: string) => ({
      ...testEmail(messageId),
      subject,
      referenced: true,
      references: [initialReference],
    });
    fixture.inbound.set(later, followUp("<later@example.invalid>", "Later arrival"));
    await fixture.deliver(later);
    await fixture.process(later);
    fixture.inbound.set(delayed, followUp("<delayed@example.invalid>", "Recovered message"));
    await fixture.inbox.reviewAction(
      failed.id,
      { action: "retry", revision: failed.revision },
      reviewer
    );
    await fixture.process(delayed);

    const ticketId = first.ticketId!;
    const scope = { tenantId: h.tenantId, workspaceId: h.workspaceId };
    const conversation = await fixture.inbox.conversation(ticketId, reviewer);
    expect(conversation.messages.map(({ subject }) => subject).slice(-2)).toEqual([
      "Recovered message",
      "Later arrival",
    ]);
    expect(await fixture.inbox.getReplyContext(scope, ticketId)).toMatchObject({
      subject: "Recovered message",
      messageId: "<delayed@example.invalid>",
    });
  });

  it("requires a fresh reviewer decision to process text and available screenshots after attachment failure", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const operator = h.as(h.users.customerOperator);
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [operator.userId], responseTargetHours: 8 },
      admin
    );
    const fixture = await emailFixture(h, admin);
    const original = randomUUID();
    const availableId = randomUUID();
    const excerpt = "ế".repeat(1199);
    const description = excerpt + "🙂" + "界".repeat(2798);
    const body = description + "🙂 Phần tiếp theo.";
    fixture.inbound.set(original, {
      ...testEmail("<attachments@mail.example.invalid>"),
      body,
      attachments: [randomUUID(), availableId].map((id) => ({
        id,
        filename: "screen.png",
        contentType: "image/png",
        size: 12,
        inline: false,
      })),
    });
    fixture.screenshots.set(
      availableId,
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
    );
    await fixture.deliver(original);
    const pending = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: original },
    });
    const action = "continue-without-unavailable-attachments";
    await expect(
      fixture.inbox.reviewAction(pending.id, { revision: pending.revision, action }, operator)
    ).rejects.toMatchObject({ status: 409 });
    await fixture.process(original);
    const failure = (await fixture.inbox.review({}, operator)).items.find(
      ({ id }) => id === pending.id
    )!;
    expect(failure).toMatchObject({
      status: "FAILED",
      reason: "ATTACHMENT_UNAVAILABLE",
      message: { excerpt },
    });
    await expect(
      fixture.inbox.reviewAction(failure.id, { revision: failure.revision, action }, admin)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      fixture.inbox.reviewAction(failure.id, { revision: pending.revision, action }, operator)
    ).rejects.toMatchObject({ status: 409 });
    await fixture.inbox.reviewAction(failure.id, { revision: failure.revision, action }, operator);
    await Promise.all([fixture.process(original), fixture.process(original)]);
    const applied = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: original },
    });
    expect(applied).toMatchObject({ status: "APPLIED", reason: "ATTACHMENT_SKIPPED" });
    const detail = await h.customerTickets.detail(applied.ticketId!, operator);
    expect(detail.ticket.description).toBe(description);
    expect(detail.attachments).toHaveLength(1);
    const conversation = await fixture.inbox.conversation(applied.ticketId!, operator);
    expect(conversation.messages).toEqual([
      expect.objectContaining({ body, attachmentWarning: true }),
    ]);
  });

  it("keeps quarantine private and preserves pinned work when a receiving address rotates", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const operator = h.as(h.users.customerOperator);
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [operator.userId], responseTargetHours: 8 },
      admin
    );
    const fixture = await emailFixture(h, admin);
    const pending = randomUUID();
    fixture.inbound.set(pending, {
      ...testEmail("<spoofed@mail.example.invalid>"),
      senderVerified: false,
      quarantineReason: "SENDER_UNVERIFIED",
      referenced: true,
      references: ["<foreign-thread@mail.example.invalid>"],
    });
    await fixture.deliver(pending);
    await fixture.routing.update(admin, { action: "pause", expectedRevision: 1 });
    await fixture.process(pending);
    let item = (await fixture.inbox.review({}, operator)).items[0];
    expect(item).toMatchObject({ status: "PAUSED" });
    await fixture.routing.update(admin, { action: "enable", expectedRevision: 2 });
    const replacement = await fixture.routing.update(admin, {
      action: "rotate",
      expectedRevision: 3,
    });
    expect(replacement.address).not.toBe(fixture.address);
    const rejected = randomUUID();
    await fixture.deliver(rejected);
    expect(await prisma.supportEmailReceipt.count({ where: { providerEmailId: rejected } })).toBe(
      0
    );
    await fixture.inbox.reviewAction(
      item.id,
      { revision: item.revision, action: "retry" },
      operator
    );
    await fixture.process(pending);
    item = (await fixture.inbox.review({}, operator)).items[0];
    expect(item).toMatchObject({ status: "QUARANTINED", reason: "SENDER_UNVERIFIED" });
    await expect(fixture.inbox.review({}, h.as(h.users.employee))).rejects.toMatchObject({
      status: 403,
    });
    expect(
      await prisma.issue.count({ where: { tenantId: h.tenantId, supportKind: "CUSTOMER" } })
    ).toBe(0);
    await fixture.inbox.reviewAction(
      item.id,
      { revision: item.revision, action: "release" },
      operator
    );
    await fixture.process(pending);
    const released = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: pending },
    });
    expect(released).toMatchObject({ status: "APPLIED", workspaceId: h.workspaceId });
    expect(
      await fixture.inbox.getReplyContext(
        { tenantId: h.tenantId, workspaceId: h.workspaceId },
        released.ticketId!
      )
    ).toBeNull();

    const otherScope = { tenantId: h.tenantId, workspaceId: randomUUID() };
    const otherAdmin = { ...otherScope, userId: h.users.agentA };
    const otherOperator = { ...otherScope, userId: operator.userId };
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [operator.userId], responseTargetHours: 8 },
      otherAdmin
    );
    const foreign = await h.customerTickets.log(
      {
        title: "Synthetic unrelated conversation",
        description: "A private question in the other workspace.",
        contact: { email: "customer@example.invalid" },
        idempotencyKey: randomUUID(),
      },
      otherOperator
    );
    await h.uow.withinTransaction(async (tx) => {
      await fixture.inbox.registerOutboundReference(
        otherScope,
        foreign.ticket.id,
        "<foreign-thread@mail.example.invalid>",
        tx
      );
    });
    const unbound = randomUUID();
    fixture.inbound.set(unbound, {
      ...testEmail("<forwarded@mail.example.invalid>"),
      referenced: true,
      references: ["<foreign-thread@mail.example.invalid>"],
    });
    await fixture.deliver(unbound, replacement.address!);
    await fixture.process(unbound);
    const unresolved = (await fixture.inbox.review({}, operator)).items.find(
      (receipt) => receipt.reason === "THREAD_UNRESOLVED"
    )!;
    expect(unresolved).toMatchObject({ status: "QUARANTINED" });
    await expect(
      fixture.inbox.reviewAction(
        unresolved.id,
        {
          revision: unresolved.revision,
          action: "dismiss",
        },
        otherOperator
      )
    ).rejects.toMatchObject({ status: 404 });
    await fixture.inbox.reviewAction(
      unresolved.id,
      { revision: unresolved.revision, action: "dismiss" },
      operator
    );
    expect(
      await prisma.supportEmailReceipt.findUniqueOrThrow({ where: { providerEmailId: unbound } })
    ).toMatchObject({ status: "DISMISSED", payload: null });
    expect((await h.customerTickets.detail(foreign.ticket.id, otherOperator)).ticket.version).toBe(
      foreign.ticket.version
    );
  });

  it("requests replay for signed mail at a current paused address and admits it once after resume", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const fixture = await emailFixture(h, admin);
    const providerId = randomUUID();
    await fixture.routing.update(admin, { action: "pause", expectedRevision: 1 });
    await expect(fixture.routing.resolveRecipients([fixture.address])).resolves.toBeNull();
    await expect(fixture.deliver(providerId)).rejects.toMatchObject({ status: 503 });
    expect(await prisma.supportEmailReceipt.count({ where: { providerEmailId: providerId } })).toBe(
      0
    );
    await fixture.routing.update(admin, { action: "enable", expectedRevision: 2 });
    await Promise.all([fixture.deliver(providerId), fixture.deliver(providerId)]);
    expect(await prisma.supportEmailReceipt.count({ where: { providerEmailId: providerId } })).toBe(
      1
    );
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: h.tenantId, eventType: SupportEmailIntakeRequestedEvent },
      })
    ).toBe(1);
  });

  it("recovers stalled pending work after a rolled-back apply and rejects stale or competing retries", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const reviewer = h.as(h.users.customerOperator);
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [reviewer.userId], responseTargetHours: 8 },
      admin
    );
    const fixture = await emailFixture(h, admin);
    const providerId = randomUUID();
    fixture.inbound.set(providerId, testEmail("<stalled@mail.example.invalid>"));
    await fixture.deliver(providerId);
    const pending = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: providerId },
    });
    const originalJob = {
      workspaceId: h.workspaceId,
      receiptId: pending.id,
      revision: pending.revision,
    };
    fixture.rejectApply(true);
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(fixture.inbox.process(h.tenantId, originalJob)).rejects.toThrow(
        "Synthetic terminal apply failure"
      );
    }
    expect(
      await prisma.issue.count({ where: { tenantId: h.tenantId, supportKind: "CUSTOMER" } })
    ).toBe(0);
    expect((await fixture.inbox.review({}, reviewer)).items[0]).toMatchObject({
      status: "PENDING",
      reason: null,
    });
    await expect(
      fixture.inbox.reviewAction(
        pending.id,
        { revision: pending.revision, action: "retry" },
        reviewer
      )
    ).rejects.toMatchObject({ status: 409 });

    await prisma.supportEmailReceipt.update({
      where: { id: pending.id },
      data: { updatedAt: new Date(Date.now() - 16 * 60_000) },
    });
    expect((await fixture.inbox.review({}, reviewer)).items[0]).toMatchObject({
      status: "PENDING",
      reason: "PROCESSING_STALLED",
    });
    const attempts = await Promise.allSettled([
      fixture.inbox.reviewAction(
        pending.id,
        { revision: pending.revision, action: "retry" },
        reviewer
      ),
      fixture.inbox.reviewAction(
        pending.id,
        { revision: pending.revision, action: "retry" },
        reviewer
      ),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await fixture.inbox.review({}, reviewer)).items[0]).toMatchObject({
      status: "PENDING",
      reason: null,
      revision: pending.revision + 1,
    });
    fixture.rejectApply(false);
    await fixture.inbox.process(h.tenantId, originalJob);
    expect(
      await prisma.issue.count({ where: { tenantId: h.tenantId, supportKind: "CUSTOMER" } })
    ).toBe(0);
    await Promise.all([fixture.process(providerId), fixture.process(providerId)]);
    expect(
      await prisma.issue.count({ where: { tenantId: h.tenantId, supportKind: "CUSTOMER" } })
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: h.tenantId, eventType: SupportEmailIntakeRequestedEvent },
      })
    ).toBe(2);
  });

  it("serializes approvals on PostgreSQL and routes a customer reply to the delivered outbound reference", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const reviewer = h.as(h.users.customerOperator);
    const scope = { tenantId: h.tenantId, workspaceId: h.workspaceId };
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [reviewer.userId], responseTargetHours: 8 },
      admin
    );
    const fixture = await emailFixture(h, admin);
    const id = randomUUID();
    fixture.inbound.set(id, testEmail(`<${id}@example.invalid>`));
    await fixture.deliver(id);
    await fixture.process(id);
    const inbound = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: id },
    });
    const ticketId = inbound.ticketId!;
    const from = "support@example.invalid";
    const provider = {
      identity: { ...scope, from, replyTo: from },
      dispatchEnabled: true,
      sendEmail: vi.fn<SupportEmailReplyProvider["sendEmail"]>(async () => ({
        provider: "resend",
        providerMessageId: "synthetic-send",
      })),
      lookup: async () => null,
    };
    const store = new PrismaSupportEmailReplyStore(prisma);
    const replies = new SupportEmailReplies(
      store,
      provider,
      h.repo,
      h.uow,
      h.outbox,
      h.audit,
      h.clock,
      h.customers,
      fixture.inbox,
      fixture.routing
    );
    const view = await replies.list(ticketId, reviewer);
    const input = {
      ...view.addressing,
      version: view.version,
      body: "Synthetic reply",
      idempotencyKey: randomUUID(),
    };
    await expect(replies.approve(ticketId, input, h.as(h.users.employee))).rejects.toMatchObject({
      status: 403,
    });
    const concurrent = await Promise.allSettled([
      replies.approve(ticketId, input, reviewer),
      replies.approve(ticketId, { ...input, idempotencyKey: randomUUID() }, reviewer),
    ]);
    expect(concurrent.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(concurrent).toContainEqual({
      status: "rejected",
      reason: expect.objectContaining({ status: 409 }),
    });
    const [reply] = await store.list({ ...scope, ticketId });
    expect(await store.get({ ...scope, workspaceId: randomUUID(), ticketId }, reply.id)).toBeNull();
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: h.tenantId, eventType: SUPPORT_EMAIL_REPLY_REQUESTED },
    });
    const command: unknown = JSON.parse(event.payloadJson);
    await Promise.all([
      replies.dispatch(h.tenantId, command),
      replies.dispatch(h.tenantId, command),
    ]);
    expect(provider.sendEmail).toHaveBeenCalledTimes(1);
    const outgoingReference = `<${randomUUID()}@example.invalid>`;
    await replies.recordProviderEvent(reply.id, {
      providerId: "synthetic-send",
      messageId: outgoingReference,
      from,
      to: [reply.to],
      status: "delivered",
    });
    expect((await replies.list(ticketId, reviewer)).replies[0]).toMatchObject({
      status: "SENT",
      body: input.body,
    });
    const second = randomUUID();
    fixture.inbound.set(second, {
      ...testEmail(`<${second}@example.invalid>`),
      references: [outgoingReference],
      referenced: true,
    });
    await fixture.deliver(second);
    await fixture.process(second);
    expect(
      await prisma.supportEmailReceipt.findUniqueOrThrow({ where: { providerEmailId: second } })
    ).toMatchObject({ ticketId, status: "APPLIED" });
  });

  it("keeps revisions private, blocks stale review and atomically approves the exact current edit", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const reviewer = h.as(h.users.customerOperator);
    const colleague = h.as(h.users.agentB);
    h.grants.set(colleague.userId, [CustomerSupportPermissions.manage]);
    const settings = {
      enabled: true,
      reviewerUserIds: [reviewer.userId],
      responseTargetHours: 8,
      notifications: { enabled: true, digestTime: "09:00", timeZone: "UTC" },
    };
    await h.customers.updateSettings(settings, admin);
    const fixture = await emailFixture(h, admin);
    const id = randomUUID();
    const originalReference = `<${id}@example.invalid>`;
    fixture.inbound.set(id, testEmail(originalReference));
    await fixture.deliver(id);
    await fixture.process(id);
    const inbound = await prisma.supportEmailReceipt.findUniqueOrThrow({
      where: { providerEmailId: id },
    });
    const ticketId = inbound.ticketId!;
    const store = new PrismaSupportEmailReplyStore(prisma);
    const provider = {
      identity: {
        tenantId: h.tenantId,
        workspaceId: h.workspaceId,
        from: "support@example.invalid",
        replyTo: "support@example.invalid",
      },
      dispatchEnabled: true,
      sendEmail: vi.fn<SupportEmailReplyProvider["sendEmail"]>(async () => ({
        provider: "resend",
        providerMessageId: "synthetic-manual-acceptance",
      })),
      lookup: async () => null,
    };
    const replies = new SupportEmailReplies(
      store,
      provider,
      h.repo,
      h.uow,
      h.outbox,
      h.audit,
      h.clock,
      h.customers,
      fixture.inbox,
      fixture.routing
    );
    const reviews = new CustomerSupportReviews(
      h.customers,
      replies,
      h.repo,
      new PrismaExtKvAdapter(prisma),
      h.uow,
      h.audit,
      h.outbox,
      h.clock
    );
    const submission = {
      outcome: "DRAFT",
      ticketId,
      ticketVersion: 0,
      idempotencyKey: randomUUID(),
      language: "vi",
      body: "Hãy chọn khoảng thời gian báo cáo.",
      evidence: {
        summary: "Synthetic evidence stays private",
        confidence: "MEDIUM",
        missingFacts: ["The selected date range"],
        sourceRevision: "abcd1234",
        investigatedAt: "2026-12-29T10:00:00Z",
        sources: [{ path: "src/report.ts", line: 42 }],
      },
    };
    const submit = (body: unknown) =>
      h.uow.withinTransaction((tx) =>
        reviews.propose(body, { ...reviewer, agentId: "synthetic-agent" }, tx)
      );
    await expect(submit(submission)).rejects.toMatchObject({ status: 403 });
    await h.customers.updateSettings({ ...settings, replyProposalsEnabled: true }, admin);
    await expect(
      submit({
        ...submission,
        evidence: { ...submission.evidence, summary: "Bearer fakecredentialthatshouldberejected" },
      })
    ).rejects.toMatchObject({ status: 400 });
    for (const recipientFields of [
      { to: "extra@example.invalid" },
      { cc: ["extra@example.invalid"] },
    ]) {
      await expect(submit({ ...submission, ...recipientFields })).rejects.toMatchObject({
        status: 400,
      });
    }
    const repeated = await Promise.all([submit(submission), submit(submission)]);
    expect(repeated[0]).toEqual(repeated[1]);
    expect(repeated[0]).toMatchObject({ revision: 1, state: "AWAITING_REVIEW" });
    const notices = new CustomerSupportNotifications(
      h.customers,
      h.noticeSchedule,
      reviews,
      h.notificationPublisher,
      h.repo,
      h.noticeState,
      h.uow,
      h.clock
    );
    const proposalJob = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: h.tenantId, eventType: CUSTOMER_SUPPORT_REVIEW_CHANGED },
    });
    await notices.changed(h.tenantId, JSON.parse(proposalJob.payloadJson));
    const notice = await prisma.notification.findFirstOrThrow({
      where: { tenantId: h.tenantId, type: "helpdesk.customer.review" },
    });
    const target = decodeURIComponent(
      NotificationResourceSchema.parse(notice.resource).url!.split("/").at(-1)!
    );
    expect(await notices.landing(target, reviewer)).toEqual({ ticketId });
    await expect(notices.landing(target, colleague)).rejects.toMatchObject({ status: 403 });
    expect((await reviews.view(ticketId, colleague)).review).toBeNull();
    await expect(reviews.view(ticketId, h.as(h.users.employee))).rejects.toMatchObject({
      status: 403,
    });
    expect((await reviews.stateFor(reviewer, [ticketId])).get(ticketId)).not.toHaveProperty(
      "proposal"
    );
    const edit = {
      action: "edit",
      reviewRevision: 1,
      ticketVersion: 0,
      body: "Kiểm tra khoảng thời gian đã chọn.",
    };
    const competing = await Promise.allSettled([
      reviews.command(ticketId, edit, reviewer),
      reviews.command(ticketId, edit, reviewer),
    ]);
    expect(competing.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(competing).toContainEqual(
      expect.objectContaining({
        status: "rejected",
        reason: expect.objectContaining({ status: 409 }),
      })
    );
    const followup = randomUUID();
    fixture.inbound.set(followup, {
      ...testEmail(`<${followup}@example.invalid>`),
      references: [originalReference],
      referenced: true,
    });
    await fixture.deliver(followup);
    await fixture.process(followup);
    expect(await reviews.view(ticketId, reviewer)).toMatchObject({
      stale: true,
      review: { proposal: { editedBody: edit.body } },
    });
    await expect(
      reviews.command(ticketId, { ...edit, reviewRevision: 2 }, reviewer)
    ).rejects.toMatchObject({ status: 409 });
    await reviews.command(
      ticketId,
      {
        action: "return",
        reviewRevision: 2,
        ticketVersion: 1,
        instructions: "Check the selected period",
        ccOverride: [],
      },
      reviewer
    );
    expect(await reviews.isCurrent(reviewer, ticketId, 1)).toBe(true);
    await submit({
      ticketId,
      evidence: submission.evidence,
      ticketVersion: 1,
      outcome: "NEEDS_INVESTIGATION",
      idempotencyKey: randomUUID(),
      reason: "The selected period is unknown",
    });
    expect(await reviews.view(ticketId, reviewer)).toMatchObject({
      stale: false,
      review: { state: "NEEDS_INVESTIGATION", ccOverride: [] },
    });
    await reviews.command(
      ticketId,
      {
        action: "return",
        reviewRevision: 4,
        ticketVersion: 1,
        instructions: "Use the revised question",
      },
      reviewer
    );
    await submit({ ...submission, ticketVersion: 1, idempotencyKey: randomUUID() });
    expect(await reviews.view(ticketId, reviewer)).toMatchObject({ review: { ccOverride: [] } });
    expect(await reviews.workState(reviewer, ticketId)).not.toHaveProperty("ccOverride");
    await prisma.issue.update({
      where: { id: ticketId },
      data: { priority: "HIGH", version: { increment: 1 } },
    });
    expect(await reviews.view(ticketId, reviewer)).toMatchObject({
      stale: false,
      ticketVersion: 2,
    });
    expect(await reviews.isCurrent(reviewer, ticketId, 2)).toBe(true);
    await expect(
      submit({ ...submission, ticketVersion: 2, idempotencyKey: randomUUID() })
    ).rejects.toMatchObject({ status: 409 });
    const manualView = await replies.list(ticketId, reviewer);
    const manual = await replies.approve(
      ticketId,
      {
        ...manualView.addressing,
        version: 2,
        body: "Synthetic manual reply",
        idempotencyKey: randomUUID(),
      },
      reviewer
    );
    const delivery = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: h.tenantId, eventType: SUPPORT_EMAIL_REPLY_REQUESTED },
    });
    await replies.dispatch(h.tenantId, JSON.parse(delivery.payloadJson));
    expect(await reviews.view(ticketId, reviewer)).toMatchObject({
      retired: true,
      stale: true,
      review: { ccOverride: [] },
    });
    await expect(
      reviews.command(ticketId, { ...edit, ticketVersion: 2, reviewRevision: 6 }, reviewer)
    ).rejects.toMatchObject({ status: 409 });
    const manualReference = `<${randomUUID()}@example.invalid>`;
    await replies.recordProviderEvent(manual.replyId, {
      providerId: "synthetic-manual-acceptance",
      messageId: manualReference,
      from: "support@example.invalid",
      to: [manualView.addressing!.to],
      status: "delivered",
    });
    provider.sendEmail.mockClear();
    const newMessage = randomUUID();
    fixture.inbound.set(newMessage, {
      ...testEmail(`<${newMessage}@example.invalid>`),
      references: [manualReference],
      referenced: true,
    });
    await fixture.deliver(newMessage);
    await fixture.process(newMessage);
    const stale = await reviews.view(ticketId, reviewer);
    const currentVersion = stale.ticketVersion;
    expect(stale).toMatchObject({ stale: true, review: { ccOverride: [] } });
    expect(stale.retired).toBeUndefined();
    await submit({ ...submission, ticketVersion: currentVersion, idempotencyKey: randomUUID() });
    expect(await reviews.view(ticketId, reviewer)).toMatchObject({
      stale: false,
      review: { ccOverride: [] },
    });
    await reviews.command(
      ticketId,
      { ...edit, ticketVersion: currentVersion, reviewRevision: 7 },
      reviewer
    );
    const { addressing } = await replies.list(ticketId, reviewer);
    expect(addressing).not.toBeNull();
    const confirmation = {
      ...addressing,
      body: edit.body,
      cc: ["reviewer-copy@example.invalid"],
      version: currentVersion,
      idempotencyKey: randomUUID(),
    };
    const approve = {
      action: "approve",
      ticketVersion: currentVersion,
      reviewRevision: 8,
      confirmation,
    };
    await expect(
      reviews.command(
        ticketId,
        { ...approve, confirmation: { ...confirmation, body: "Different body" } },
        reviewer
      )
    ).rejects.toMatchObject({ status: 409 });
    await expect(reviews.command(ticketId, approve, colleague)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      reviews.command(ticketId, { ...approve, reviewRevision: 6 }, reviewer)
    ).rejects.toMatchObject({ status: 409 });
    const approved = await reviews.command(ticketId, approve, reviewer);
    expect(await reviews.command(ticketId, approve, reviewer)).toEqual(approved);
    await expect(
      reviews.command(ticketId, { ...approve, confirmation: { ...confirmation, cc: [] } }, reviewer)
    ).rejects.toMatchObject({ status: 409 });
    expect(await reviews.view(ticketId, reviewer)).toMatchObject({
      review: { disposition: "EDITED" },
    });
    expect(
      (await store.list({ ...reviewer, ticketId })).filter(({ status }) => status === "PENDING")
    ).toEqual([
      expect.objectContaining({ body: edit.body, cc: confirmation.cc, status: "PENDING" }),
    ]);
    expect(provider.sendEmail).not.toHaveBeenCalled();
    const events = await prisma.outboxEvent.findMany({
      where: { tenantId: h.tenantId, eventType: CUSTOMER_SUPPORT_REVIEW_CHANGED },
    });
    expect(events).toHaveLength(7);
    expect(JSON.stringify(events)).not.toContain("Synthetic evidence");
    h.grants.set(reviewer.userId, [CustomerSupportPermissions.manage]);
    expect((await reviews.view(ticketId, reviewer)).review).toBeNull();
  });

  async function emailFixture(
    h: ReturnType<typeof build>,
    admin: ReturnType<ReturnType<typeof build>["as"]>
  ) {
    const key = Buffer.from("synthetic-local-989-signing-secret");
    const route = new SupportEmailRouting({
      store: new PrismaSupportEmailStore(new PrismaExtKvAdapter(prisma), prisma),
      unitOfWork: h.uow,
      audit: h.audit,
      clock: h.clock,
      available: true,
      authorizeAdmin: async (actor) => {
        expect(actor).toMatchObject(admin);
      },
      activeWorkspace: async (scope) =>
        scope.tenantId === h.tenantId && scope.workspaceId === h.workspaceId,
      appEnabled: async () => true,
    });
    const setting = await route.update(admin, { action: "enable", expectedRevision: 0 });
    const inboxStore = new PrismaSupportEmailInbox(prisma);
    const inbound = new Map<string, SupportEmailPayload>();
    const screenshots = new Map<string, Buffer>();
    let rejectApply = false;
    const inbox = new SupportEmailInbox(
      route,
      h.customers,
      h.customerTickets,
      inboxStore,
      {
        retrieve: async (id) => {
          const message = inbound.get(id);
          if (!message) throw new Error("Synthetic message unavailable");
          return message;
        },
        download: async (_, id) => {
          const bytes = screenshots.get(id);
          if (!bytes) throw new Error("Synthetic attachment unavailable");
          return bytes;
        },
      },
      h.uow,
      h.outbox,
      {
        log: async (entry, tx) => {
          if (rejectApply && entry.action === "helpdesk.customer-email.applied") {
            throw new Error("Synthetic terminal apply failure");
          }
          return h.audit.log(entry, tx);
        },
      },
      h.clock
    );
    const controller = new SupportEmailWebhookController(
      new EnvService(
        envSchema.parse({
          DATABASE_URL: databaseUrl,
          SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET: `whsec_${key.toString("base64")}`,
        })
      ),
      route,
      inbox
    );
    const address = setting.address!;
    return {
      address,
      inbox,
      inbound,
      screenshots,
      routing: route,
      rejectApply: (value: boolean) => {
        rejectApply = value;
      },
      deliver: (emailId: string, to = address, valid = true) => {
        const id = randomUUID();
        const timestamp = String(Math.floor(Date.now() / 1000));
        const payload = JSON.stringify({
          type: "email.received",
          data: {
            email_id: emailId,
            to: [to],
            attachments: [],
            subject: "",
            received_for: ["synthetic@example.invalid"],
          },
        });
        const mac = createHmac("sha256", key)
          .update(`${id}.${timestamp}.${payload}`)
          .digest("base64");
        const headers: Record<string, string> = {
          "svix-id": id,
          "svix-timestamp": timestamp,
          "svix-signature": valid ? `v1,${mac}` : "v1,invalid",
        };
        return controller.receive({
          rawBody: Buffer.from(payload),
          header: (name: string) => headers[name],
        } as RawBodyRequest<Request>);
      },
      process: async (emailId: string) => {
        const receipt = await prisma.supportEmailReceipt.findUniqueOrThrow({
          where: { providerEmailId: emailId },
        });
        await inbox.process(h.tenantId, {
          workspaceId: h.workspaceId,
          receiptId: receipt.id,
          revision: receipt.revision,
        });
      },
    };
  }

  function testEmail(messageId: string): SupportEmailPayload {
    return {
      from: { email: "customer@example.invalid" },
      sentAt: "2026-12-29T10:00:00.000Z",
      subject: "",
      body: "Xin chào, tôi cần trợ giúp.",
      senderVerified: true,
      messageId,
      references: [],
      referenced: false,
      quarantineReason: null,
      attachments: [],
    };
  }

  it("isolates customer records and attachments from IT and other workspaces", async () => {
    const h = build();
    const admin = h.as(h.users.agentA);
    const operator = h.as(h.users.customerOperator);
    const second = h.as(h.users.customerOperator, randomUUID());
    const input = {
      title: "Customer could not export a sample report",
      description: "The test export showed a blank report.",
      contact: { name: "Synthetic Contact", email: "customer@example.invalid" },
      idempotencyKey: randomUUID(),
    };
    expect(await h.customers.access(operator)).toMatchObject({ enabled: false, canManage: false });
    await expect(h.customerTickets.log(input, operator)).rejects.toMatchObject({ status: 403 });
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [h.users.customerOperator], responseTargetHours: 8 },
      admin
    );

    const it = await h.tickets.submit(
      {
        category: "SOFTWARE",
        title: input.title,
        description: "IT-only record",
        idempotencyKey: randomUUID(),
      },
      admin
    );
    const result = await h.customerTickets.log(input, operator);
    const id = result.ticket.id;
    expect(result.ticket).toMatchObject({
      kind: "CUSTOMER",
      channel: "MANUAL",
      contact: input.contact,
    });
    expect(result.ticket.queue.responseTarget?.respondedAt).toBeNull();
    expect((await h.customerTickets.log(input, operator)).ticket.id).toBe(id);
    expect(await h.customerTickets.list({ q: "sample report" }, operator)).toMatchObject({
      items: [{ id }],
      total: 1,
    });
    expect(
      (await h.tickets.list({ view: "queue", q: "sample report" }, admin)).items.map(({ id }) => id)
    ).toEqual([it.ticket.id]);
    await expect(h.tickets.detail(id, admin)).rejects.toMatchObject({ status: 404 });
    await expect(h.tickets.draftSource(id, admin)).rejects.toMatchObject({ status: 404 });
    await expect(h.customerTickets.detail(it.ticket.id, operator)).rejects.toMatchObject({
      status: 404,
    });
    const issueRepo = new PrismaIssueRepositoryAdapter(prisma);
    expect(await issueRepo.findById(h.tenantId, id, h.workspaceId)).toBeNull();
    expect(
      (await issueRepo.list(h.tenantId, { workspaceId: h.workspaceId }, { page: 1, pageSize: 20 }))
        .total
    ).toBe(0);
    expect(
      await prisma.issue.findUnique({ where: { id }, select: { reporterUserId: true } })
    ).toEqual({ reporterUserId: null });

    const owner = { tenantId: h.tenantId, workspaceId: h.workspaceId, id };
    const document = await h.files.stage(
      owner,
      {
        filename: "synthetic.png",
        contentType: "image/png",
        bytes: Buffer.alloc(12),
      },
      randomUUID()
    );
    const documentId = `support-file-private-${id}-${randomUUID()}`;
    const attachmentId = randomUUID();
    await h.uow.withinTransaction(async (tx) => {
      await h.files.register(owner, document, tx, documentId);
      await h.attachments.createMany(
        [
          {
            id: attachmentId,
            issueId: id,
            tenantId: h.tenantId,
            documentId,
            kind: "IMAGE",
            mimeType: "image/png",
            sizeBytes: 12,
            createdAt: new Date(),
          },
        ],
        tx
      );
    });
    expect(await h.customerTickets.download(id, attachmentId, operator)).toEqual({
      url: `https://files.invalid/${document.objectKey}`,
    });
    await expect(h.images.download(id, attachmentId, admin)).rejects.toMatchObject({ status: 404 });

    const secondAdmin = h.as(h.users.agentA, second.workspaceId);
    expect(await h.customers.access(second)).toMatchObject({ enabled: false });
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [], responseTargetHours: 24 },
      secondAdmin
    );
    expect((await h.customerTickets.list({ q: "sample report" }, second)).total).toBe(0);
    await expect(h.customerTickets.detail(id, second)).rejects.toMatchObject({ status: 404 });
    await expect(h.customerTickets.download(id, attachmentId, second)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      h.customerTickets.addNote(
        id,
        { version: 0, idempotencyKey: randomUUID(), body: "Blocked" },
        second
      )
    ).rejects.toMatchObject({ status: 404 });

    expect(await h.customers.canReview(operator, operator.userId)).toBe(true);
    h.grants.set(operator.userId, [CustomerSupportPermissions.review]);
    expect(await h.customers.canReview(operator, operator.userId)).toBe(false);
    await expect(h.customerTickets.list({ q: "sample report" }, operator)).rejects.toMatchObject({
      status: 403,
    });
    await expect(h.customerTickets.detail(id, operator)).rejects.toMatchObject({ status: 403 });
    await expect(h.customerTickets.download(id, attachmentId, operator)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      h.customerTickets.command(id, { version: 0, action: "priority", priority: "HIGH" }, operator)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      h.customerTickets.addNote(
        id,
        { version: 0, idempotencyKey: randomUUID(), body: "Blocked" },
        operator
      )
    ).rejects.toMatchObject({ status: 403 });

    h.grants.set(operator.userId, [CustomerSupportPermissions.manage]);
    await h.customers.updateSettings(
      { enabled: false, reviewerUserIds: [h.users.customerOperator], responseTargetHours: 8 },
      admin
    );
    await expect(h.customerTickets.list({}, operator)).rejects.toMatchObject({ status: 403 });
    expect(await prisma.issue.findUnique({ where: { id }, select: { supportKind: true } })).toEqual(
      { supportKind: "CUSTOMER" }
    );
    expect((await h.tickets.detail(it.ticket.id, admin)).ticket.description).toBe("IT-only record");
  });

  it("serializes customer commands and private notes without recording a reply", async () => {
    const h = build();
    const operator = h.as(h.users.customerOperator);
    await h.customers.updateSettings(
      { enabled: true, reviewerUserIds: [], responseTargetHours: 6 },
      h.as(h.users.agentA)
    );
    const { ticket } = await h.customerTickets.log(
      {
        title: "Question about a sample workflow",
        description: "How do I start it?",
        contact: { email: "customer@example.invalid" },
        idempotencyKey: randomUUID(),
      },
      operator
    );
    const id = ticket.id;
    const competing = await Promise.allSettled([
      h.customerTickets.command(
        id,
        { action: "status", status: "IN_PROGRESS", version: 0 },
        operator
      ),
      h.customerTickets.command(
        id,
        { action: "priority", priority: "URGENT", version: 0 },
        operator
      ),
    ]);
    expect(competing.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(competing).toContainEqual(
      expect.objectContaining({
        status: "rejected",
        reason: expect.objectContaining({ status: 409 }),
      })
    );

    const note = { version: 1, idempotencyKey: randomUUID(), body: "Private synthetic note" };
    await expect(
      h.customerTickets.addNote(id, { ...note, version: 0 }, operator)
    ).rejects.toMatchObject({ status: 409 });
    expect((await h.customerTickets.detail(id, operator)).messages).toEqual([]);
    const afterNote = await h.customerTickets.addNote(id, note, operator);
    expect(afterNote.ticket.version).toBe(2);
    expect(afterNote.messages).toEqual([
      expect.objectContaining({ visibility: "INTERNAL", body: note.body }),
    ]);
    expect(afterNote.ticket.queue.responseTarget?.respondedAt).toBeNull();
    expect((await h.customerTickets.addNote(id, note, operator)).messages).toHaveLength(1);
    expect((await h.customerTickets.list({ q: note.body }, operator)).total).toBe(0);
    const resolved = await h.customerTickets.command(
      id,
      { action: "status", status: "RESOLVED", version: 2 },
      operator
    );
    expect(resolved.ticket.queue.responseTarget).toBeNull();
    const reopened = await h.customerTickets.command(
      id,
      { action: "status", status: "REOPENED", version: 3 },
      operator
    );
    expect(reopened.ticket.queue.responseTarget).toMatchObject({
      respondedAt: null,
      state: "PENDING",
    });
    expect(
      await prisma.outboxEvent.count({
        where: {
          tenantId: h.tenantId,
          eventType: CustomerSupportResponseDueEvent,
        },
      })
    ).toBe(2);
    const records = await prisma.auditLog.findMany({
      where: { tenantId: h.tenantId, entityId: id },
    });
    expect(records).toHaveLength(5);
    expect(JSON.stringify(records)).not.toContain(note.body);
    expect(JSON.stringify(records)).not.toContain("customer@example.invalid");
  });

  it("stores tickets once, scopes them to the workspace and hides them from Issues", async () => {
    const h = build();
    const input = {
      category: "NETWORK" as const,
      title: "Office wifi is down",
      description: "Second floor, since this morning.",
      idempotencyKey: randomUUID(),
    };
    const [first, second] = await Promise.all([
      h.tickets.submit(input, h.as(h.users.employee)),
      h.tickets.submit(input, h.as(h.users.employee)),
    ]);
    const id = first.ticket.id;
    expect(second.ticket.id).toBe(id);
    expect(await prisma.issue.count({ where: { tenantId: h.tenantId } })).toBe(1);
    expect(await prisma.issueActivity.count({ where: { issueId: id } })).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: h.tenantId, eventType: SupportResponseDueEvent },
      })
    ).toBe(1);
    expect(await prisma.auditLog.count({ where: { tenantId: h.tenantId, entityId: id } })).toBe(1);

    // Another workspace and another tenant cannot read it.
    expect(await h.repo.find({ tenantId: h.tenantId, workspaceId: randomUUID() }, id)).toBeNull();
    expect(
      await h.repo.find({ tenantId: randomUUID(), workspaceId: h.workspaceId }, id)
    ).toBeNull();
    await expect(h.tickets.detail(id, h.as(h.users.other))).rejects.toMatchObject({ status: 404 });

    // Existing Issues reads never return a support ticket, in or out of its workspace.
    const issues = new PrismaIssueRepositoryAdapter(prisma);
    expect(await issues.findById(h.tenantId, id, h.workspaceId)).toBeNull();
    expect(await issues.findById(h.tenantId, id)).toBeNull();
    const listed = await issues.list(
      h.tenantId,
      { workspaceId: h.workspaceId },
      { page: 1, pageSize: 20 }
    );
    expect(listed.total).toBe(0);
  });

  it("keeps existing Issues rows and comments working with the new columns", async () => {
    const h = build();
    const issues = new PrismaIssueRepositoryAdapter(prisma);
    const now = new Date();
    const legacy = await issues.create({
      id: randomUUID(),
      tenantId: h.tenantId,
      title: "Field issue",
      status: "NEW",
      priority: "MEDIUM",
      siteType: "FIELD",
      createdAt: now,
      updatedAt: now,
    });
    const comments = new PrismaIssueCommentRepositoryAdapter(prisma);
    await comments.create({
      id: randomUUID(),
      tenantId: h.tenantId,
      issueId: legacy.id,
      body: "Operator note",
      createdByUserId: h.users.agentA,
      createdAt: now,
    });
    const row = await prisma.issueComment.findFirstOrThrow({ where: { issueId: legacy.id } });
    expect(row.visibility).toBe("INTERNAL");
    expect((await issues.findById(h.tenantId, legacy.id))?.title).toBe("Field issue");
    expect((await issues.list(h.tenantId, {}, { page: 1, pageSize: 20 })).total).toBe(1);
    // A legacy issue is not a support ticket and cannot be reached through Helpdesk.
    expect(
      await h.repo.find({ tenantId: h.tenantId, workspaceId: h.workspaceId }, legacy.id)
    ).toBeNull();
    await expect(h.tickets.detail(legacy.id, h.as(h.users.agentA))).rejects.toMatchObject({
      status: 404,
    });
  });

  it("lets exactly one of two concurrent assignments win", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "ACCESS",
        title: "Locked account",
        description: "After leave.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const assign = (agent: string) =>
      h.tickets.command(
        ticket.id,
        { action: "assign", version: 0, assigneeUserId: agent },
        h.as(agent)
      );
    const results = await Promise.allSettled([assign(h.users.agentA), assign(h.users.agentB)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(
      (result) => result.status === "rejected"
    ) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ response: { code: "Helpdesk:STALE_VERSION" } });
    const stored = await prisma.issue.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(stored.version).toBe(1);
    expect(
      await prisma.issueActivity.count({ where: { issueId: ticket.id, type: "ASSIGNED" } })
    ).toBe(1);
    expect(h.published.filter((n) => n.dedupeKey.startsWith("helpdesk.assign:"))).toHaveLength(0);
  });

  it("stores replies and notes separately and deduplicates concurrent retries", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "SOFTWARE",
        title: "License expired",
        description: "Design tool.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const reply = {
      visibility: "REPLY" as const,
      body: "Renewed, please retry.",
      idempotencyKey: randomUUID(),
    };
    await Promise.allSettled([
      h.messages.post(ticket.id, reply, h.as(h.users.agentA)),
      h.messages.post(ticket.id, reply, h.as(h.users.agentA)),
    ]);
    await h.messages.post(
      ticket.id,
      {
        visibility: "INTERNAL",
        body: "Renewal cost approved verbally.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.agentA)
    );
    expect(await prisma.issueComment.count({ where: { issueId: ticket.id } })).toBe(2);
    const mine = await h.tickets.detail(ticket.id, h.as(h.users.employee));
    expect(mine.messages.map((m) => m.body)).toEqual(["Renewed, please retry."]);
    expect((await h.tickets.detail(ticket.id, h.as(h.users.agentB))).messages).toHaveLength(2);
    const stored = await prisma.issue.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(stored.supportRespondedAt).not.toBeNull();
    // Search matches ticket text only, never a message or note.
    const search = (q: string) => h.tickets.list({ view: "queue", q }, h.as(h.users.agentA));
    expect((await search("license")).total).toBe(1);
    expect((await search("verbally")).total).toBe(0);
    expect((await search("Renewed")).total).toBe(0);
  });

  it("keeps images private to the ticket and holds the limit under concurrent uploads", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "HARDWARE",
        title: "Cracked screen",
        description: "See the photo.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const add = (idempotencyKey: string) =>
      h.images.add(
        ticket.id,
        {
          name: "screen.png",
          mediaType: "image/png",
          base64: Buffer.concat([
            Buffer.from("89504e470d0a1a0a", "hex"),
            Buffer.from(idempotencyKey),
          ]).toString("base64"),
          idempotencyKey,
        },
        h.as(h.users.employee)
      );
    const retried = randomUUID();
    await Promise.all([add(retried), add(retried)]);
    expect(await prisma.issueAttachment.count({ where: { issueId: ticket.id } })).toBe(1);

    const results = await Promise.allSettled(Array.from({ length: 7 }, () => add(randomUUID())));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(4);
    const rows = await prisma.issueAttachment.findMany({ where: { issueId: ticket.id } });
    expect(rows).toHaveLength(5);

    const files = await prisma.file.findMany({
      where: { documentId: { in: rows.map((row) => row.documentId) } },
    });
    expect(files).toHaveLength(5);
    expect(files.every((file) => !file.isPublic)).toBe(true);
    const cleanups = await prisma.outboxEvent.findMany({
      where: { tenantId: h.tenantId, eventType: SupportAttachmentCleanupEvent },
    });
    expect(cleanups.length).toBeGreaterThan(5);
    for (const cleanup of cleanups) {
      await h.images.cleanup(h.tenantId, JSON.parse(cleanup.payloadJson));
    }
    expect([...h.objects.keys()].sort()).toEqual(files.map((file) => file.objectKey).sort());
    // The generic Documents repository refuses these ids, so documents.read is no way around.
    const generic = new PrismaDocumentRepoAdapter(prisma);
    await expect(generic.findById(h.tenantId, rows[0]!.documentId)).resolves.toBeNull();

    const { url } = await h.images.download(ticket.id, rows[0]!.id, h.as(h.users.agentA));
    expect(url).toContain(`support-tickets/${ticket.id}/`);
    await expect(
      h.images.download(ticket.id, rows[0]!.id, h.as(h.users.other))
    ).rejects.toMatchObject({ status: 404 });
  });

  it("persists links, settings and report figures per workspace", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "HARDWARE",
        title: "Monitor flickers",
        description: "Desk 12.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const linked = await h.desk.link(
      ticket.id,
      { kind: "task", id: "task-1" },
      false,
      h.as(h.users.agentA)
    );
    expect(linked.links).toEqual([
      { kind: "task", id: "task-1", linkId: expect.any(String), status: "available" },
    ]);
    await expect(
      h.desk.link(ticket.id, { kind: "request", id: "request-1" }, false, h.as(h.users.agentA))
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (await h.desk.link(ticket.id, { kind: "task", id: "task-1" }, true, h.as(h.users.agentA)))
        .links
    ).toEqual([]);

    await h.desk.updateSettings({ responseTargetHours: 8 }, h.as(h.users.agentA));
    expect(await h.desk.getSettings(h.as(h.users.agentA))).toEqual({ responseTargetHours: 8 });
    expect(await h.desk.getSettings(h.as(h.users.agentA, randomUUID()))).toEqual({
      responseTargetHours: 24,
    });

    const today = new Date().toISOString().slice(0, 10);
    const report = await h.desk.report({ from: today, to: today }, h.as(h.users.agentA));
    expect(report).toMatchObject({
      opened: 1,
      openNow: 1,
      unassignedNow: 1,
      awaitingWithinTarget: 1,
    });
    expect(report.openedByCategory.HARDWARE).toBe(1);
    for (const filters of [
      { status: "NEW", open: "false" },
      { overdue: "true", open: "false" },
    ]) {
      const result = await h.tickets.list({ view: "queue", ...filters }, h.as(h.users.agentA));
      expect(result.items).toEqual([]);
    }
    await h.tickets.command(
      ticket.id,
      { action: "status", status: "RESOLVED", version: 0 },
      h.as(h.users.agentA)
    );
    await h.tickets.command(
      ticket.id,
      { action: "status", status: "REOPENED", version: 1 },
      h.as(h.users.employee)
    );
    expect((await h.desk.report({ from: today, to: today }, h.as(h.users.agentA))).resolved).toBe(
      1
    );
  });

  it("rolls back links on audit failure and serializes the last available slot", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "HARDWARE",
        title: "Broken monitor",
        description: "The screen is blank.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const add = (n: number) =>
      h.desk.link(ticket.id, { kind: "task", id: `task-${n}` }, false, h.as(h.users.agentA));
    h.rejectLinkAudit(true);
    await expect(add(1)).rejects.toThrow("Audit unavailable");
    expect((await h.tickets.detail(ticket.id, h.as(h.users.agentA))).links).toEqual([]);
    h.rejectLinkAudit(false);
    for (let i = 1; i <= 9; i++) await add(i);
    const results = await Promise.allSettled([add(10), add(11)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const detail = await h.tickets.detail(ticket.id, h.as(h.users.agentA));
    expect(detail.links).toHaveLength(10);
    expect(detail.history.filter((entry) => entry.type === "LINK_ADDED")).toHaveLength(10);
  });
});
