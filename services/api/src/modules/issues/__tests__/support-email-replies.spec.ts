import { createHmac, randomUUID } from "node:crypto";
import { EnvService, envSchema } from "@corely/config";
import type { OutboxEventEnvelope, TransactionContext } from "@corely/kernel";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { describe, expect, it, vi } from "vitest";
import type { SupportTicketRepositoryPort } from "../application/ports/support-ticket-repository.port";
import type { SupportEmailInbox } from "../application/support-email/support-email-inbox";
import { SupportEmailReplies } from "../application/support-email/support-email-replies";
import type {
  SupportEmailReplyProvider,
  SupportEmailReplyRecord,
  SupportEmailReplyStore,
} from "../application/support-email/support-email-reply.port";
import type { CustomerSupportAccessService } from "../application/support/customer-support-access.service";
import type { SupportTicket } from "../domain/support-ticket.rules";
import { SupportEmailDeliveryController } from "../http/support-email-reply.controller";

const scope = { tenantId: "tenant", workspaceId: "workspace", ticketId: "customer-ticket" };
const human = { ...scope, userId: "reviewer" };
const from = "support@example.test";
const to = "customer@example.test";
const sentEvent = {
  from,
  to: [to],
  providerId: "provider-1",
  messageId: "<outbound@example.test>",
  status: "accepted" as const,
};

function fixture() {
  let date = new Date("2026-12-30T12:00:00Z");
  const events: OutboxEventEnvelope[] = [];
  const records = new Map<string, SupportEmailReplyRecord>();
  const ticket = {
    id: scope.ticketId,
    version: 3,
    customer: { contact: { email: to }, channel: "EMAIL" },
    status: "NEW",
    clockStartedAt: date,
    respondedAt: null,
  } as SupportTicket;
  const tx = {} as TransactionContext;
  const store: SupportEmailReplyStore = {
    locate: async (id) => (records.has(id) ? scope : null),
    list: async () => [...records.values()],
    get: async (_scope, id) => records.get(id) ?? null,
    insert: async (_scope, reply) => {
      records.set(reply.id, reply);
    },
    save: async (_scope, reply) => {
      records.set(reply.id, reply);
    },
  };
  const provider = {
    identity: { ...scope, from, replyTo: from },
    dispatchEnabled: true,
    sendEmail: vi.fn<SupportEmailReplyProvider["sendEmail"]>(async () => ({
      provider: "resend",
      providerMessageId: "provider-1",
    })),
    lookup: vi.fn<SupportEmailReplyProvider["lookup"]>(async () => null),
  };
  const canReview = vi.fn(async () => true);
  const access = { requireOperator: async () => ({ scope, userId: human.userId }), canReview };
  const inbox = {
    getReplyContext: vi.fn(async () => ({
      to,
      subject: "Help",
      messageId: "<in@example.test>",
      references: [],
    })),
    registerOutboundReference: vi.fn(async () => true),
  };
  const replyService = new SupportEmailReplies(
    store,
    provider,
    {
      find: async () => ticket,
      findForUpdate: async () => ticket,
      update: async (_scope, _id, _version, patch) => {
        Object.assign(ticket, patch);
        ticket.version += 1;
        return true;
      },
    } as SupportTicketRepositoryPort,
    { withinTransaction: (run) => run(tx) },
    {
      enqueue: async (event) => {
        events.push(event);
      },
    },
    { log: vi.fn() },
    { now: () => date },
    access as unknown as CustomerSupportAccessService,
    inbox as unknown as SupportEmailInbox
  );
  const input = {
    from,
    to,
    subject: "Re: Help",
    body: "  Exact answer.\n\nThank you.  ",
    version: 3,
    idempotencyKey: randomUUID(),
  };
  return {
    replyService,
    ticket,
    input,
    provider,
    canReview,
    inbox,
    records,
    events,
    approve: () => replyService.approve(scope.ticketId, input, human, tx),
    dispatch: () => replyService.dispatch(scope.tenantId, events.at(-1)?.payload),
    advance: (hours: number) => {
      date = new Date(date.getTime() + hours * 3_600_000);
    },
  };
}

