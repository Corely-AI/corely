import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmNoReplyReminderEvent } from "@corely/contracts";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { CrmNoReplyReminderHandler } from "../../background/runtime/modules/outbox/crm-no-reply-reminder.handler";
import { CrmNoReplyReminderService } from "../../crm";
import { NotificationsModule, PublishNotificationUseCase } from "../../notifications/public";
import { CrmMailModule } from "../crm-mail.module";
import { CRM_EMAIL_SEND_PORT, type EmailSendPort } from "../application/ports/email-send.port";
import { CRM_EMAIL_INBOX_PORT, type EmailInboxPort } from "../application/ports/email-inbox.port";
import { MailAudienceEventsService } from "../application/services/mail-audience-events.service";
import { UnsubscribeLinkService } from "../application/services/unsubscribe-link.service";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../shared/ports/clock.port";
import { createMailboxFixture } from "./mail-test-helpers";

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
  afterEach(() => vi.restoreAllMocks());

  async function fixture(label: string, provider: "resend" | "google_gmail" = "resend") {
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
      .mockResolvedValue({ providerMessageId: providerId, providerThreadId: label + "-thread" });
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
    async function deliver(messageId: string) {
      const row = await t.db.client.outboxEvent.findFirstOrThrow({
        where: {
          tenantId: owner.tenantId,
          eventType: CrmNoReplyReminderEvent,
          payloadJson: { contains: messageId },
        },
      });
      const handler = new CrmNoReplyReminderHandler(
        t.module.get(CrmNoReplyReminderService),
        t.module.get(PublishNotificationUseCase)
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
      deliver,
      notifications,
    };
  }

  it("schedules after acceptance and replaces the interval without duplicate notifications", async () => {
    const x = await fixture("reminder-due");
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
  });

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
