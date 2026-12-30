import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  CustomerSupportEmailReceivedEvent,
  SUPPORT_TICKET_MAX_ATTACHMENTS,
  SUPPORT_TICKET_MAX_ATTACHMENT_BYTES,
  SupportEmailIntakeRequestedEvent,
  SupportEmailIntakeRequestedPayloadSchema,
  SupportEmailReviewCommandSchema,
  SupportEmailReviewQuerySchema,
  type SupportEmailIntakeReason,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { z } from "zod";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { clipSupportEmailText } from "../../domain/support-email-text";
import { canonicalSupportMessageId, chooseSupportThread } from "../../domain/support-email-thread";
import { CustomerSupportAccessService } from "../support/customer-support-access.service";
import { CustomerSupportUseCase } from "../support/customer-support.usecase";
import { supportId } from "../support/support-projection";
import {
  SUPPORT_EMAIL_INBOX_STORE,
  SUPPORT_EMAIL_PROVIDER,
  type SupportEmailInboxStore,
  type SupportEmailPayload,
  type SupportEmailProvider,
  type SupportEmailReceipt,
  type SupportEmailReceiptPatch,
} from "./support-email-inbox.port";
import { SupportEmailRouting } from "./support-email-routing";
import type { SupportEmailScope } from "./support-email-store.port";

type PlannedReceipt =
  | { kind: "skip" }
  | { kind: "stop"; patch: SupportEmailReceiptPatch }
  | { kind: "apply"; ticketId: string; initial: boolean; registerMessageId: boolean };
type StagedImage = {
  id: string;
  document: Awaited<ReturnType<CustomerSupportUseCase["stageIncomingImage"]>>;
};
const pageSize = 25;
const stalledAfterMs = 15 * 60_000;

const isStalled = (receipt: SupportEmailReceipt, now: Date) =>
  receipt.status === "PENDING" && now.getTime() - receipt.updatedAt.getTime() >= stalledAfterMs;

