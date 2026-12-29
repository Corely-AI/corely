import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CrmMailDeliveryReceiptSchema,
  CrmMailProviderKindSchema,
  SendCrmMailboxMessageInputSchema,
  type SendCrmMailboxMessageInput,
  type SendCrmDraftMail,
  type CrmMailboxPolicy,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ExternalServiceError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { renderResendTextHtml } from "../../domain/resend-text-html";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
  type CrmMailboxRecord,
} from "../ports/crm-mailbox-repository.port";
import { CRM_EMAIL_SEND_PORT, type EmailSendPort } from "../ports/email-send.port";
import {
  MAIL_DELIVERY_RECEIPT_PORT,
  type MailDeliveryReceiptPort,
  type StoredMailDeliveryReceipt,
  type MailDeliveryOwner,
} from "../ports/mail-delivery-receipt.port";
import { LeadReplyPreviewService } from "./lead-reply-preview.service";
import { CrmMailboxReplyService } from "./crm-mailbox-reply.service";
import { OutreachDeliveryEventsService } from "./outreach-delivery-events.service";
import { MailboxPolicyService } from "./mailbox-policy.service";
import { UnsubscribeLinkService } from "./unsubscribe-link.service";
import {
  CrmAudienceService,
  CrmMailboxOutreachService,
  CrmNoReplyReminderService,
} from "../../../crm";
const RETENTION_MS = 23 * 60 * 60 * 1000;
type Input = SendCrmMailboxMessageInput & {
  savedDraft?: { id: string; fingerprint: string };
};
@Injectable()
export class MailDeliveryService {
  constructor(
    private readonly policies: MailboxPolicyService,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
    @Inject(CRM_EMAIL_SEND_PORT) private readonly sender: EmailSendPort,
    @Inject(MAIL_DELIVERY_RECEIPT_PORT) private readonly receipts: MailDeliveryReceiptPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly audience: CrmAudienceService,
    private readonly links: UnsubscribeLinkService,
    private readonly outreach: CrmMailboxOutreachService,
    private readonly reminders: CrmNoReplyReminderService,
    private readonly events: OutreachDeliveryEventsService,
    private readonly replies: CrmMailboxReplyService,
    private readonly leadReply: LeadReplyPreviewService
  ) {}
  private owner(ctx: UseCaseContext, mailboxId: string): MailDeliveryOwner {
    if (!ctx.tenantId || !ctx.workspaceId || !ctx.userId) {
      throw new ForbiddenError("An authenticated workspace is required");
    }
    return { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, userId: ctx.userId, mailboxId };
  }
  private input(raw: Input, approved: boolean) {
    const input = SendCrmMailboxMessageInputSchema.parse(raw);
    if (!input.idempotencyKey || (approved && !input.approved)) {
      throw new ValidationError("Review and approve the message before sending");
    }
    if (input.to.length + (input.cc?.length ?? 0) + (input.bcc?.length ?? 0) > 100) {
      throw new ValidationError("A message supports at most 100 recipients");
    }
    if (
      input.noReplyReminderHours !== undefined &&
      (input.target?.type !== "lead" ||
        input.to.length !== 1 ||
        input.cc?.length ||
        input.bcc?.length)
    ) {
      throw new ValidationError("No-reply reminders require a lead email to one recipient");
    }
    return {
      ...input,
      ...(raw.savedDraft ? { savedDraft: raw.savedDraft } : {}),
      cc: input.cc ?? [],
      bcc: input.bcc ?? [],
      html: input.html || undefined,
      text: input.text || undefined,
    };
  }
  private id(owner: MailDeliveryOwner, key: string) {
    return stableDigest({ owner, key });
  }
  private fingerprint(input: Input) {
    const {
      idempotencyKey: _key,
      approved: _approved,
      expectedReceiptVersion: _version,
      ...payload
    } = input;
    return stableDigest(payload);
  }
  private renderResendOutreach(input: Input, providerKind: string, hasOutreach: boolean): Input {
    return providerKind === "resend" && hasOutreach && !input.html && input.text
      ? { ...input, html: renderResendTextHtml(input.text) }
      : input;
  }
  private reviewedInput(input: Input, receipt: StoredMailDeliveryReceipt): Input | null {
    if (this.fingerprint(input) === receipt.fingerprint) {
      return input;
    }
    const rendered = this.renderResendOutreach(input, receipt.providerKind, !!receipt.outreach);
    return rendered !== input && this.fingerprint(rendered) === receipt.fingerprint
      ? rendered
      : null;
  }

