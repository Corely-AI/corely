import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  CancelCrmMailBatchSchema,
  CreateCrmMailBatchSchema,
  PreviewCrmMailBatchSchema,
  SendCrmMailBatchSchema,
  type CrmMailBatch,
  type CrmMailBatchCounts,
  type CrmMailBatchPreview,
  type CrmMailBatchRecipientStatus,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type TransactionalIdempotencyPort,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CrmAudienceService, CrmJobAccessService } from "../../../crm";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  renderMergeFields,
  unknownMergeFields,
  usesUnsubscribeUrl,
  withUnsubscribeFooter,
  type MergeValues,
} from "../../domain/merge-fields";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { CRM_EMAIL_SEND_PORT, type EmailSendPort } from "../ports/email-send.port";
import {
  MAIL_BATCH_REPOSITORY,
  emptyMailBatchCounts,
  type MailBatchRepositoryPort,
  type MailBatchScope,
  type StoredMailBatch,
  type StoredMailBatchRecipient,
} from "../ports/mail-batch-repository.port";
import { MailboxPolicyService } from "./mailbox-policy.service";
import { UnsubscribeLinkService } from "./unsubscribe-link.service";

const BATCH_PERMISSIONS = [
  "crm.mail.batch",
  "crm.mail.send",
  "crm.deals.read",
  "party.customers.read",
] as const;
const LEASE_MS = 5 * 60_000;
const DISPATCH_INTERVAL_MS = 60_000;
const DUPLICATE_CHAIN_WINDOW_MS = DISPATCH_INTERVAL_MS - 10_000;
const MAX_RESEND_ATTEMPTS = 3;

const outcomeStatus = {
  EMAILABLE: "PENDING",
  SUPPRESSED: "SKIPPED_SUPPRESSED",
  NOT_PERMITTED: "SKIPPED_NOT_PERMITTED",
  NO_EMAIL: "SKIPPED_NO_EMAIL",
} as const satisfies Record<string, CrmMailBatchRecipientStatus>;

/**
 * Batch email: one reviewed message per contact in a segment. A batch is a draft until an
 * authorized user approves it; approval fixes the recipient list, and a background dispatch
 * sends at most `ratePerMinute` messages a minute, each to exactly one external recipient.
 */
@Injectable()
export class MailBatchService {
  private readonly logger = new Logger(MailBatchService.name);

