import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CrmMailboxPolicyViewSchema,
  CrmNoReplyReminderEvent,
  CrmNoReplyReminderJobSchema,
} from "@corely/contracts";
import { GoogleGmailClient } from "@corely/integrations-google-gmail";
import { MicrosoftGraphMailClient } from "@corely/integrations-microsoft-graph-mail";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { CrmNoReplyReminderHandler } from "../../background/runtime/modules/outbox/crm-no-reply-reminder.handler";
import { createCrmImportRecordedHandlers } from "../../background/runtime/modules/crm/crm-import-recorded.handlers";
import { CrmNoReplyReminderService } from "../../crm";
import { NotificationsModule, PublishNotificationUseCase } from "../../notifications/public";
import { CrmMailModule } from "../crm-mail.module";
import { SyncCrmMailboxUseCase } from "../application/use-cases/sync-crm-mailbox.usecase";
import { CRM_EMAIL_SEND_PORT, type EmailSendPort } from "../application/ports/email-send.port";
import { CRM_EMAIL_INBOX_PORT, type EmailInboxPort } from "../application/ports/email-inbox.port";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../application/ports/crm-mailbox-repository.port";
import { MailAudienceEventsService } from "../application/services/mail-audience-events.service";
import { UnsubscribeLinkService } from "../application/services/unsubscribe-link.service";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../shared/ports/clock.port";
import { addMailboxFixture, createMailboxFixture } from "./mail-test-helpers";