@Injectable()
export class SupportEmailInbox {
  constructor(
    private readonly routes: SupportEmailRouting,
    private readonly access: CustomerSupportAccessService,
    private readonly customers: CustomerSupportUseCase,
    @Inject(SUPPORT_EMAIL_INBOX_STORE) private readonly store: SupportEmailInboxStore,
    @Inject(SUPPORT_EMAIL_PROVIDER) private readonly provider: SupportEmailProvider,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async accept(event: { id: string; to: string[] }) {
    if (!z.string().uuid().safeParse(event.id).success) {
      throw new BadRequestException("Invalid inbound email identifier");
    }
    await this.uow.withinTransaction(async (tx) => {
      const route = await this.routes.classifyDelivery(event.to, tx);
      if (!route) {
        return;
      }
      if (route.paused) {
        throw new ServiceUnavailableException("Support email intake is paused");
      }
      const { scope } = route;
      const receiptId = await this.store.admit(scope, event.id, tx);
      if (receiptId) {
        await this.enqueue(scope, receiptId, 0, tx);
      }
    });
  }

  async process(tenantId: string, raw: unknown) {
    const { workspaceId, receiptId, revision } =
      SupportEmailIntakeRequestedPayloadSchema.parse(raw);
    const scope = { tenantId, workspaceId };
    const receipt = await this.pending(scope, receiptId, revision);
    if (!receipt) {
      return;
    }
    if (!(await this.enabled(scope))) {
      await this.stop(scope, receipt, { status: "PAUSED", reason: "INTAKE_PAUSED" });
      return;
    }

    let payload: SupportEmailPayload;
    try {
      payload = receipt.payload ?? (await this.provider.retrieve(receipt.providerEmailId));
    } catch {
      await this.stop(scope, receipt, { status: "FAILED", reason: "PROVIDER_UNAVAILABLE" });
      return;
    }
    const proposed = await this.uow.withinTransaction((tx) =>
      this.plan(scope, receipt, payload, tx)
    );
    if (proposed.kind !== "apply") {
      if (proposed.kind === "stop") {
        await this.stop(scope, receipt, { ...proposed.patch, payload });
      }
      return;
    }

    let attachments: { images: StagedImage[]; skipped: boolean };
    try {
      attachments = await this.stageImages(scope, proposed.ticketId, receipt, payload);
    } catch {
      await this.stop(scope, receipt, {
        status: "FAILED",
        reason: "ATTACHMENT_UNAVAILABLE",
        payload,
      });
      return;
    }
    await this.uow.withinTransaction(async (tx) => {
      const current = await this.plan(scope, receipt, payload, tx);
      if (current.kind !== "apply") {
        if (current.kind === "stop") {
          await this.store.change(
            scope,
            receipt.id,
            receipt.revision,
            { ...current.patch, payload },
            tx
          );
        }
        return;
      }
      if (current.ticketId !== proposed.ticketId) {
        // A referenced receipt finished while images were staged. The outbox can retry safely.
        throw new ConflictException("Support email thread changed during processing");
      }
      if (!payload.from) {
        throw new Error("Cannot apply support email without a sender");
      }
      const changed = await this.store.change(
        scope,
        receipt.id,
        receipt.revision,
        {
          status: "APPLIED",
          reason: attachments.skipped ? "ATTACHMENT_SKIPPED" : null,
          payload,
          originalMessage: current.initial,
        },
        tx
      );
      if (!changed) {
        return;
      }
      const { ticketId } = current;
      let ticketVersion = 0;
      if (current.initial) {
        if (
          !(await this.customers.recordQuestion(
            scope,
            {
              id: ticketId,
              title: payload.subject || "Email without a subject",
              description:
                clipSupportEmailText(payload.body, 4000) || "This email had no message text.",
              contact: payload.from,
              channel: "EMAIL",
              receivedAt: new Date(payload.sentAt),
            },
            null,
            tx
          ))
        ) {
          throw new ConflictException("Support email ticket identity already exists");
        }
      } else {
        ticketVersion = await this.customers.noteIncomingEmail(scope, ticketId, tx);
      }
      if (
        current.registerMessageId &&
        payload.messageId &&
        !(await this.store.registerReference(scope, ticketId, payload.messageId, tx))
      ) {
        throw new ConflictException("Support email message reference changed during processing");
      }
      for (const { id, document } of attachments.images) {
        await this.customers.registerIncomingImage(scope, ticketId, id, document, tx);
      }
      if (!(await this.store.change(scope, receipt.id, receipt.revision + 1, { ticketId }, tx))) {
        throw new ConflictException("Support email receipt changed during processing");
      }
      await this.auditEvent(scope, receipt.id, "applied", "system", tx, ticketId);
      await this.outbox.enqueue(
        {
          tenantId,
          eventType: CustomerSupportEmailReceivedEvent,
          dispatch: "outbox-only",
          payload: { workspaceId, ticketId, receiptId, ticketVersion },
        },
        tx
      );
    });
  }

  async review(raw: unknown, ctx: UseCaseContext) {
    const { scope } = await this.reviewer(ctx);
    const parsed = SupportEmailReviewQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Invalid support email review page");
    }
    const rows = await this.store.review(scope, (parsed.data.page - 1) * pageSize, pageSize + 1);
    const now = this.clock.now();
    return {
      hasMore: rows.length > pageSize,
      items: rows.slice(0, pageSize).map((receipt) => ({
        id: receipt.id,
        revision: receipt.revision,
        status: receipt.status,
        reason: isStalled(receipt, now) ? "PROCESSING_STALLED" : receipt.reason,
        receivedAt: receipt.receivedAt.toISOString(),
        message: receipt.payload && {
          from: receipt.payload.from,
          sentAt: receipt.payload.sentAt,
          subject: receipt.payload.subject,
          excerpt: clipSupportEmailText(receipt.payload.body, 1200),
          senderVerified: receipt.payload.senderVerified,
        },
      })),
    };
  }

