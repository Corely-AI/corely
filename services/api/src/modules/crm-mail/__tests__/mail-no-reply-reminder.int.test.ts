import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmNoReplyReminderEvent } from "@corely/contracts";
import { GoogleGmailClient } from "@corely/integrations-google-gmail";
import { MicrosoftGraphMailClient } from "@corely/integrations-microsoft-graph-mail";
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
