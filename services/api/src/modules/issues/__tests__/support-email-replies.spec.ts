import { createHmac, randomUUID } from "node:crypto";
import { EnvService, envSchema } from "@corely/config";
import {
  EmailSendRejectedError,
  type OutboxEventEnvelope,
  type TransactionContext,
} from "@corely/kernel";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { describe, expect, it, vi } from "vitest";
import type { SupportTicketRepositoryPort } from "../application/ports/support-ticket-repository.port";
import type { SupportEmailInbox } from "../application/support-email/support-email-inbox";
import { SupportEmailReplies } from "../application/support-email/support-email-replies";
import type { SupportEmailRouting } from "../application/support-email/support-email-routing";
import type {
  SupportEmailReplyProvider,
  SupportEmailReplyRecord,
  SupportEmailReplyStore,
} from "../application/support-email/support-email-reply.port";
import type { CustomerSupportAccessService } from "../application/support/customer-support-access.service";
import type { SupportTicket } from "../domain/support-ticket.rules";
import { SupportEmailDeliveryController } from "../http/support-email-reply.controller";
import { ResendSupportEmailReplyProvider } from "../infrastructure/support-email/resend-support-email-reply-provider";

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
  const canReview = vi.fn(async (_scope: typeof scope, _userId: string) => true);
  const routing = { replyDefaults: vi.fn(async (): Promise<string[]> => []) };
  const audit = { log: vi.fn() };
  const access = {
    requireOperator: async ({ userId }: typeof human) => ({ scope, userId }),
    canReview,
  };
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
    audit,
    { now: () => date },
    access as unknown as CustomerSupportAccessService,
    inbox as unknown as SupportEmailInbox,
    routing as unknown as SupportEmailRouting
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
    routing,
    audit,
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
  it.each([
    ["validation_error", 422],
    ["rate_limit_exceeded", 429],
  ])(
    "allows fresh approval after Resend rejects the first send with %s",
    async (name, statusCode) => {
      const f = fixture();
      const provider = new ResendSupportEmailReplyProvider(
        new EnvService(
          envSchema.parse({
            DATABASE_URL: "postgresql://localhost/unused",
            SUPPORT_EMAIL_OUTBOUND_ENABLED: "true",
            SUPPORT_EMAIL_OUTBOUND_TENANT_ID: scope.tenantId,
            SUPPORT_EMAIL_OUTBOUND_WORKSPACE_ID: scope.workspaceId,
            SUPPORT_EMAIL_OUTBOUND_FROM: from,
            SUPPORT_EMAIL_OUTBOUND_REPLY_TO: from,
            SUPPORT_EMAIL_OUTBOUND_RESEND_API_KEY: "synthetic-local-only",
            SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET: "whsec_synthetic",
          })
        )
      );
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json(
          { name, message: "Synthetic policy rejection", statusCode },
          { status: statusCode }
        )
      );
      vi.stubGlobal("fetch", fetch);
      try {
        f.provider.sendEmail.mockImplementationOnce((request) => provider.sendEmail(request));
        const { replyId } = await f.approve();
        await f.dispatch();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(f.records.get(replyId)).toMatchObject({
          status: "FAILED",
          reason: "PROVIDER_REJECTED",
        });
        f.advance(24);
        await f.replyService.approve(
          scope.ticketId,
          { ...f.input, idempotencyKey: randomUUID() },
          human
        );
        await f.dispatch();
        expect(f.provider.sendEmail).toHaveBeenCalledTimes(2);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it("keeps an ambiguous first send blocked after a definitive rejection on retry", async () => {
    const f = fixture();
    f.provider.sendEmail.mockRejectedValueOnce(new Error("Missing acknowledgment"));
    f.provider.sendEmail.mockRejectedValueOnce(new EmailSendRejectedError("Policy rejection"));
    const { replyId } = await f.approve();
    await f.dispatch();
    await f.replyService.recover(scope.ticketId, replyId, human);
    await f.dispatch();
    expect(f.records.get(replyId)).toMatchObject({ status: "UNCERTAIN", reason: "ACK_UNKNOWN" });
    expect(f.provider.sendEmail.mock.calls[0][0].idempotencyKey).toBe(
      f.provider.sendEmail.mock.calls[1][0].idempotencyKey
    );
    await expect(
      f.replyService.approve(scope.ticketId, { ...f.input, idempotencyKey: randomUUID() }, human)
    ).rejects.toMatchObject({ status: 409 });
  });

  it("lets a designated replacement confirm a fresh reply after an unattempted pause", async () => {
    const f = fixture();
    const original = await f.approve();
    const originalEvent = f.events[0].payload;
    f.provider.dispatchEnabled = false;
    await f.dispatch();
    f.provider.dispatchEnabled = true;
    const replacement = { ...human, userId: "replacement-reviewer" };
    const next = { ...f.input, body: "Newly confirmed answer", idempotencyKey: randomUUID() };
    expect(
      (await f.replyService.list(scope.ticketId, replacement)).replies[0].canReplace
    ).toBeUndefined();
    await expect(f.replyService.approve(scope.ticketId, next, replacement)).rejects.toMatchObject({
      status: 409,
    });
    f.canReview.mockImplementation(async (_scope, userId) => userId === replacement.userId);
    expect((await f.replyService.list(scope.ticketId, replacement)).replies[0]).toMatchObject({
      canRecover: false,
      canReplace: true,
    });
    await expect(
      f.replyService.recover(scope.ticketId, original.replyId, replacement)
    ).rejects.toMatchObject({
      status: 409,
    });
    await f.replyService.approve(scope.ticketId, next, replacement);
    await f.replyService.dispatch(scope.tenantId, originalEvent);
    expect(f.provider.sendEmail).not.toHaveBeenCalled();
    await f.dispatch();
    expect(f.provider.sendEmail).toHaveBeenCalledTimes(1);
    expect(f.provider.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ text: next.body }));
    expect(f.records.get(original.replyId)).toMatchObject({
      status: "FAILED",
      reason: "REVIEW_REVOKED",
      firstAttemptAt: null,
    });
    expect(f.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "helpdesk.customer-email.reply.superseded",
        userId: replacement.userId,
        entityId: original.replyId,
      }),
      expect.anything()
    );
  });

  it.each([from.toUpperCase(), "returns@example.test", "support-test@inbound.corely.one"])(
    "disallows support routing mailbox %s as the customer address",
    async (ownAddress) => {
      const f = fixture();
      f.provider.identity.replyTo = "returns@example.test";
      f.inbox.getReplyContext.mockResolvedValue({
        ...(await f.inbox.getReplyContext()),
        to: ownAddress,
      });
      expect(await f.replyService.list(scope.ticketId, human)).toMatchObject({ addressing: null });
      await expect(
        f.replyService.approve(scope.ticketId, { ...f.input, to: ownAddress }, human)
      ).rejects.toMatchObject({ status: 409 });
      expect(f.events).toHaveLength(0);
    }
  );

  it("does not replace a paused retry after an earlier ambiguous attempt", async () => {
    const f = fixture();
    const { replyId } = await f.approve();
    f.provider.sendEmail.mockRejectedValueOnce(new Error("Missing acknowledgment"));
    await f.dispatch();
    await f.replyService.recover(scope.ticketId, replyId, human);
    f.provider.dispatchEnabled = false;
    await f.dispatch();
    f.provider.dispatchEnabled = true;
    const replacement = { ...human, userId: "replacement-reviewer" };
    f.canReview.mockImplementation(async (_scope, userId) => userId === replacement.userId);
    expect((await f.replyService.list(scope.ticketId, replacement)).replies[0]).toMatchObject({
      status: "PENDING",
      reason: "PAUSED",
      canRecover: false,
    });
    expect(
      (await f.replyService.list(scope.ticketId, replacement)).replies[0].canReplace
    ).toBeUndefined();
    await expect(
      f.replyService.approve(
        scope.ticketId,
        { ...f.input, idempotencyKey: randomUUID() },
        replacement
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(f.provider.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("serializes the approved CC list as Resend CC in the intercepted SDK request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ id: "synthetic-mail" })
    );
    vi.stubGlobal("fetch", fetch);
    try {
      const provider = new ResendSupportEmailReplyProvider(
        new EnvService(
          envSchema.parse({
            DATABASE_URL: "postgresql://localhost/unused",
            SUPPORT_EMAIL_OUTBOUND_ENABLED: "true",
            SUPPORT_EMAIL_OUTBOUND_TENANT_ID: scope.tenantId,
            SUPPORT_EMAIL_OUTBOUND_WORKSPACE_ID: scope.workspaceId,
            SUPPORT_EMAIL_OUTBOUND_FROM: from,
            SUPPORT_EMAIL_OUTBOUND_REPLY_TO: "returns@example.test",
            SUPPORT_EMAIL_OUTBOUND_RESEND_API_KEY: "synthetic-local-only",
            SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET: "whsec_synthetic",
          })
        )
      );
      const cc = ["one@example.test", "two@example.test"];
      await expect(
        provider.sendEmail({
          tenantId: scope.tenantId,
          to: [to],
          cc,
          subject: "Re: Help",
          text: "Synthetic answer",
          replyTo: "returns@example.test",
          idempotencyKey: "support-reply/synthetic",
        })
      ).resolves.toMatchObject({ providerMessageId: "synthetic-mail" });
      expect(fetch).toHaveBeenCalledTimes(1);
      const [endpoint, request] = fetch.mock.calls[0];
      expect(new URL(String(endpoint)).pathname).toBe("/emails");
      expect(JSON.parse(String(request?.body))).toEqual({
        from,
        to: [to],
        cc,
        subject: "Re: Help",
        text: "Synthetic answer",
        reply_to: "returns@example.test",
      });
      expect(new Headers(request?.headers).get("idempotency-key")).toBe("support-reply/synthetic");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("pins and audits the exact CC list and ignores delivery events for copies", async () => {
    const f = fixture();
    const cc = ["one@example.test", "two@example.test"];
    f.routing.replyDefaults.mockResolvedValue(["default@example.test"]);
    expect(await f.replyService.list(scope.ticketId, human)).toMatchObject({
      defaultCc: ["default@example.test"],
    });
    for (const invalid of [
      [to],
      [from],
      ["support-test@inbound.corely.one"],
      ["not-an-address"],
      [cc[0], cc[0].toUpperCase()],
    ]) {
      await expect(async () =>
        f.replyService.approve(scope.ticketId, { ...f.input, cc: invalid }, human)
      ).rejects.toMatchObject({ status: 400 });
    }
    const { replyId } = await f.replyService.approve(scope.ticketId, { ...f.input, cc }, human);
    await expect(
      f.replyService.approve(scope.ticketId, { ...f.input, cc }, human)
    ).resolves.toEqual({ replyId });
    await expect(
      f.replyService.approve(scope.ticketId, { ...f.input, cc: [] }, human)
    ).rejects.toMatchObject({ status: 409 });
    expect(f.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "helpdesk.customer-email.reply.approved",
        metadata: { workspaceId: scope.workspaceId, ticketId: scope.ticketId, cc },
      }),
      expect.anything()
    );
    f.routing.replyDefaults.mockResolvedValue(["new-default@example.test"]);
    await f.dispatch();
    expect(f.provider.sendEmail).toHaveBeenCalledTimes(1);
    expect(f.provider.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: [to], cc }));
    await f.replyService.recordProviderEvent(replyId, {
      ...sentEvent,
      to: [cc[0]],
      status: "delivered",
    });
    await f.replyService.recordProviderEvent(replyId, {
      ...sentEvent,
      to: [cc[1]],
      status: "bounced",
    });
    await f.replyService.recordProviderEvent(replyId, {
      ...sentEvent,
      to: [to, "unapproved@example.test"],
      status: "delivered",
    });
    expect(f.records.get(replyId)).toMatchObject({ status: "ACCEPTED", cc });
    expect((await f.replyService.list(scope.ticketId, human, false)).replies[0]).not.toHaveProperty(
      "cc"
    );
    expect(f.ticket.respondedAt).toBeNull();
    expect(f.inbox.registerOutboundReference).not.toHaveBeenCalled();
    await expect(f.replyService.recover(scope.ticketId, replyId, human)).rejects.toMatchObject({
      status: 409,
    });
    f.canReview.mockResolvedValue(false);
    expect((await f.replyService.list(scope.ticketId, human)).replies[0].cc).toBeUndefined();
    f.canReview.mockResolvedValue(true);
    f.advance(1);
    await f.replyService.recordProviderEvent(replyId, {
      ...sentEvent,
      to: [to, cc[0]],
      status: "delivered",
      occurredAt: "2026-12-30T12:05:00Z",
    });
    expect(f.records.get(replyId)).toMatchObject({
      status: "SENT",
      deliveredAt: "2026-12-30T12:05:00.000Z",
    });
    expect(f.ticket.respondedAt?.toISOString()).toBe("2026-12-30T12:05:00.000Z");
  });

  it("binds a CC-only acknowledgment without marking the customer reached or permitting a retry", async () => {
    const f = fixture();
    const copy = "copy@example.test";
    const { replyId } = await f.replyService.approve(
      scope.ticketId,
      { ...f.input, cc: [copy] },
      human
    );
    f.provider.sendEmail.mockImplementationOnce(async () => {
      await f.replyService.recordProviderEvent(replyId, {
        ...sentEvent,
        to: [copy],
        status: "delivered",
      });
      throw new Error("Send connection closed after the provider received the message");
    });
    await f.dispatch();
    expect(f.records.get(replyId)).toMatchObject({
      providerId: sentEvent.providerId,
      status: "ACCEPTED",
    });
    expect(f.ticket.respondedAt).toBeNull();
    expect(f.inbox.registerOutboundReference).not.toHaveBeenCalled();
    await expect(f.replyService.recover(scope.ticketId, replyId, human)).rejects.toMatchObject({
      status: 409,
    });
    expect(f.provider.sendEmail).toHaveBeenCalledTimes(1);
    f.advance(24);
    await f.replyService.acknowledgeUncertainty(scope.ticketId, replyId, human);
    expect(f.records.get(replyId)).toMatchObject({
      providerId: sentEvent.providerId,
      status: "UNCERTAIN",
    });
  });

  it("keeps an omitted or explicitly empty CC empty despite workspace defaults", async () => {
    for (const supplied of [undefined, []]) {
      const f = fixture();
      f.routing.replyDefaults.mockResolvedValue(["default@example.test"]);
      const { replyId } = await f.replyService.approve(
        scope.ticketId,
        { ...f.input, cc: supplied },
        human
      );
      expect(f.records.get(replyId)?.cc).toEqual([]);
      await f.dispatch();
      expect(f.provider.sendEmail.mock.calls[0]?.[0].cc).toBeUndefined();
    }
  });

  it("requeues aged unclaimed work without allowing the previous generation to dispatch", async () => {
    const f = fixture();
    const { replyId } = await f.approve();
    const old = f.events[0].payload;
    await expect(f.replyService.recover(scope.ticketId, replyId, human)).rejects.toMatchObject({
      status: 409,
    });
    f.advance(0.3);
    expect((await f.replyService.list(scope.ticketId, human)).replies[0].canRecover).toBe(true);
    await f.replyService.recover(scope.ticketId, replyId, human);
    await expect(f.replyService.recover(scope.ticketId, replyId, human)).rejects.toMatchObject({
      status: 409,
    });
    await f.replyService.dispatch(scope.tenantId, old);
    expect(f.provider.sendEmail).not.toHaveBeenCalled();
    await f.dispatch();
    expect(f.provider.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("records manual attention after the retry window without permitting a duplicate", async () => {
    const f = fixture();
    const { replyId } = await f.approve();
    f.provider.sendEmail.mockRejectedValueOnce(new Error("Missing acknowledgment"));
    await f.dispatch();
    f.advance(24);
    await expect(f.replyService.recover(scope.ticketId, replyId, human)).rejects.toMatchObject({
      status: 409,
    });
    expect(
      (await f.replyService.list(scope.ticketId, human)).replies[0].canAcknowledgeUncertainty
    ).toBe(true);
    await f.replyService.acknowledgeUncertainty(scope.ticketId, replyId, human);
    expect(f.records.get(replyId)).toMatchObject({
      status: "UNCERTAIN",
      uncertaintyAcknowledgedAt: "2026-12-31T12:00:00.000Z",
    });
    const another = { ...f.input, idempotencyKey: randomUUID() };
    await expect(f.replyService.approve(scope.ticketId, another, human)).rejects.toMatchObject({
      status: 409,
    });
    expect(f.provider.sendEmail).toHaveBeenCalledTimes(1);
    // A trusted provider failure can reconcile the unresolved attempt.
    await f.replyService.recordProviderEvent(replyId, { ...sentEvent, status: "failed" });
    await expect(f.replyService.approve(scope.ticketId, another, human)).resolves.toHaveProperty(
      "replyId"
    );
  });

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