  async reviewAction(id: string, raw: unknown, ctx: UseCaseContext) {
    const parsed = SupportEmailReviewCommandSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Invalid support email review action");
    }
    const { action, revision } = parsed.data;
    await this.uow.withinTransaction(async (tx) => {
      const { scope, userId } = await this.reviewer(ctx, tx);
      const receipt = await this.store.get(scope, id, tx);
      if (!receipt) {
        throw new NotFoundException("Support email receipt not found");
      }
      let patch: SupportEmailReceiptPatch = { status: "PENDING", reason: null };
      const unavailable = () =>
        new ConflictException("This support email review action is unavailable");
      if (action === "retry") {
        if (
          receipt.status !== "FAILED" &&
          receipt.status !== "PAUSED" &&
          !isStalled(receipt, this.clock.now())
        ) {
          throw unavailable();
        }
      } else if (action === "continue-without-unavailable-attachments") {
        if (
          receipt.status !== "FAILED" ||
          receipt.reason !== "ATTACHMENT_UNAVAILABLE" ||
          !receipt.payload
        ) {
          throw unavailable();
        }
        patch.payload = { ...receipt.payload, skipUnavailableAttachments: true };
      } else {
        if (receipt.status !== "QUARANTINED" || (action === "release" && !receipt.payload?.from)) {
          throw unavailable();
        }
        patch =
          action === "dismiss"
            ? { status: "DISMISSED", payload: null }
            : { ...patch, released: true };
      }
      if (!(await this.store.change(scope, id, revision, patch, tx))) {
        throw new ConflictException("Support email receipt changed. Refresh and retry.");
      }
      await this.auditEvent(scope, id, action, userId, tx);
      if (action !== "dismiss") {
        await this.enqueue(scope, id, revision + 1, tx);
      }
    });
  }

  appliedMessageCount(scope: SupportEmailScope, ticketId: string, tx?: TransactionContext) {
    return this.store.appliedMessageCount(scope, ticketId, tx);
  }

  async conversation(ticketId: string, ctx: UseCaseContext) {
    const {
      scope: { tenantId, workspaceId },
    } = await this.access.requireOperator(ctx);
    const scope = { tenantId, workspaceId };
    if (!(await this.customers.emailParticipant(scope, ticketId))) {
      throw new NotFoundException("Customer conversation not found");
    }
    const receipts = await this.store.conversation(scope, ticketId);
    return {
      messages: receipts.flatMap((receipt) =>
        receipt.payload?.from
          ? [
              {
                id: receipt.id,
                original: receipt.originalMessage,
                from: receipt.payload.from,
                sentAt: receipt.payload.sentAt,
                subject: receipt.payload.subject,
                body: receipt.payload.body,
                senderVerified: receipt.payload.senderVerified,
                attachmentWarning: receipt.reason === "ATTACHMENT_SKIPPED",
              },
            ]
          : []
      ),
    };
  }

  /** Trusted outbound use cases must still authorize the human and pin the conversation version. */
  async getReplyContext(scope: SupportEmailScope, ticketId: string, tx?: TransactionContext) {
    const receipts = await this.store.conversation(scope, ticketId, tx);
    const initial = receipts.find((receipt) => receipt.originalMessage)?.payload;
    const [latestApplied] = await this.store.latestApplied(scope, ticketId, 1, tx);
    const latest = latestApplied?.payload;
    if (
      !initial?.from ||
      !latest?.from ||
      !initial.senderVerified ||
      !latest.senderVerified ||
      initial.from.email !== latest.from.email
    ) {
      return null;
    }
    const confirmed = await this.store.references(
      scope,
      [...latest.references, ...(latest.messageId ? [latest.messageId] : [])],
      tx
    );
    const ownReferences = new Set(
      confirmed
        .filter((reference) => reference.ticketId === ticketId)
        .map((reference) => reference.messageId)
    );
    return {
      to: initial.from.email,
      subject: latest.subject || initial.subject,
      messageId: latest.messageId && ownReferences.has(latest.messageId) ? latest.messageId : null,
      references: latest.references.filter((reference) => ownReferences.has(reference)),
    };
  }

  /** Register a provider-confirmed outbound reference without accepting arbitrary ticket IDs. */
  async registerOutboundReference(
    scope: SupportEmailScope,
    ticketId: string,
    messageId: string,
    tx: TransactionContext
  ) {
    const canonical = canonicalSupportMessageId(messageId);
    if (!canonical || !(await this.customers.emailParticipant(scope, ticketId, tx))) {
      return false;
    }
    if (await this.store.registerReference(scope, ticketId, canonical, tx)) {
      return true;
    }
    const [existing] = await this.store.references(scope, [canonical], tx);
    return existing?.ticketId === ticketId;
  }

  private async plan(
    scope: SupportEmailScope,
    receipt: SupportEmailReceipt,
    payload: SupportEmailPayload,
    tx: TransactionContext
  ): Promise<PlannedReceipt> {
    if (!(await this.enabled(scope, tx))) {
      return { kind: "stop", patch: { status: "PAUSED", reason: "INTAKE_PAUSED" } };
    }
    if (!(await this.pending(scope, receipt.id, receipt.revision, tx))) {
      return { kind: "skip" };
    }
    const quarantine = (reason: SupportEmailIntakeReason): PlannedReceipt => ({
      kind: "stop",
      patch: { status: "QUARANTINED", reason },
    });
    if (!payload.from || (!receipt.released && payload.quarantineReason)) {
      return quarantine(payload.quarantineReason ?? "SENDER_UNVERIFIED");
    }
    const ids = [
      ...new Set([...payload.references, ...(payload.messageId ? [payload.messageId] : [])]),
    ];
    const references = await this.store.references(scope, ids, tx);
    const collision = references.some((entry) => entry.messageId === payload.messageId);
    const newTicketId = supportId([
      scope.tenantId,
      scope.workspaceId,
      "customer-email",
      receipt.id,
    ]);
    if (receipt.released) {
      // Human release isolates ambiguous mail in a new conversation.
      return { kind: "apply", ticketId: newTicketId, initial: true, registerMessageId: !collision };
    }
    const thread = chooseSupportThread({
      referenced: payload.referenced,
      candidates: references
        .filter((entry) => payload.references.includes(entry.messageId))
        .map((entry) => entry.ticketId),
      messageIdAlreadyUsed: collision,
    });
    if (thread.kind === "quarantine") {
      return quarantine(thread.reason);
    }
    if (thread.kind === "append") {
      const participant = await this.customers.emailParticipant(scope, thread.ticketId, tx);
      if (participant !== payload.from.email) {
        return quarantine("SENDER_MISMATCH");
      }
      return { kind: "apply", ticketId: thread.ticketId, initial: false, registerMessageId: true };
    }
    return { kind: "apply", ticketId: newTicketId, initial: true, registerMessageId: true };
  }

  private async stageImages(
    scope: SupportEmailScope,
    ticketId: string,
    receipt: SupportEmailReceipt,
    payload: SupportEmailPayload
  ) {
    const images: StagedImage[] = [];
    let skipped = Boolean(payload.attachmentsOverflow);
    for (const attachment of payload.attachments) {
      if (attachment.inline) {
        continue;
      }
      const { contentType } = attachment;
      if (
        images.length >= SUPPORT_TICKET_MAX_ATTACHMENTS ||
        attachment.size > SUPPORT_TICKET_MAX_ATTACHMENT_BYTES ||
        (contentType !== "image/png" && contentType !== "image/jpeg")
      ) {
        skipped = true;
        continue;
      }
      const signature =
        contentType === "image/png"
          ? Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
          : Buffer.from([255, 216, 255]);
      try {
        const bytes = await this.provider.download(receipt.providerEmailId, attachment.id);
        if (!bytes) {
          throw new Error("Support screenshot unavailable");
        }
        if (
          bytes.length > SUPPORT_TICKET_MAX_ATTACHMENT_BYTES ||
          !bytes.subarray(0, signature.length).equals(signature)
        ) {
          skipped = true;
          continue;
        }
        images.push({
          id: supportId([ticketId, "support-email-image", receipt.id, attachment.id]),
          document: await this.customers.stageIncomingImage(scope, ticketId, {
            filename: attachment.filename,
            contentType,
            bytes,
          }),
        });
      } catch (error) {
        if (!payload.skipUnavailableAttachments) {
          throw error;
        }
        skipped = true;
      }
    }
    return { images, skipped };
  }

  private async enabled(scope: SupportEmailScope, tx?: TransactionContext) {
    return (await this.routes.canProcess(scope, tx)) && this.access.isEnabled(scope, tx);
  }

  private async pending(
    scope: SupportEmailScope,
    id: string,
    revision: number,
    tx?: TransactionContext
  ) {
    const receipt = await this.store.get(scope, id, tx);
    return receipt?.status === "PENDING" && receipt.revision === revision ? receipt : null;
  }

  private async reviewer(ctx: UseCaseContext, tx?: TransactionContext) {
    const {
      scope: { tenantId, workspaceId },
      userId,
    } = await this.access.requireOperator(ctx, tx);
    const scope = { tenantId, workspaceId };
    if (!(await this.access.canReview(scope, userId, tx))) {
      throw new ForbiddenException("Customer support review permission required");
    }
    return { scope, userId };
  }

  private async stop(
    scope: SupportEmailScope,
    receipt: SupportEmailReceipt,
    patch: SupportEmailReceiptPatch
  ) {
    await this.uow.withinTransaction(async (tx) => {
      if (await this.store.change(scope, receipt.id, receipt.revision, patch, tx)) {
        await this.auditEvent(
          scope,
          receipt.id,
          patch.status?.toLowerCase() ?? "changed",
          "system",
          tx
        );
      }
    });
  }

  private enqueue(
    scope: SupportEmailScope,
    receiptId: string,
    revision: number,
    tx: TransactionContext
  ) {
    return this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: SupportEmailIntakeRequestedEvent,
        payload: { workspaceId: scope.workspaceId, receiptId, revision },
      },
      tx
    );
  }

  private auditEvent(
    scope: SupportEmailScope,
    id: string,
    action: string,
    userId: string,
    tx: TransactionContext,
    ticketId?: string
  ) {
    return this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action: `helpdesk.customer-email.${action}`,
        entityType: "SupportEmailReceipt",
        entityId: id,
        metadata: { workspaceId: scope.workspaceId, ...(ticketId ? { ticketId } : {}) },
      },
      tx
    );
  }
}