  private async recipients(
    input: Input,
    policy: CrmMailboxPolicy,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ) {
    const addresses = [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])];
    if (addresses.some((address) => policy.blockedRecipients.includes(address.toLowerCase()))) {
      throw new ForbiddenError("A recipient is blocked for this mailbox");
    }
    // The workspace suppression list applies to every CRM mailbox.
    await this.audience.assertSendable(
      { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId as string },
      addresses,
      tx
    );
    if (input.savedDraft) {
      await this.audience.assertDraftEmailPermission(
        ctx.tenantId,
        addresses,
        input.recipientPartyId,
        tx
      );
    }
  }
  private view(receipt: StoredMailDeliveryReceipt, policyVersion: number) {
    const available =
      Date.parse(receipt.expiresAt) > this.clock.now().getTime() &&
      receipt.attempts < 3 &&
      receipt.policyVersion === policyVersion;
    const idle =
      !receipt.leaseUntil || Date.parse(receipt.leaseUntil) <= this.clock.now().getTime();
    const state = receipt.state === "SENDING" && idle ? "UNCERTAIN" : receipt.state;
    const visibleState =
      !available &&
      (state === "PREPARED" || state === "UNCERTAIN") &&
      Date.parse(receipt.expiresAt) <= this.clock.now().getTime()
        ? "EXPIRED"
        : state;
    return CrmMailDeliveryReceiptSchema.strip().parse({
      ...receipt,
      state: visibleState,
      canRetry:
        receipt.state === "ACCEPTED" ||
        (available &&
          (receipt.state === "PREPARED" ||
            (receipt.providerKind === "resend" &&
              idle &&
              (receipt.state === "UNCERTAIN" || receipt.state === "SENDING")))),
    });
  }
  private async write(
    owner: MailDeliveryOwner,
    receipt: StoredMailDeliveryReceipt,
    tx: TransactionContext
  ) {
    await this.receipts.save(owner, receipt, tx);
    const payload = {
      workspaceId: owner.workspaceId,
      mailboxId: owner.mailboxId,
      userId: owner.userId,
      receiptId: receipt.id,
      state: receipt.state,
      version: receipt.version,
    };
    await this.audit.log(
      {
        tenantId: owner.tenantId,
        userId: owner.userId,
        action: "crm.mail.delivery." + receipt.state.toLowerCase(),
        entityType: "crm.mail.delivery",
        entityId: receipt.id,
        metadata: payload,
      },
      tx
    );
    await this.outbox.enqueue(
      { tenantId: owner.tenantId, eventType: "crm.mail.delivery.changed", payload },
      tx
    );
  }
  private async assertReminderHistory(
    ctx: UseCaseContext,
    mailbox: CrmMailboxRecord,
    now: Date,
    tx: TransactionContext
  ) {
    // Send-only connections have no received mail to check when the reminder is due.
    if (!(await this.policies.readsInbox(ctx.tenantId, mailbox.integrationConnectionId))) {
      return;
    }
    const policy = await this.policies.assert(ctx, mailbox.id, "read", tx);
    if (policy.syncSince && Date.parse(policy.syncSince) > now.getTime()) {
      throw new ForbiddenError("The approved mailbox history does not cover this reminder");
    }
  }
  private async ensure(
    input: Input,
    ctx: UseCaseContext,
    policy: CrmMailboxPolicy,
    mailbox: CrmMailboxRecord,
    reviewing = false
  ) {
    const owner = this.owner(ctx, input.mailboxId),
      id = this.id(owner, input.idempotencyKey);
    return this.uow.withinTransaction(async (tx) => {
      await this.receipts.lock(owner, id, tx);
      const current = await this.receipts.get(owner, id, tx);
      const now = this.clock.now();
      const refreshDraftReview =
        reviewing &&
        input.savedDraft &&
        current?.attempts === 0 &&
        (current.policyVersion !== policy.version ||
          Date.parse(current.expiresAt) <= now.getTime());
      if (current) {
        if (!this.reviewedInput(input, current)) {
          throw new ConflictError("This review belongs to a different message");
        }
        if (reviewing && input.noReplyReminderHours !== undefined && current.state === "PREPARED") {
          await this.assertReminderHistory(ctx, mailbox, this.clock.now(), tx);
        }
        if (!refreshDraftReview) {
          return current;
        }
      }
      if (input.savedDraft && !reviewing) {
        throw new ConflictError("Review the saved draft before approving the send");
      }
      await this.recipients(input, policy, ctx, tx);
      const fresh = await this.policies.assert(ctx, input.mailboxId, "send", tx);
      if (fresh.version !== policy.version) {
        throw new ConflictError("Mailbox access changed; review the message again");
      }
      await this.replies.resolve(ctx, input, mailbox.providerKind, tx);
      const outreach = input.target
        ? await this.outreach.resolve(ctx, input.target, input.to, input.recipientPartyId, tx)
        : undefined;
      if (input.noReplyReminderHours !== undefined && outreach?.leadId) {
        await this.reminders.assertCanSchedule(ctx, outreach.leadId, tx);
        await this.assertReminderHistory(ctx, mailbox, now, tx);
      }
      const providerKind = CrmMailProviderKindSchema.parse(mailbox.providerKind);
      const reviewed = this.renderResendOutreach(input, providerKind, !!outreach);
      const receipt: StoredMailDeliveryReceipt = {
        id,
        state: "PREPARED",
        outreach,
        version: (current?.version ?? 0) + 1,
        providerKind,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + RETENTION_MS).toISOString(),
        firstAttemptAt: null,
        acceptedAt: null,
        attempts: 0,
        messageId: null,
        fingerprint: this.fingerprint(reviewed),
        policyVersion: policy.version,
        leaseId: null,
        leaseUntil: null,
        providerMessageId: null,
      };
      await this.write(owner, receipt, tx);
      return receipt;
    });
  }
  private async mailbox(ctx: UseCaseContext, mailboxId: string) {
    const mailbox = await this.mailboxes.findMailboxById(ctx.tenantId, mailboxId);
    if (!mailbox || mailbox.workspaceId !== ctx.workspaceId) {
      throw new NotFoundError("Mailbox not found");
    }
    return mailbox;
  }
  private async draftInput(ctx: UseCaseContext, mailboxId: string, draftId: string) {
    const { content: draft, receiptId } = await this.outreach.readEmailDraft(ctx, draftId);
    const fingerprint = stableDigest(draft);
    const idempotencyKey = `draft:${stableDigest({ mailboxId, draftId, fingerprint })}`;
    if (receiptId && receiptId !== this.id(this.owner(ctx, mailboxId), idempotencyKey)) {
      throw new ConflictError("This draft already has a send attempt. Check its delivery status.");
    }
    return {
      ...draft,
      mailboxId,
      savedDraft: { id: draftId, fingerprint },
      idempotencyKey,
    };
  }

  async reviewDraft(ctx: UseCaseContext, mailboxId: string, draftId: string) {
    const input = await this.draftInput(ctx, mailboxId, draftId);
    const receipt = await this.prepare(input, ctx);
    const review = { idempotencyKey: input.idempotencyKey, receipt };
    if (receipt.state === "ACCEPTED" || receipt.state === "RECORDED") {
      return review;
    }
    const mailbox = await this.mailbox(ctx, mailboxId);
    return {
      ...review,
      from: mailbox.address,
      to: input.to,
      cc: input.cc,
      subject: input.subject,
      text: input.text,
    };
  }

  async sendDraft(
    ctx: UseCaseContext,
    mailboxId: string,
    draftId: string,
    approval: SendCrmDraftMail
  ) {
    const input = await this.draftInput(ctx, mailboxId, draftId);
    if (approval.idempotencyKey !== input.idempotencyKey) {
      throw new ConflictError("The email draft changed. Review it again before sending.");
    }
    const { receipt } = await this.send({ ...input, ...approval }, ctx);
    return receipt;
  }

  async prepare(raw: Input, ctx: UseCaseContext) {
    const input = this.input(raw, false),
      policy = await this.policies.assert(ctx, input.mailboxId, "send");
    await this.leadReply.assertDelivery(ctx, input);
    const receipt = await this.ensure(
      input,
      ctx,
      policy,
      await this.mailbox(ctx, input.mailboxId),
      true
    );
    if (!input.savedDraft || (receipt.state !== "ACCEPTED" && receipt.state !== "RECORDED")) {
      await this.recipients(input, policy, ctx);
    }
    return this.view(receipt, policy.version);
  }
  async status(ctx: UseCaseContext, mailboxId: string, key: string) {
    const policy = await this.policies.assert(ctx, mailboxId, "send"),
      owner = this.owner(ctx, mailboxId);
    const receipt = await this.receipts.get(owner, this.id(owner, key));
    if (!receipt) {
      throw new NotFoundError("Delivery receipt not found");
    }
    return this.view(receipt, policy.version);
  }
  private async claim(input: Input, ctx: UseCaseContext, receipt: StoredMailDeliveryReceipt) {
    const owner = this.owner(ctx, input.mailboxId);
    return this.uow.withinTransaction(async (tx) => {
      await this.receipts.lock(owner, receipt.id, tx);
      const current = await this.receipts.get(owner, receipt.id, tx);
      if (!current) {
        throw new NotFoundError("Delivery receipt not found");
      }
      if (current.state === "RECORDED" || current.state === "ACCEPTED") {
        return { receipt: current, claimed: false };
      }
      const now = this.clock.now();
      if (
        current.state === "SENDING" &&
        current.leaseUntil &&
        Date.parse(current.leaseUntil) > now.getTime()
      ) {
        throw new ConflictError("The delivery attempt is still in progress");
      }
      if (
        input.expectedReceiptVersion !== undefined &&
        current.version !== input.expectedReceiptVersion
      ) {
        throw new ConflictError("Review the current delivery status before retrying");
      }
      if (current.state === "EXPIRED" || Date.parse(current.expiresAt) <= now.getTime()) {
        const expired: StoredMailDeliveryReceipt = {
          ...current,
          state: "EXPIRED",
          version: current.version + 1,
          leaseUntil: null,
        };
        await this.write(owner, expired, tx);
        return { receipt: expired, claimed: false };
      }
      if (current.attempts >= 3 || (current.attempts > 0 && current.providerKind !== "resend")) {
        if (current.state === "UNCERTAIN") {
          return { receipt: current, claimed: false };
        }
        const uncertain: StoredMailDeliveryReceipt = {
          ...current,
          state: "UNCERTAIN",
          version: current.version + 1,
          leaseUntil: null,
        };
        await this.write(owner, uncertain, tx);
        return { receipt: uncertain, claimed: false };
      }
      const policy = await this.policies.assert(ctx, input.mailboxId, "send", tx);
      if (policy.version !== current.policyVersion) {
        throw new ConflictError("Mailbox access changed; create a new message review");
      }
      await this.recipients(input, policy, ctx, tx);
      if (input.target) {
        const links = await this.outreach.resolve(
          ctx,
          input.target,
          input.to,
          input.recipientPartyId,
          tx
        );
        if (input.noReplyReminderHours !== undefined && links.leadId) {
          await this.reminders.assertCanSchedule(ctx, links.leadId, tx);
          await this.assertReminderHistory(ctx, await this.mailbox(ctx, owner.mailboxId), now, tx);
        }
        if (stableDigest(links) !== stableDigest(current.outreach)) {
          throw new ConflictError("CRM recipient or record changed; review the message again");
        }
      }
      if (input.savedDraft) {
        await this.outreach.claimEmailDraft(
          ctx,
          { ...input.savedDraft, receiptId: current.id, mailboxId: owner.mailboxId },
          now,
          tx
        );
      }
      const claimed: StoredMailDeliveryReceipt = {
        ...current,
        state: "SENDING",
        version: current.version + 1,
        attempts: current.attempts + 1,
        firstAttemptAt: current.firstAttemptAt ?? now.toISOString(),
        leaseId: randomUUID(),
        leaseUntil: new Date(now.getTime() + 60_000).toISOString(),
      };
      const resendUnsubscribeHeaders =
        current.providerKind === "resend"
          ? await this.resendUnsubscribeHeaders(owner, current.id, input, tx)
          : undefined;
      await this.write(owner, claimed, tx);
      return { receipt: claimed, claimed: true, resendUnsubscribeHeaders };
    });
  }
  private async resendUnsubscribeHeaders(
    owner: MailDeliveryOwner,
    id: string,
    input: Input,
    tx: TransactionContext
  ) {
    const recipients = [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])];
    if (recipients.length !== 1) {
      return undefined;
    }
    const stored = await this.receipts.getResendUnsubscribeHeaders(owner, id, tx);
    if (stored) {
      return stored;
    }
    const headers =
      this.links.headers({
        tenantId: owner.tenantId,
        workspaceId: owner.workspaceId,
        email: recipients[0],
      }) ?? {};
    // Resend retries must reuse the opaque link generated for the first provider attempt.
    await this.receipts.saveResendUnsubscribeHeaders(owner, id, headers, tx);
    return headers;
  }
  private async accepted(
    owner: MailDeliveryOwner,
    claimed: StoredMailDeliveryReceipt,
    inputFingerprint: string,
    providerMessageId?: string,
    providerThreadId?: string
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.receipts.lock(owner, claimed.id, tx);
      const current = await this.receipts.get(owner, claimed.id, tx);
      if (!current || current.leaseId !== claimed.leaseId) {
        throw new ConflictError("Delivery confirmation changed; refresh its status");
      }
      if (current.state === "RECORDED" || current.state === "ACCEPTED") {
        return current;
      }
      const receipt: StoredMailDeliveryReceipt = {
        ...current,
        state: "ACCEPTED",
        // Recording uses the original input, including when a previous API revision recovers it.
        fingerprint: inputFingerprint,
        version: current.version + 1,
        acceptedAt: this.clock.now().toISOString(),
        providerMessageId: providerMessageId || "accepted:" + current.id,
        providerThreadId,
        leaseUntil: null,
      };
      await this.write(owner, receipt, tx);
      return receipt;
    });
  }
  private async failed(
    ctx: UseCaseContext,
    owner: MailDeliveryOwner,
    claimed: StoredMailDeliveryReceipt,
    started: boolean,
    savedDraft: Input["savedDraft"]
  ) {
    await this.uow.withinTransaction(async (tx) => {
      await this.receipts.lock(owner, claimed.id, tx);
      const current = await this.receipts.get(owner, claimed.id, tx);
      if (!current || current.leaseId !== claimed.leaseId || current.state !== "SENDING") {
        return;
      }
      const reset = !started && current.attempts === 1;
      if (reset && savedDraft) {
        await this.outreach.releaseEmailDraft(
          ctx,
          { id: savedDraft.id, receiptId: current.id },
          this.clock.now(),
          tx
        );
      }
      await this.write(
        owner,
        {
          ...current,
          state: reset ? "PREPARED" : "UNCERTAIN",
          version: current.version + 1,
          attempts: reset ? 0 : current.attempts,
          firstAttemptAt: reset ? null : current.firstAttemptAt,
          leaseUntil: null,
        },
        tx
      );
    });
  }
  private async complete(
    owner: MailDeliveryOwner,
    receipt: StoredMailDeliveryReceipt,
    input: Input,
    ctx: UseCaseContext,
    mailbox: CrmMailboxRecord
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.receipts.lock(owner, receipt.id, tx);
      const current = await this.receipts.get(owner, receipt.id, tx);
      if (!current || (current.state !== "ACCEPTED" && current.state !== "RECORDED")) {
        throw new ConflictError("Delivery confirmation is unavailable");
      }
      if (current.messageId) {
        const message = await this.mailboxes.findMessageById(
          owner.tenantId,
          owner.workspaceId,
          owner.mailboxId,
          current.messageId,
          tx
        );
        if (message) {
          return { message, receipt: current };
        }
      }
      if (!current.providerMessageId || !current.acceptedAt) {
        throw new ConflictError("Delivery confirmation is incomplete");
      }
      const reconcile =
        current.outreach && ["google_gmail", "microsoft_graph_mail"].includes(mailbox.providerKind);
      if (reconcile) {
        await this.mailboxes.lockSync(owner.tenantId, owner.workspaceId, owner.mailboxId, tx);
      }
      const message = await this.mailboxes.createOutgoingMessage(
        {
          tenantId: owner.tenantId,
          workspaceId: owner.workspaceId,
          mailboxId: owner.mailboxId,
          externalMessageId: current.providerMessageId,
          externalThreadId: current.providerThreadId,
          acceptedAt: current.acceptedAt,
          subject: input.subject,
          from: mailbox.address,
          bodyPreview: current.outreach ? input.text?.slice(0, 2000) : undefined,
          to: input.to.map((email) => ({ email })),
          cc: (input.cc ?? []).map((email) => ({ email })),
          bcc: (input.bcc ?? []).map((email) => ({ email })),
        },
        tx
      );
      if (current.outreach) {
        const resendId = mailbox.providerKind === "resend" ? current.providerMessageId : undefined;
        const deliveryStatus = resendId ? await this.events.read(owner, resendId, tx) : "SENT";
        await this.outreach.record(
          ctx,
          tx,
          current.outreach,
          {
            id: message.id,
            mailboxId: owner.mailboxId,
            sentAt: current.acceptedAt,
            resendId,
          },
          deliveryStatus,
          input.noReplyReminderHours !== undefined
            ? { intervalHours: input.noReplyReminderHours, recipient: input.to[0] }
            : undefined,
          input.savedDraft ? { id: input.savedDraft.id, receiptId: current.id } : undefined
        );
      }
      if (reconcile) {
        await this.mailboxes.reconcileSyncedOutcomes(
          owner.tenantId,
          owner.workspaceId,
          message,
          {
            onReply: (originalId, reply, tx) =>
              this.outreach.recordReply(ctx, originalId, reply, tx),
            onBounce: (originalId, receivedAt, tx) =>
              this.outreach.recordBounce(owner, owner.mailboxId, originalId, receivedAt, tx),
          },
          tx
        );
      }
      const recorded: StoredMailDeliveryReceipt = {
        ...current,
        state: "RECORDED",
        messageId: message.id,
        version: current.version + 1,
      };
      await this.write(owner, recorded, tx);
      return { message, receipt: recorded };
    });
  }
  async finishLeadReply(raw: Input, ctx: UseCaseContext) {
    const input = this.input(raw, true);
    await this.policies.assert(ctx, input.mailboxId, "send");
    const owner = this.owner(ctx, input.mailboxId);
    const receipt = await this.receipts.get(owner, this.id(owner, input.idempotencyKey));
    if (
      !receipt ||
      !this.reviewedInput(input, receipt) ||
      (receipt.state !== "ACCEPTED" && receipt.state !== "RECORDED")
    ) {
      throw new ConflictError("An accepted delivery is required to finish recording");
    }
    const mailbox = await this.mailbox(ctx, input.mailboxId);
    const result = await this.complete(owner, receipt, input, ctx, mailbox);
    const policy = await this.policies.assert(ctx, input.mailboxId, "send");
    return this.view(result.receipt, policy.version);
  }

  async send(raw: Input, ctx: UseCaseContext) {
    const input = this.input(raw, true),
      policy = await this.policies.assert(ctx, input.mailboxId, "send");
    const owner = this.owner(ctx, input.mailboxId),
      mailbox = await this.mailbox(ctx, input.mailboxId);
    const prepared = await this.ensure(input, ctx, policy, mailbox),
      claim = await this.claim(input, ctx, prepared);
    let receipt = claim.receipt;
    if (claim.claimed) {
      let started = false;
      try {
        const fresh = await this.policies.assert(ctx, input.mailboxId, "send");
        if (fresh.version !== receipt.policyVersion || !fresh.connectionFingerprint) {
          throw new ConflictError("Mailbox access changed; review the message again");
        }
        const reviewed = this.reviewedInput(input, receipt);
        if (!reviewed) {
          throw new ConflictError("This review belongs to a different message");
        }
        const reply = await this.replies.resolve(ctx, input, mailbox.providerKind);
        await this.leadReply.assertDelivery(ctx, input);
        const only = [...input.to, ...input.cc, ...input.bcc];
        const scope = { tenantId: owner.tenantId, workspaceId: owner.workspaceId };
        const unsubscribeHeaders =
          mailbox.providerKind === "resend"
            ? claim.resendUnsubscribeHeaders
            : only.length === 1
              ? this.links.headers({ ...scope, email: only[0] })
              : undefined;
        if (input.savedDraft) {
          await this.recipients(input, fresh, ctx);
        }
        // `started` turns true only when the provider is about to receive the message. A failure
        // before that (such as a Gmail / Microsoft 365 token refresh) leaves the delivery
        // retryable under the same key instead of uncertain.
        const result = await this.sender.send(
          {
            mailboxId: mailbox.id,
            tenantId: owner.tenantId,
            connectionId: mailbox.integrationConnectionId,
            providerKind: mailbox.providerKind,
            from: mailbox.address,
            replyMessageId: reply?.externalMessageId,
            replyThreadId: reply?.externalThreadId,
            to: input.to,
            cc: input.cc,
            bcc: input.bcc,
            subject: input.subject,
            html: reviewed.html,
            text: input.text,
            idempotencyKey: "crm-mail/" + receipt.id,
            expectedConnectionFingerprint: fresh.connectionFingerprint,
            // One-click unsubscribe needs a single addressee; group messages go without it.
            headers: {
              ...(reply?.internetMessageId
                ? { "In-Reply-To": reply.internetMessageId, References: reply.internetMessageId }
                : {}),
              ...unsubscribeHeaders,
              ...(mailbox.providerKind === "microsoft_graph_mail" && receipt.outreach
                ? { "x-corely-outreach": receipt.id }
                : {}),
            },
            tags: [
              { name: "crm_tenant", value: scope.tenantId },
              { name: "crm_workspace", value: scope.workspaceId },
              ...(receipt.outreach ? [{ name: "crm_outreach", value: "true" }] : []),
            ],
          },
          {
            onSubmit: () => {
              started = true;
            },
          }
        );
        // A returned send was submitted, whether or not the sender reported it beforehand.
        started = true;
        receipt = await this.accepted(
          owner,
          receipt,
          this.fingerprint(input),
          result.providerMessageId,
          result.providerThreadId ?? reply?.externalThreadId
        );
      } catch (error) {
        await this.failed(ctx, owner, receipt, started, input.savedDraft);
        if (error instanceof ForbiddenError || error instanceof ValidationError) {
          throw error;
        }
        if (
          !started &&
          input.leadReplyPreview &&
          (error instanceof ConflictError || error instanceof NotFoundError)
        ) {
          throw error;
        }
        if (!started && error instanceof ExternalServiceError) {
          // Nothing reached the provider: report its error, which says the send can be retried.
          throw error;
        }
        throw new ConflictError(
          "Delivery could not be confirmed. Check its status before trying again"
        );
      }
    }
    if (receipt.state !== "ACCEPTED" && receipt.state !== "RECORDED") {
      throw new ConflictError(
        "Delivery could not be confirmed. Check the mailbox before creating another message"
      );
    }
    const result = await this.complete(owner, receipt, input, ctx, mailbox);
    const current = await this.policies.assert(ctx, input.mailboxId, "send");
    return {
      message: { ...result.message, bcc: [], bodyPreview: null, snippet: null },
      receipt: this.view(result.receipt, current.version),
    };
  }
}