describe("confirmed customer support email", () => {
  it("reconciles an early signed provider callback after an acknowledgment is lost", async () => {
    const f = fixture();
    const { replyId } = await f.approve();
    const key = Buffer.from("synthetic-support-reply-callback");
    const controller = new SupportEmailDeliveryController(
      f.replyService,
      new EnvService(
        envSchema.parse({
          DATABASE_URL: "postgresql://localhost/unused",
          SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET: `whsec_${key.toString("base64")}`,
        })
      )
    );
    const delivery = JSON.stringify({
      type: "email.delivered",
      data: {
        email_id: sentEvent.providerId,
        message_id: sentEvent.messageId,
        from,
        to: [to],
        tags: { corely_support_reply: replyId },
      },
    });
    const id = randomUUID();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", key)
      .update(`${id}.${timestamp}.${delivery}`)
      .digest("base64");
    const request = (valid: boolean) =>
      ({
        rawBody: Buffer.from(delivery),
        header: (name: string) =>
          ({
            "svix-id": id,
            "svix-timestamp": timestamp,
            "svix-signature": valid ? `v1,${signature}` : "v1,invalid",
          })[name],
      }) as RawBodyRequest<Request>;
    f.provider.sendEmail.mockImplementationOnce(async () => {
      await expect(controller.event(request(false))).rejects.toMatchObject({ status: 401 });
      await controller.event(request(true));
      throw new Error("Synthetic lost send acknowledgment");
    });
    await f.dispatch();
    expect(f.records.get(replyId)).toMatchObject({
      status: "SENT",
      providerId: sentEvent.providerId,
    });
    expect(f.ticket.respondedAt).toBeInstanceOf(Date);
  });
  it("queues once, binds the exact approved body, and waits for delivery to count a reply", async () => {
    const f = fixture();
    const { replyId } = await f.approve();
    expect(await f.approve()).toEqual({ replyId });
    await expect(
      f.replyService.approve(scope.ticketId, { ...f.input, idempotencyKey: randomUUID() }, human)
    ).rejects.toMatchObject({ status: 409 });
    expect(f.events).toHaveLength(1);
    expect(JSON.stringify(f.events)).not.toContain(f.input.body);
    await f.dispatch();
    await f.dispatch();
    expect(f.provider.sendEmail).toHaveBeenCalledTimes(1);
    expect(f.provider.sendEmail).toHaveBeenCalledWith({
      tenantId: scope.tenantId,
      to: [to],
      subject: f.input.subject,
      text: f.input.body,
      replyTo: from,
      headers: { "In-Reply-To": "<in@example.test>", References: "<in@example.test>" },
      idempotencyKey: `support-reply/${replyId}`,
      tags: [{ name: "corely_support_reply", value: replyId }],
    });
    await f.replyService.recordProviderEvent(replyId, sentEvent);
    expect(f.inbox.registerOutboundReference).toHaveBeenCalledWith(
      expect.objectContaining(scope),
      scope.ticketId,
      sentEvent.messageId,
      expect.anything()
    );
    expect(f.ticket.respondedAt).toBeNull();
    await f.replyService.recordProviderEvent(replyId, { ...sentEvent, status: "delivered" });
    await f.replyService.recordProviderEvent(replyId, { ...sentEvent, status: "delivered" });
    expect(f.records.get(replyId)?.status).toBe("SENT");
    expect(f.ticket.respondedAt).toBeInstanceOf(Date);
    expect(f.ticket.version).toBe(4);
  });

  it("rejects unexpected recipients and stops stale and revoked replies before dispatch", async () => {
    const f = fixture();
    await expect(
      f.replyService.approve(scope.ticketId, { ...f.input, to: "forwarding@example.test" }, human)
    ).rejects.toMatchObject({ status: 409 });
    const queued = await f.approve();
    f.ticket.version += 1;
    await f.dispatch();
    expect(f.records.get(queued.replyId)).toMatchObject({
      status: "FAILED",
      reason: "CONVERSATION_CHANGED",
    });
    expect(f.provider.sendEmail).not.toHaveBeenCalled();

    const revoked = fixture();
    const { replyId } = await revoked.approve();
    revoked.canReview.mockResolvedValue(false);
    await revoked.dispatch();
    expect(revoked.records.get(replyId)).toMatchObject({
      status: "FAILED",
      reason: "REVIEW_REVOKED",
    });
    expect(revoked.provider.sendEmail).not.toHaveBeenCalled();
  });

  it("keeps paused work, reuses the same key after a lost acknowledgment, and stops after the provider window", async () => {
    const f = fixture();
    const { replyId } = await f.approve();
    f.provider.dispatchEnabled = false;
    await f.dispatch();
    expect(f.records.get(replyId)).toMatchObject({ status: "PENDING", reason: "PAUSED" });
    f.provider.dispatchEnabled = true;
    f.provider.sendEmail.mockRejectedValue(new Error("synthetic timeout"));
    await f.replyService.recover(scope.ticketId, replyId, human);
    await f.dispatch();
    expect(f.records.get(replyId)).toMatchObject({ status: "UNCERTAIN" });
    await f.replyService.recover(scope.ticketId, replyId, human);
    await f.dispatch();
    expect(f.provider.sendEmail.mock.calls[0]).toEqual(f.provider.sendEmail.mock.calls[1]);
    f.advance(23);
    await expect(f.replyService.recover(scope.ticketId, replyId, human)).rejects.toMatchObject({
      status: 409,
    });
    await f.replyService.recordProviderEvent(replyId, {
      ...sentEvent,
      to: ["wrong@example.test"],
      status: "delivered",
    });
    expect(f.records.get(replyId)?.status).toBe("UNCERTAIN");
    await f.replyService.recordProviderEvent(replyId, { ...sentEvent, status: "bounced" });
    await f.replyService.recordProviderEvent(replyId, sentEvent);
    expect(f.records.get(replyId)).toMatchObject({ status: "FAILED", reason: "BOUNCED" });
    expect(f.ticket.respondedAt).toBeNull();
  });
});