  constructor(
    private readonly access: CrmJobAccessService,
    private readonly audience: CrmAudienceService,
    private readonly policies: MailboxPolicyService,
    private readonly links: UnsubscribeLinkService,
    @Inject(MAIL_BATCH_REPOSITORY) private readonly batches: MailBatchRepositoryPort,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
    @Inject(CRM_EMAIL_SEND_PORT) private readonly sender: EmailSendPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  private async view(batch: StoredMailBatch): Promise<CrmMailBatch> {
    const counts = (await this.batches.counts(batch, [batch.id])).get(batch.id);
    return this.toView(batch, counts ?? emptyMailBatchCounts());
  }

  private toView(batch: StoredMailBatch, counts: CrmMailBatchCounts): CrmMailBatch {
    return {
      id: batch.id,
      mailboxId: batch.mailboxId,
      segmentId: batch.segmentId,
      segmentName: batch.segmentName,
      subject: batch.subject,
      text: batch.text,
      html: batch.html,
      status: batch.status,
      ratePerMinute: batch.ratePerMinute,
      counts,
      createdByUserId: batch.createdByUserId,
      approvedByUserId: batch.approvedByUserId,
      approvedAt: batch.approvedAt?.toISOString() ?? null,
      completedAt: batch.completedAt?.toISOString() ?? null,
      createdAt: batch.createdAt.toISOString(),
      updatedAt: batch.updatedAt.toISOString(),
    };
  }

  private async fact(
    scope: MailBatchScope,
    userId: string | null,
    action: string,
    batchId: string,
    metadata: Record<string, unknown>,
    tx: TransactionContext
  ) {
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId: userId ?? "system",
        action,
        entityType: "crm.mail.batch",
        entityId: batchId,
        metadata: { workspaceId: scope.workspaceId, ...metadata },
      },
      tx
    );
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: action,
        payload: { workspaceId: scope.workspaceId, userId, entityId: batchId },
      },
      tx
    );
  }

  private async find(scope: MailBatchScope, id: string, tx?: TransactionContext) {
    const batch = await this.batches.findById(scope, id, tx);
    if (!batch) {
      throw new NotFoundError("Batch not found");
    }
    return batch;
  }

  private async mailbox(scope: MailBatchScope, mailboxId: string) {
    const mailbox = await this.mailboxes.findMailboxById(scope.tenantId, mailboxId);
    if (!mailbox || mailbox.workspaceId !== scope.workspaceId) {
      throw new NotFoundError("Mailbox not found");
    }
    return mailbox;
  }

  private requireLinks() {
    if (!this.links.configured()) {
      throw new ValidationError(
        "Batch email needs unsubscribe links. Set CRM_MAIL_UNSUBSCRIBE_SECRET and API_BASE_URL."
      );
    }
  }

  /** Renders one message for one contact. */
  private render(batch: Pick<StoredMailBatch, "subject" | "text" | "html">, values: MergeValues) {
    return {
      subject: renderMergeFields(batch.subject, values, "subject"),
      text: batch.text?.trim()
        ? renderMergeFields(
            withUnsubscribeFooter(batch.text, "text", usesUnsubscribeUrl(batch.text)),
            values,
            "text"
          )
        : null,
      html: batch.html?.trim()
        ? renderMergeFields(
            withUnsubscribeFooter(batch.html, "html", usesUnsubscribeUrl(batch.html)),
            values,
            "html"
          )
        : null,
    };
  }

  async create(ctx: UseCaseContext, raw: unknown) {
    const input = CreateCrmMailBatchSchema.parse(raw);
    const actor = await this.access.assert(ctx, BATCH_PERMISSIONS);
    this.requireLinks();
    const unknown = unknownMergeFields(
      [input.subject, input.text ?? "", input.html ?? ""].join("\n")
    );
    if (unknown.length) {
      throw new ValidationError(`Unknown merge fields: ${unknown.join(", ")}`);
    }
    await this.policies.assert(ctx, input.mailboxId, "send");
    await this.mailbox(actor, input.mailboxId);
    const segment = await this.audience.findSegment(actor, input.segmentId);
    const content = {
      mailboxId: input.mailboxId,
      segmentId: input.segmentId,
      subject: input.subject,
      text: input.text?.trim() ? input.text : null,
      html: input.html?.trim() ? input.html : null,
      ratePerMinute: input.ratePerMinute,
    };
    const batch = await this.uow.withinTransaction(async (tx) => {
      await this.batches.lock(actor, "key:" + input.idempotencyKey, tx);
      const existing = await this.batches.findByKey(actor, input.idempotencyKey, tx);
      if (existing) {
        const { mailboxId, segmentId, subject, text, html, ratePerMinute } = existing;
        if (
          stableDigest({ mailboxId, segmentId, subject, text, html, ratePerMinute }) !==
          stableDigest(content)
        ) {
          throw new ConflictError("This key already created a different batch");
        }
        return existing;
      }
      const created = await this.batches.create(
        {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          ...content,
          segmentName: segment.name,
          idempotencyKey: input.idempotencyKey,
          createdByUserId: actor.userId,
        },
        tx
      );
      await this.fact(
        actor,
        actor.userId,
        "crm.mail.batch.created",
        created.id,
        {
          segmentId: segment.id,
          mailboxId: input.mailboxId,
        },
        tx
      );
      return created;
    });
    return this.view(batch);
  }

  async list(ctx: UseCaseContext) {
    const actor = await this.access.assert(ctx, BATCH_PERMISSIONS);
    const batches = await this.batches.list(actor);
    const counts = await this.batches.counts(
      actor,
      batches.map((batch) => batch.id)
    );
    return {
      items: batches.map((batch) =>
        this.toView(batch, counts.get(batch.id) ?? emptyMailBatchCounts())
      ),
    };
  }

  async get(ctx: UseCaseContext, id: string) {
    const actor = await this.access.assert(ctx, BATCH_PERMISSIONS);
    return this.view(await this.find(actor, id));
  }

  async preview(ctx: UseCaseContext, id: string, raw: unknown): Promise<CrmMailBatchPreview> {
    const input = PreviewCrmMailBatchSchema.parse(raw ?? {});
    const actor = await this.access.assert(ctx, BATCH_PERMISSIONS);
    const batch = await this.find(actor, id);
    await this.policies.assert(ctx, batch.mailboxId, "send");
    const { members, summary } = await this.audience.segmentAudience(actor, batch.segmentId);
    const member = input.partyId
      ? members.find((candidate) => candidate.id === input.partyId)
      : members.find((candidate) => candidate.outcome === "EMAILABLE");
    if (input.partyId && !member) {
      throw new NotFoundError("That contact is not in the segment");
    }
    const sample =
      member?.email && member
        ? {
            partyId: member.id,
            to: member.email,
            ...this.render(batch, {
              firstName: member.firstName,
              lastName: member.lastName,
              displayName: member.displayName,
              email: member.email,
              companyName: member.organizationName,
              unsubscribeUrl:
                this.links.url({ ...actor, email: member.email }) ?? "{{unsubscribeUrl}}",
            }),
          }
        : null;
    return { batch: await this.view(batch), audience: summary, sample };
  }

  /** The approval step: fixes the recipients and starts sending. */
  async send(ctx: UseCaseContext, id: string, raw: unknown) {
    const input = SendCrmMailBatchSchema.parse(raw);
    const actor = await this.access.assert(ctx, BATCH_PERMISSIONS);
    this.requireLinks();
    const draft = await this.find(actor, id);
    await this.policies.assert(ctx, draft.mailboxId, "send");
    const approved = await this.commands.runTransactional(
      JSON.stringify([
        "crm.mail.batch.send",
        actor.tenantId,
        actor.workspaceId,
        id,
        input.idempotencyKey,
      ]),
      async (tx) => {
        await this.batches.lock(actor, id, tx);
        const batch = await this.find(actor, id, tx);
        if (batch.status !== "DRAFT") {
          throw new ConflictError("This batch was already approved or canceled");
        }
        await this.access.assert(ctx, BATCH_PERMISSIONS, tx);
        await this.policies.assert(ctx, batch.mailboxId, "send", tx);
        const { members, summary } = await this.audience.segmentAudience(actor, batch.segmentId);
        if (
          input.expectedEmailable !== undefined &&
          input.expectedEmailable !== summary.emailable
        ) {
          throw new ConflictError(
            `The segment changed since the preview: ${summary.emailable} contacts may be emailed now. Preview again before sending.`
          );
        }
        await this.batches.addRecipients(
          actor,
          id,
          members.map((member) => ({
            partyId: member.id,
            email: member.email,
            status: outcomeStatus[member.outcome],
          })),
          tx
        );
        const now = this.clock.now();
        const status = summary.emailable ? "APPROVED" : "COMPLETED";
        await this.batches.update(
          actor,
          id,
          {
            status,
            approvedByUserId: actor.userId,
            approvedAt: now,
            ...(status === "COMPLETED" ? { completedAt: now } : {}),
          },
          tx
        );
        await this.fact(
          actor,
          actor.userId,
          "crm.mail.batch.approved",
          id,
          {
            segmentId: batch.segmentId,
            mailboxId: batch.mailboxId,
            audience: summary,
          },
          tx
        );
        if (summary.emailable) {
          await this.outbox.enqueue(
            {
              tenantId: actor.tenantId,
              eventType: "crm.mail.batch.dispatch",
              payload: { workspaceId: actor.workspaceId, batchId: id },
            },
            tx
          );
        }
        return id;
      },
      stableDigest({ id, expectedEmailable: input.expectedEmailable ?? null })
    );
    return this.view(await this.find(actor, approved));
  }

  async cancel(ctx: UseCaseContext, id: string, raw: unknown) {
    const input = CancelCrmMailBatchSchema.parse(raw);
    const actor = await this.access.assert(ctx, BATCH_PERMISSIONS);
    await this.commands.runTransactional(
      JSON.stringify([
        "crm.mail.batch.cancel",
        actor.tenantId,
        actor.workspaceId,
        id,
        input.idempotencyKey,
      ]),
      async (tx) => {
        await this.batches.lock(actor, id, tx);
        const batch = await this.find(actor, id, tx);
        if (batch.status === "COMPLETED" || batch.status === "CANCELED") {
          throw new ConflictError("This batch already finished");
        }
        const canceled = await this.batches.cancelPending(actor, id, tx);
        await this.batches.update(
          actor,
          id,
          { status: "CANCELED", completedAt: this.clock.now() },
          tx
        );
        await this.fact(actor, actor.userId, "crm.mail.batch.canceled", id, { canceled }, tx);
      },
      stableDigest({ id })
    );
    return this.view(await this.find(actor, id));
  }

  private async halt(scope: MailBatchScope, batch: StoredMailBatch, reason: string) {
    await this.uow.withinTransaction(async (tx) => {
      await this.batches.lock(scope, batch.id, tx);
      const canceled = await this.batches.cancelPending(scope, batch.id, tx);
      await this.batches.update(
        scope,
        batch.id,
        { status: "CANCELED", completedAt: this.clock.now() },
        tx
      );
      await this.fact(scope, null, "crm.mail.batch.halted", batch.id, { reason, canceled }, tx);
    });
  }

  private async finishIfDone(scope: MailBatchScope, batchId: string) {
    if (await this.batches.openRecipients(scope, batchId)) {
      return false;
    }
    await this.uow.withinTransaction(async (tx) => {
      await this.batches.lock(scope, batchId, tx);
      const batch = await this.find(scope, batchId, tx);
      if (batch.status !== "APPROVED" && batch.status !== "SENDING") {
        return;
      }
      await this.batches.update(
        scope,
        batchId,
        { status: "COMPLETED", completedAt: this.clock.now() },
        tx
      );
      await this.fact(scope, null, "crm.mail.batch.completed", batchId, {}, tx);
    });
    return true;
  }

  /**
   * Background step: sends the next slice of an approved batch, then schedules the next slice a
   * minute later. The approver's access and the mailbox policy are checked again every slice.
   */
  async dispatch(tenantId: string, payload: { workspaceId: string; batchId: string }) {
    const scope = { tenantId, workspaceId: payload.workspaceId };
    const batch = await this.batches.findById(scope, payload.batchId);
    if (
      !batch ||
      (batch.status !== "APPROVED" && batch.status !== "SENDING") ||
      !batch.approvedByUserId
    ) {
      return { sent: 0 };
    }
    const ctx: UseCaseContext = { ...scope, userId: batch.approvedByUserId };
    let policy: Awaited<ReturnType<MailboxPolicyService["assert"]>>;
    try {
      await this.access.assert(ctx, BATCH_PERMISSIONS);
      policy = await this.policies.assert(ctx, batch.mailboxId, "send");
    } catch (error) {
      if (error instanceof ForbiddenError || error instanceof NotFoundError) {
        await this.halt(scope, batch, "The approver or mailbox can no longer send");
        return { sent: 0 };
      }
      throw error;
    }
    const mailbox = await this.mailbox(scope, batch.mailboxId);
    const now = this.clock.now();

    // The outbox delivers at least once, so a redelivered dispatch can start a second chain.
    // Each chain waits a full interval after its last send, so a run that finds a send inside
    // that window is a duplicate: it stops and the other chain keeps the rate.
    const lastSentAt = await this.batches.lastSentAt(scope, batch.id);
    if (lastSentAt && now.getTime() - lastSentAt.getTime() < DUPLICATE_CHAIN_WINDOW_MS) {
      return { sent: 0 };
    }

    // A crashed dispatch leaves recipients in SENDING. Resend deduplicates by idempotency key,
    // so those may be retried; other providers may already have sent, so they are not.
    for (const stale of await this.batches.expiredLeases(scope, batch.id, now)) {
      const retry = mailbox.providerKind === "resend" && stale.attempts < MAX_RESEND_ATTEMPTS;
      await this.batches.updateRecipient(
        scope,
        stale.id,
        retry ? { status: "PENDING", leaseUntil: null } : { status: "FAILED", leaseUntil: null },
        ["SENDING"]
      );
    }
    if (batch.status === "APPROVED") {
      await this.batches.update(scope, batch.id, { status: "SENDING" });
    }

    const claimed = await this.batches.claim(
      scope,
      batch.id,
      batch.ratePerMinute,
      new Date(now.getTime() + LEASE_MS)
    );
    const emails = claimed.flatMap((recipient) => (recipient.email ? [recipient.email] : []));
    const suppressed = await this.audience.suppressedAmong(scope, emails);
    const bases = await this.audience.basesFor(
      tenantId,
      claimed.map((recipient) => recipient.partyId)
    );
    let sent = 0;
    for (const recipient of claimed) {
      const outcome = await this.sendOne(scope, batch, mailbox, policy, recipient, {
        suppressed: Boolean(recipient.email && suppressed.has(recipient.email.toLowerCase())),
        permitted: (bases.get(recipient.partyId) ?? "NONE") !== "NONE",
      });
      sent += outcome === "SENT" ? 1 : 0;
    }

    if (!(await this.finishIfDone(scope, batch.id))) {
      await this.outbox.enqueue({
        tenantId,
        eventType: "crm.mail.batch.dispatch",
        payload: { workspaceId: scope.workspaceId, batchId: batch.id },
        availableAt: new Date(this.clock.now().getTime() + DISPATCH_INTERVAL_MS),
      });
    }
    return { sent };
  }

  private async sendOne(
    scope: MailBatchScope,
    batch: StoredMailBatch,
    mailbox: Awaited<ReturnType<MailBatchService["mailbox"]>>,
    policy: Awaited<ReturnType<MailboxPolicyService["assert"]>>,
    recipient: StoredMailBatchRecipient,
    checks: { suppressed: boolean; permitted: boolean }
  ): Promise<CrmMailBatchRecipientStatus> {
    const settle = async (status: CrmMailBatchRecipientStatus, extra: object = {}) => {
      await this.batches.updateRecipient(
        scope,
        recipient.id,
        { status, leaseUntil: null, ...extra },
        ["SENDING"]
      );
      return status;
    };
    // Checked again at send time: an opt-out or permission change after approval still wins.
    if (!recipient.email) {
      return settle("SKIPPED_NO_EMAIL");
    }
    if (checks.suppressed || policy.blockedRecipients.includes(recipient.email.toLowerCase())) {
      return settle("SKIPPED_SUPPRESSED");
    }
    if (!checks.permitted) {
      return settle("SKIPPED_NOT_PERMITTED");
    }
    const contact = await this.audience.contactMergeData(scope.tenantId, recipient.partyId);
    if (!contact) {
      return settle("FAILED");
    }
    const target = { ...scope, email: recipient.email, recipientId: recipient.id };
    const unsubscribeUrl = this.links.url(target);
    if (!unsubscribeUrl) {
      return settle("PENDING");
    }
    const message = this.render(batch, {
      ...contact,
      email: recipient.email,
      unsubscribeUrl,
    });
    try {
      const result = await this.sender.send({
        mailboxId: mailbox.id,
        tenantId: scope.tenantId,
        connectionId: mailbox.integrationConnectionId,
        providerKind: mailbox.providerKind,
        from: mailbox.address,
        // Exactly one external recipient per message; never cc or bcc.
        to: [recipient.email],
        subject: message.subject,
        ...(message.text ? { text: message.text } : {}),
        ...(message.html ? { html: message.html } : {}),
        headers: this.links.headers(target),
        tags: [
          { name: "crm_tenant", value: scope.tenantId },
          { name: "crm_workspace", value: scope.workspaceId },
          { name: "crm_batch_recipient", value: recipient.id },
        ],
        idempotencyKey: "crm-batch/" + recipient.id,
        expectedConnectionFingerprint: policy.connectionFingerprint,
      });
      return settle("SENT", {
        providerMessageId: result.providerMessageId ?? null,
        sentAt: this.clock.now(),
      });
    } catch (error) {
      this.logger.warn(
        `Batch ${batch.id} recipient ${recipient.id} failed: ${error instanceof Error ? error.name : "error"}`
      );
      const retry =
        !(error instanceof ForbiddenError) &&
        mailbox.providerKind === "resend" &&
        recipient.attempts < MAX_RESEND_ATTEMPTS;
      return settle(retry ? "PENDING" : "FAILED");
    }
  }
}