vi.hoisted(() => {
  // EnvModule validates before the test module is created.
  process.env.CRM_MAIL_UNSUBSCRIBE_SECRET = "ab".repeat(32);
  process.env.API_BASE_URL = "https://api.example.test";
});
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("CRM no-reply reminders", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext([CrmMailModule, NotificationsModule]);
  });
  afterAll(async () => {
    await t?.close();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function fixture(
    label: string,
    provider: "resend" | "google_gmail" | "microsoft_graph_mail" = "resend"
  ) {
    const owner = await createMailboxFixture(t, label, provider);
    const email = label + "@contact.example.test";
    const lead = (
      await t.api
        .post("/crm/leads")
        .set(owner.auth)
        .send({
          title: "Synthetic outreach",
          firstName: "Synthetic",
          email,
          ownerUserId: owner.userId,
        })
        .expect(201)
    ).body.lead as { id: string };
    const acceptedAt = new Date();
    const clock = vi
      .spyOn(t.module.get<ClockPort>(CLOCK_PORT_TOKEN), "now")
      .mockReturnValue(acceptedAt);
    const providerId = label + "-outbound";
    const send = vi
      .spyOn(t.module.get<EmailSendPort>(CRM_EMAIL_SEND_PORT), "send")
      .mockResolvedValue(
        provider === "microsoft_graph_mail"
          ? {}
          : { providerMessageId: providerId, providerThreadId: label + "-thread" }
      );
    const data = {
      to: [email],
      target: { type: "lead", id: lead.id },
      subject: "Synthetic email",
      text: "Synthetic content",
      idempotencyKey: label,
      noReplyReminderHours: 2,
      approved: true,
    };
    const path = "/crm/mailboxes/" + owner.mailboxId;
    const reminder = () =>
      t.db.client.crmNoReplyReminder.findUnique({
        where: {
          tenantId_workspaceId_leadId: {
            tenantId: owner.tenantId,
            workspaceId: owner.workspaceId,
            leadId: lead.id,
          },
        },
      });
    const notifications = () =>
      t.db.client.notification.count({
        where: {
          tenantId: owner.tenantId,
          workspaceId: owner.workspaceId,
          type: "crm.mail.no_reply_reminder",
        },
      });
    const jobs = (messageId: string) =>
      t.db.client.outboxEvent.findMany({
        where: {
          tenantId: owner.tenantId,
          eventType: CrmNoReplyReminderEvent,
          payloadJson: { contains: messageId },
        },
        orderBy: { availableAt: "asc" },
      });
    async function deliver(messageId: string, jobId?: string) {
      const rows = await jobs(messageId);
      const row = jobId ? rows.find(({ id }) => id === jobId) : rows.at(-1);
      if (!row) {
        throw new Error("Missing reminder job");
      }
      const handler = new CrmNoReplyReminderHandler(
        t.module.get(CrmNoReplyReminderService),
        t.module.get(PublishNotificationUseCase),
        t.module.get(SyncCrmMailboxUseCase)
      );
      await handler.handle({
        id: row.id,
        tenantId: owner.tenantId,
        eventType: row.eventType,
        payload: JSON.parse(row.payloadJson),
      });
      return row;
    }
    return {
      owner,
      email,
      lead,
      acceptedAt,
      clock,
      providerId,
      send,
      path,
      data,
      reminder,
      jobs,
      deliver,
      notifications,
    };
  }

  it("rejects uncovered reminder history at review and claim while allowing ordinary sends", async () => {
    const x = await fixture("approved-history", "google_gmail");
    const policy = CrmMailboxPolicyViewSchema.parse(
      (
        await t.api
          .get(x.path + "/policy")
          .set(x.owner.auth)
          .expect(200)
      ).body
    );
    const syncSince = new Date(x.acceptedAt.getTime() + 60_000);
    await t.api
      .put(x.path + "/policy")
      .set(x.owner.auth)
      .send({
        expectedVersion: policy.version,
        connectionVersion: policy.connectionVersion,
        confirmed: true,
        idempotencyKey: "limit-history",
        enabled: policy.enabled,
        readerUserIds: policy.readerUserIds,
        senderUserIds: policy.senderUserIds,
        blockedRecipients: policy.blockedRecipients,
        allowRecordSharing: policy.allowRecordSharing,
        syncSince: syncSince.toISOString(),
      })
      .expect(200);
    const review = () =>
      t.api
        .post(x.path + "/review")
        .set(x.owner.auth)
        .send(x.data);
    await review().expect(403);

    x.clock.mockReturnValue(syncSince);
    await review().expect(201);
    x.clock.mockReturnValue(x.acceptedAt);
    const denied = await t.api
      .post(x.path + "/send")
      .set(x.owner.auth)
      .send(x.data)
      .expect(403);
    expect(denied.body.detail).toBe("The approved mailbox history does not cover this reminder");
    expect(x.send).not.toHaveBeenCalled();
    expect(await x.reminder()).toBeNull();

    await t.api
      .post(x.path + "/send")
      .set(x.owner.auth)
      .send({ ...x.data, idempotencyKey: "ordinary-send", noReplyReminderHours: undefined })
      .expect(201);
    expect(x.send).toHaveBeenCalledTimes(1);
    expect(await x.reminder()).toBeNull();

    x.clock.mockReturnValue(syncSince);
    await t.api
      .post(x.path + "/send")
      .set(x.owner.auth)
      .send(x.data)
      .expect(201);
    expect(x.send).toHaveBeenCalledTimes(2);
    expect(await x.reminder()).toMatchObject({ sentAt: syncSince, status: "PENDING" });
  });

  it("sends and reminds without reading a Gmail account connected by signing in", async () => {
    const x = await fixture("send-only-gmail", "google_gmail");
    const listed = async () =>
      (await t.api.get("/crm/mailboxes/accessible").set(x.owner.auth).expect(200)).body.items[0];
    expect(await listed()).toMatchObject({ canRead: true, readsInbox: true });
    await t.db.client.integrationConnection.updateMany({
      where: { tenantId: x.owner.tenantId, kind: "GOOGLE_GMAIL" },
      data: {
        configJson: {
          accountAddress: "owner@example.test",
          oauthScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
        },
      },
    });
    const policy = CrmMailboxPolicyViewSchema.parse(
      (
        await t.api
          .get(x.path + "/policy")
          .set(x.owner.auth)
          .expect(200)
      ).body
    );
    await t.api
      .put(x.path + "/policy")
      .set(x.owner.auth)
      .send({
        expectedVersion: policy.version,
        connectionVersion: policy.connectionVersion,
        confirmed: true,
        idempotencyKey: "send-only",
        enabled: true,
        readerUserIds: [x.owner.userId],
        senderUserIds: [x.owner.userId],
        blockedRecipients: [],
        allowRecordSharing: false,
        // Would block a reminder on a mailbox that is read.
        syncSince: new Date(x.acceptedAt.getTime() + 60_000).toISOString(),
      })
      .expect(200);
    expect(await listed()).toMatchObject({ canRead: true, canSend: true, readsInbox: false });

    const gmail = vi.spyOn(GoogleGmailClient.prototype, "syncMailbox");
    await t.api
      .post(x.path + "/sync")
      .set(x.owner.auth)
      .send({})
      .expect(400);

    await t.api
      .post(x.path + "/send")
      .set(x.owner.auth)
      .send(x.data)
      .expect(201);
    const reminder = await x.reminder();
    x.clock.mockReturnValue(reminder!.dueAt);
    await x.deliver(reminder!.messageId);
    expect(await x.notifications()).toBe(1);
    expect(gmail).not.toHaveBeenCalled();
    const signals = await t.api
      .get("/crm/mailboxes/lead-board-signals")
      .set(x.owner.auth)
      .expect(200);
    expect(signals.body.outreach).toMatchObject([{ kind: "contact", awaitingReply: false }]);
  });

  function failNextRecording() {
    const repository = t.module.get<CrmMailboxRepositoryPort>(CRM_MAILBOX_REPOSITORY_PORT);
    return vi
      .spyOn(repository, "createOutgoingMessage")
      .mockRejectedValueOnce(new Error("test write failure"));
  }

  it.each(["google_gmail", "microsoft_graph_mail"] as const)(
    "refreshes an approved %s mailbox at the deadline before notifying",
    async (provider) => {
      const x = await fixture("deadline-" + provider.replaceAll("_", "-"), provider);
      await t.api
        .post(x.path + "/send")
        .set(x.owner.auth)
        .send(x.data)
        .expect(201);
      const pending = (await x.reminder())!;
      const originalExternalId =
        provider === "google_gmail"
          ? x.providerId
          : "accepted:" + x.send.mock.calls[0][0].headers?.["x-corely-outreach"];
      const inbox = vi.spyOn(t.module.get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT), "syncMailbox");
      inbox.mockRejectedValueOnce(new Error("provider temporarily unavailable"));
      x.clock.mockReturnValue(pending.dueAt);
      await x.deliver(pending.messageId);
      expect(await x.notifications()).toBe(0);
      expect((await x.reminder())?.status).toBe("PENDING");
      const jobs = await x.jobs(pending.messageId);
      expect(jobs).toHaveLength(2);
      expect(jobs[1].availableAt.getTime()).toBeGreaterThan(pending.dueAt.getTime());
      x.clock.mockReturnValue(jobs[1].availableAt);

      const receivedAt = new Date(pending.dueAt.getTime() - 1500).toISOString();
      inbox.mockResolvedValueOnce({ cursor: "second-page", hasMore: true, messages: [] });
      inbox.mockResolvedValueOnce({
        hasMore: false,
        messages: [
          {
            externalId: "late-" + provider,
            subject: "Synthetic " + provider + " outcome",
            receivedAt,
            to: [],
            cc: [],
            bcc: [],
            ...(provider === "google_gmail"
              ? {
                  replyKind: "human",
                  replyToExternalId: originalExternalId,
                  from: { email: x.email },
                }
              : { deliveryFailure: { originalExternalId, recipients: [x.email] } }),
          },
        ],
      });
      await x.deliver(pending.messageId);
      expect(inbox).toHaveBeenLastCalledWith(
        expect.objectContaining({
          searchSince: x.acceptedAt.toISOString(),
          cursor: "second-page",
          mailboxId: x.owner.mailboxId,
        })
      );
      expect(await x.reminder()).toMatchObject({
        status: "CANCELED",
        cancelReason: provider === "google_gmail" ? "REPLY" : "BOUNCE",
      });
      expect(await x.notifications()).toBe(0);
      expect(
        await t.db.client.crmMailbox.findUnique({ where: { id: x.owner.mailboxId } })
      ).toMatchObject({ syncCursor: null });
    }
  );

  it.each(["no outcome", "new bounce"] as const)(
    "resumes a bounded scan after repeated mailbox failures with %s",
    async (outcome) => {
      const x = await fixture(
        "resume-reminder-" + outcome.replaceAll(" ", "-"),
        "microsoft_graph_mail"
      );
      await t.api
        .post(x.path + "/send")
        .set(x.owner.auth)
        .send(x.data)
        .expect(201);
      const pending = (await x.reminder())!;
      const inbox = vi.spyOn(t.module.get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT), "syncMailbox");
      for (let page = 1; page <= 20; page++) {
        inbox.mockResolvedValueOnce({ cursor: `page-${page + 1}`, hasMore: true, messages: [] });
      }
      x.clock.mockReturnValue(pending.dueAt);
      const first = await x.deliver(pending.messageId);
      expect(inbox).toHaveBeenCalledTimes(20);
      expect(await x.notifications()).toBe(0);

      // Replay the original event as if the worker crashed after enqueuing the next job.
      inbox.mockRejectedValue(new Error("Mailbox offline"));
      await x.deliver(pending.messageId, first.id);
      expect(await x.jobs(pending.messageId)).toHaveLength(2);
      for (let attempt = 0; attempt < 4; attempt++) {
        const next = (await x.jobs(pending.messageId)).at(-1)!;
        expect(CrmNoReplyReminderJobSchema.parse(JSON.parse(next.payloadJson))).toMatchObject({
          messageId: pending.messageId,
          continuation: { cursor: "page-21" },
        });
        x.clock.mockReturnValue(next.availableAt);
        await x.deliver(pending.messageId);
        expect(inbox).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "page-21" }));
        expect(await x.notifications()).toBe(0);
        expect((await x.reminder())?.status).toBe("PENDING");
      }
      expect(await x.jobs(pending.messageId)).toHaveLength(6);

      inbox.mockResolvedValueOnce({ messages: [], hasMore: false });
      inbox.mockResolvedValueOnce({
        hasMore: false,
        messages:
          outcome === "new bounce"
            ? [
                {
                  externalId: "bounce-during-outage",
                  subject: "Synthetic non-delivery report",
                  receivedAt: new Date(pending.dueAt.getTime() + 1_000).toISOString(),
                  to: [],
                  cc: [],
                  bcc: [],
                  deliveryFailure: {
                    originalExternalId:
                      "accepted:" + x.send.mock.calls[0][0].headers?.["x-corely-outreach"],
                    recipients: [x.email],
                  },
                },
              ]
            : [],
      });
      const next = (await x.jobs(pending.messageId)).at(-1)!;
      x.clock.mockReturnValue(next.availableAt);
      await x.deliver(pending.messageId);
      await x.deliver(pending.messageId);
      expect(inbox.mock.lastCall?.[0]).toMatchObject({
        cursor: null,
        searchSince: pending.dueAt.toISOString(),
      });
      expect(await x.notifications()).toBe(outcome === "new bounce" ? 0 : 1);
      expect(await x.reminder()).toMatchObject(
        outcome === "new bounce"
          ? { status: "CANCELED", cancelReason: "BOUNCE" }
          : { status: "SENT" }
      );
      const repository = t.module.get<CrmMailboxRepositoryPort>(CRM_MAILBOX_REPOSITORY_PORT);
      expect(await repository.findMailboxById(x.owner.tenantId, x.owner.mailboxId)).toMatchObject({
        syncCursor: null,
        syncVersion: 0,
      });
    }
  );

  it.each(["reply", "bounce"] as const)(
    "replays an early synced %s after send recording recovers",
    async (outcome) => {
      const provider = outcome === "reply" ? "google_gmail" : "microsoft_graph_mail";
      const x = await fixture("early-" + outcome, provider);
      const broken = failNextRecording();
      const send = () =>
        t.api
          .post(x.path + "/send")
          .set(x.owner.auth)
          .send(x.data);
      await send().expect(500);
      expect(broken).toHaveBeenCalledOnce();
      broken.mockRestore();
      expect(await x.reminder()).toBeNull();
      const originalExternalId =
        outcome === "reply"
          ? x.providerId
          : "accepted:" + x.send.mock.calls[0][0].headers?.["x-corely-outreach"];
      const receivedAt = new Date(x.acceptedAt.getTime() + 2000);
      x.clock.mockReturnValue(receivedAt);
      const message = {
        externalId: "early-" + outcome,
        threadId: "inbound-thread",
        internetMessageId: "<early@example.test>",
        from: { email: outcome === "reply" ? x.email : "postmaster@example.test" },
        to: [],
        cc: [],
        bcc: [],
        subject: "Synthetic " + outcome,
        receivedAt: receivedAt.toISOString(),
      };
      const inbox = vi.spyOn(t.module.get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT), "syncMailbox");
      inbox.mockResolvedValue({
        cursor: "after-outcome",
        messages: [
          {
            ...message,
            ...(outcome === "reply"
              ? { replyKind: "human", replyToExternalId: originalExternalId }
              : { deliveryFailure: { originalExternalId, recipients: [x.email] } }),
          },
        ],
      });
      const sync = () =>
        t.api
          .post(x.path + "/sync")
          .set(x.owner.auth)
          .send({})
          .expect(201);
      await sync();
      // Re-reading metadata after Sent Items no longer resolves the parent keeps the recorded match.
      inbox.mockResolvedValue({ cursor: "after-resync", messages: [message] });
      await sync();
      await send().expect(201);
      await send().expect(201);
      const timeline = (
        await t.api
          .get("/crm/timeline/lead/" + x.lead.id)
          .set(x.owner.auth)
          .expect(200)
      ).body.items;
      expect(timeline).toHaveLength(outcome === "reply" ? 2 : 1);
      if (outcome === "bounce") {
        expect(timeline[0].status).toBe("FAILED");
      } else {
        expect(
          (
            await t.api
              .get("/crm/leads/" + x.lead.id)
              .set(x.owner.auth)
              .expect(200)
          ).body.status
        ).toBe("CONNECTED");
      }
      expect(await x.reminder()).toMatchObject({
        status: "CANCELED",
        cancelReason: outcome === "reply" ? "REPLY" : "BOUNCE",
      });
      expect(x.send).toHaveBeenCalledTimes(1);
    }
  );

  it("uses a newer reply to an earlier message when recovering an accepted send", async () => {
    const x = await fixture("connected-watermark", "google_gmail");
    const send = (data = x.data) =>
      t.api
        .post(x.path + "/send")
        .set(x.owner.auth)
        .send(data);
    const sync = vi.spyOn(t.module.get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT), "syncMailbox");
    async function reply(seconds: number) {
      const receivedAt = new Date(x.acceptedAt.getTime() + seconds * 1000).toISOString();
      sync.mockResolvedValue({
        messages: [
          {
            externalId: "human-" + seconds,
            replyToExternalId: x.providerId,
            replyKind: "human",
            from: { email: x.email },
            subject: "Synthetic reply",
            to: [],
            cc: [],
            bcc: [],
            receivedAt,
          },
        ],
      });
      await t.api
        .post(x.path + "/sync")
        .set(x.owner.auth)
        .send({})
        .expect(201);
      return receivedAt;
    }
    await send().expect(201);
    await reply(1);
    expect((await x.reminder())?.status).toBe("CANCELED");
    const second = { ...x.data, idempotencyKey: "delayed-second" };
    x.clock.mockReturnValue(new Date(x.acceptedAt.getTime() + 2000));
    x.send.mockResolvedValueOnce({ providerMessageId: "second-outbound" });
    const broken = failNextRecording();
    await send(second).expect(500);
    broken.mockRestore();
    const latest = await reply(3);
    // Competing replays of the older reply and the completed receipt cannot regress the watermark.
    await Promise.all([reply(1.5), send(second).expect(201)]);
    const lead = (
      await t.api
        .get("/crm/leads/" + x.lead.id)
        .set(x.owner.auth)
        .expect(200)
    ).body;
    expect(lead).toMatchObject({ status: "CONNECTED", lastRepliedAt: latest });
    expect(await x.reminder()).toMatchObject({
      status: "CANCELED",
      sentAt: x.acceptedAt,
    });
    expect(x.send).toHaveBeenCalledTimes(2);
    const changed = await t.db.client.outboxEvent.findFirstOrThrow({
      where: {
        tenantId: x.owner.tenantId,
        eventType: "crm.lead.status.changed",
        payloadJson: { contains: "human_reply" },
      },
    });
    const handler = createCrmImportRecordedHandlers().find(
      ({ eventType }) => eventType === changed.eventType
    );
    expect(handler).toBeDefined();
    await expect(
      handler!.handle({
        id: changed.id,
        tenantId: x.owner.tenantId,
        eventType: changed.eventType,
        payload: JSON.parse(changed.payloadJson),
      })
    ).resolves.toBeUndefined();
  });

  it("schedules after acceptance and replaces the interval without duplicate notifications", async () => {
    const x = await fixture("reminder-due", "google_gmail");
    const inbox = vi
      .spyOn(t.module.get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT), "syncMailbox")
      .mockResolvedValue({ messages: [], hasMore: false });
    const { owner, lead, acceptedAt, clock, send, path, data } = x;
    await t.api
      .post(path + "/review")
      .set(owner.auth)
      .send({ ...data, noReplyReminderHours: 0 })
      .expect(400);
    await t.api
      .post(path + "/review")
      .set(owner.auth)
      .send({ ...data, to: [x.email, "second@contact.example.test"] })
      .expect(400);
    await t.api
      .post(path + "/review")
      .set(owner.auth)
      .send(data)
      .expect(201);
    expect(await x.reminder()).toBeNull();
    expect(send).not.toHaveBeenCalled();
    await t.api
      .post(path + "/send")
      .set(owner.auth)
      .send(data)
      .expect(201);
    await t.api
      .post(path + "/send")
      .set(owner.auth)
      .send(data)
      .expect(201);
    const first = await x.reminder();
    expect(first).toMatchObject({
      status: "PENDING",
      ownerUserId: owner.userId,
      dueAt: new Date(acceptedAt.getTime() + 7200000),
    });
    expect(send).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(new Date(acceptedAt.getTime() + 1000));
    send.mockResolvedValueOnce({ providerMessageId: "reminder-replacement" });
    await t.api
      .post(path + "/send")
      .set(owner.auth)
      .send({ ...data, idempotencyKey: "replace", noReplyReminderHours: 4 })
      .expect(201);
    const current = await x.reminder();
    expect(current).toMatchObject({
      status: "PENDING",
      dueAt: new Date(acceptedAt.getTime() + 14401000),
    });
    expect(current?.messageId).not.toBe(first?.messageId);

    clock.mockReturnValue(new Date(acceptedAt.getTime() + 7200000));
    await x.deliver(first!.messageId);
    expect(await x.notifications()).toBe(0);
    clock.mockReturnValue(current!.dueAt);
    await x.deliver(current!.messageId);
    await x.deliver(current!.messageId);
    expect(inbox).toHaveBeenCalledTimes(1);
    expect(await x.notifications()).toBe(1);
    expect(await x.reminder()).toMatchObject({ status: "SENT" });
    expect(
      await t.db.client.notification.findFirst({ where: { tenantId: owner.tenantId } })
    ).toMatchObject({
      resource: {
        module: "crm",
        entityType: "lead",
        entityId: lead.id,
        url: "/crm/leads/" + lead.id,
      },
    });
    expect(send).toHaveBeenCalledTimes(2);

    const signals = "/crm/mailboxes/lead-board-signals";
    const scannedContact = {
      leadId: lead.id,
      kind: "contact",
      at: current!.sentAt.toISOString(),
      awaitingReply: true,
    };
    expect((await t.api.get(signals).set(owner.auth).expect(200)).body.outreach).toEqual([
      scannedContact,
    ]);

    const hidden = await addMailboxFixture(t, owner, "resend", "private@example.test", false);
    clock.mockReturnValue(new Date(current!.dueAt.getTime() + 1000));
    send.mockResolvedValueOnce({ providerMessageId: "hidden-reminder-replacement" });
    await t.api
      .post("/crm/mailboxes/" + hidden.mailboxId + "/send")
      .set(owner.auth)
      .send({ ...data, idempotencyKey: "replace-completed" })
      .expect(201);

    const replacement = await x.reminder();
    expect(replacement?.messageId).not.toBe(current?.messageId);
    expect(replacement?.status).toBe("PENDING");
    expect((await t.api.get(signals).set(owner.auth).expect(200)).body.outreach).toEqual([
      scannedContact,
    ]);
  });

  it.each(["google_gmail", "microsoft_graph_mail"] as const)(
    "cancels the reminder for a matched %s delivery failure",
    async (provider) => {
      const {
        owner,
        email,
        lead,
        acceptedAt,
        clock,
        providerId,
        send,
        path,
        data,
        reminder,
        deliver,
        notifications,
      } = await fixture(provider.replaceAll("_", "-") + "-bounce", provider);
      await t.api
        .post(path + "/send")
        .set(owner.auth)
        .send(data)
        .expect(201);
      const pending = await reminder();
      expect(pending?.status).toBe("PENDING");
      const receipt = send.mock.calls[0][0].headers?.["x-corely-outreach"];
      const timelinePath = "/crm/timeline/lead/" + lead.id;
      const before = (await t.api.get(timelinePath).set(owner.auth).expect(200)).body.items[0];
      expect(before.status).toBe("SENT");

      const receivedAt = new Date(acceptedAt.getTime() + 2000);
      clock.mockReturnValue(receivedAt);
      const messageId = "<original@example.test>";
      const reportType = 'multipart/report; report-type=delivery-status; boundary="report"';
      const gmail = provider === "google_gmail";
      const client = gmail ? new GoogleGmailClient() : new MicrosoftGraphMailClient();
      vi.spyOn(
        t.module.get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT),
        "syncMailbox"
      ).mockImplementation(() => client.syncMailbox({ accessToken: "synthetic-token" }));

      let action = "delayed";
      let recipient = email;
      let originalMessageId = messageId;
      const mime = () =>
        [
          "MIME-Version: 1.0",
          "Content-Type: " + reportType,
          "",
          "--report",
          "Content-Type: text/plain",
          "",
          "Synthetic private diagnostic",
          "--report",
          "Content-Type: message/delivery-status",
          "",
          "Reporting-MTA: dns; mail.example.test",
          ...(gmail ? ["X-Original-Message-ID: " + originalMessageId] : []),
          "",
          "Final-Recipient: rfc822; " + recipient,
          "Action: " + action,
          "Status: " + (action === "delayed" ? "4.2.0" : "5.1.1"),
          ...(!gmail
            ? [
                "--report",
                "Content-Type: text/rfc822-headers",
                "Content-Transfer-Encoding: quoted-printable",
                "",
                "Message-ID: " + originalMessageId.replace("@", "=40"),
                "",
              ]
            : []),
          "--report--",
        ].join("\r\n");
      vi.stubGlobal(
        "fetch",
        vi.fn(async (request: string) => {
          const { pathname, searchParams } = new URL(request);
          if (pathname === "/gmail/v1/users/me/messages") {
            if (searchParams.has("q")) {
              expect(searchParams.get("labelIds")).toBe("SENT");
              expect(searchParams.get("q")).toBe("rfc822msgid:" + originalMessageId);
              return Response.json({ messages: [{ id: providerId }] });
            }
            return Response.json({ messages: [{ id: "report", threadId: "different-thread" }] });
          }
          if (pathname.endsWith("/" + providerId)) {
            return Response.json({
              id: providerId,
              payload: { headers: [{ name: "Message-ID", value: messageId }] },
            });
          }
          if (pathname.endsWith("/report") && searchParams.get("format") === "raw") {
            return Response.json({ id: "report", raw: Buffer.from(mime()).toString("base64url") });
          }
          if (pathname.endsWith("/report")) {
            return Response.json({
              id: "report",
              threadId: "different-thread",
              internalDate: String(receivedAt.getTime()),
              payload: { headers: [{ name: "Content-Type", value: reportType }] },
            });
          }
          if (pathname.endsWith("/messages/delta")) {
            return Response.json({
              value: [
                {
                  id: "report",
                  receivedDateTime: receivedAt.toISOString(),
                  from: { emailAddress: { address: "postmaster@example.test" } },
                },
              ],
            });
          }
          if (pathname.endsWith("/report/$value")) {
            return new Response(mime());
          }
          if (pathname.endsWith("/sentitems/messages")) {
            expect(searchParams.get("$filter")).toBe(
              "internetMessageId eq '" + originalMessageId + "'"
            );
            return Response.json({
              value: [
                {
                  id: "sent-item",
                  internetMessageId: messageId,
                  internetMessageHeaders: [{ name: "X-Corely-Outreach", value: receipt }],
                },
              ],
            });
          }
          throw new Error("Unexpected synthetic provider request");
        })
      );

      const sync = async () => {
        const response = await t.api
          .post(path + "/sync")
          .set(owner.auth)
          .send({});
        expect(response.status, JSON.stringify(response.body)).toBe(201);
      };
      await sync();
      expect((await reminder())?.status).toBe("PENDING");
      action = "failed";
      recipient = "unrelated@example.test";
      await sync();
      expect((await reminder())?.status).toBe("PENDING");
      recipient = email.toUpperCase();
      originalMessageId = "<unrelated@example.test>";
      await sync();
      expect((await reminder())?.status).toBe("PENDING");
      originalMessageId = messageId;
      await sync();
      await sync();
      expect(await reminder()).toMatchObject({ status: "CANCELED", cancelReason: "BOUNCE" });
      const timeline = (await t.api.get(timelinePath).set(owner.auth).expect(200)).body.items;
      expect(timeline).toHaveLength(1);
      expect(timeline[0]).toMatchObject({ id: before.id, status: "FAILED" });
      expect(JSON.stringify(timeline)).not.toContain("Synthetic private diagnostic");
      expect(
        (
          await t.api
            .get("/crm/leads/" + lead.id)
            .set(owner.auth)
            .expect(200)
        ).body.status
      ).toBe("CONTACTED");
      clock.mockReturnValue(pending!.dueAt);
      await deliver(pending!.messageId);
      expect(await notifications()).toBe(0);
      expect(send).toHaveBeenCalledTimes(1);
    }
  );

  it.each(["reply", "bounce", "unsubscribe", "disqualify", "convert"] as const)(
    "cancels a pending reminder on %s and a stale job stays silent",
    async (trigger) => {
      const x = await fixture(
        "reminder-" + trigger,
        trigger === "reply" ? "google_gmail" : "resend"
      );
      const { owner, email, lead, acceptedAt, clock, providerId, send, path, data } = x;
      await t.api
        .post(path + "/send")
        .set(owner.auth)
        .send(data)
        .expect(201);
      const pending = await x.reminder();
      expect(pending?.status).toBe("PENDING");
      clock.mockReturnValue(new Date(acceptedAt.getTime() + 2000));
      switch (trigger) {
        case "reply": {
          const sync = vi.spyOn(t.module.get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT), "syncMailbox");
          const inbound = {
            externalId: "reminder-reply",
            threadId: "reminder-reply-thread",
            subject: "Re: Synthetic email",
            from: { email },
            to: [{ email: "sales@example.test" }],
            cc: [],
            bcc: [],
            receivedAt: new Date(acceptedAt.getTime() + 2000).toISOString(),
          };
          sync.mockResolvedValue({ messages: [{ ...inbound, replyKind: "automated" }] });
          await t.api
            .post(path + "/sync")
            .set(owner.auth)
            .send({})
            .expect(201);
          expect((await x.reminder())?.status).toBe("PENDING");
          sync.mockResolvedValue({
            messages: [{ ...inbound, externalId: "reminder-human", replyKind: "human" }],
          });
          await t.api
            .post(path + "/sync")
            .set(owner.auth)
            .send({})
            .expect(201);
          break;
        }
        case "bounce":
          await t.module.get(MailAudienceEventsService).recordResendEvent({
            type: "email.bounced",
            data: {
              email_id: providerId,
              to: [email],
              bounce: { type: "transient" },
              tags: {
                crm_tenant: owner.tenantId,
                crm_workspace: owner.workspaceId,
                crm_outreach: "true",
              },
            },
          });
          break;
        case "unsubscribe": {
          const links = t.module.get(UnsubscribeLinkService);
          const headers = links.headers({
            tenantId: owner.tenantId,
            workspaceId: owner.workspaceId,
            email,
          });
          expect(headers?.["List-Unsubscribe"]).toBeDefined();
          const unsubscribeUrl = new URL(headers!["List-Unsubscribe"].slice(1, -1));
          await t.api
            .post(unsubscribeUrl.pathname)
            .query({ token: unsubscribeUrl.searchParams.get("token") })
            .expect(200);
          break;
        }
        case "disqualify":
          await t.api
            .post("/crm/leads/" + lead.id + "/status")
            .set(owner.auth)
            .send({ expectedStatus: "CONTACTED", status: "DISQUALIFIED" })
            .expect(201);
          break;
        case "convert":
          await t.api
            .post("/crm/leads/" + lead.id + "/convert-without-deal")
            .set(owner.auth)
            .send({ createNewContact: true })
            .expect(201);
          break;
      }
      expect(await x.reminder()).toMatchObject({
        status: "CANCELED",
        cancelReason: {
          reply: "REPLY",
          bounce: "BOUNCE",
          unsubscribe: "OPT_OUT",
          disqualify: "LEAD_CLOSED",
          convert: "LEAD_CLOSED",
        }[trigger],
      });
      clock.mockReturnValue(pending!.dueAt);
      await x.deliver(pending!.messageId);
      await x.deliver(pending!.messageId);
      expect(await x.notifications()).toBe(0);
      expect(send).toHaveBeenCalledTimes(1);
    }
  );
});
