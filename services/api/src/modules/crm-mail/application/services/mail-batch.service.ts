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
const MAX_RESEND_ATTEMPTS = 3;

const audienceFingerprint = (
  batchId: string,
  members: ReadonlyArray<{ id: string; email: string | null; outcome: string }>
) =>
  stableDigest({
    batchId,
    members: members.map(({ id, email, outcome }) => JSON.stringify([id, email, outcome])).sort(),
  });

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
    return {
      batch: await this.view(batch),
      audience: summary,
      audienceFingerprint: audienceFingerprint(id, members),
      sample,
    };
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
        if (input.audienceFingerprint !== audienceFingerprint(id, members)) {
          throw new ConflictError(
            "The segment changed since the preview. Preview again before sending."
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
      stableDigest({ id, audienceFingerprint: input.audienceFingerprint })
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
      const current = await this.find(scope, batch.id, tx);
      if (current.status !== "APPROVED" && current.status !== "SENDING") {
        return;
      }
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
   * Reserve each slice and its recovery event in the same transaction before sending.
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
    const claimed = await this.claimSlice(scope, batch.id, mailbox.providerKind === "resend");
    let sent = 0;
    for (const recipient of claimed) {
      const outcome = await this.sendOne(scope, batch, mailbox, policy, recipient);
      sent += outcome === "SENT" ? 1 : 0;
    }
    await this.finishIfDone(scope, batch.id);
    return { sent };
  }

  private async claimSlice(scope: MailBatchScope, batchId: string, canRetry: boolean) {
    return this.uow.withinTransaction(async (tx) => {
      await this.batches.lock(scope, batchId, tx);
      const batch = await this.find(scope, batchId, tx);
      const now = this.clock.now();
      if (
        (batch.status !== "APPROVED" && batch.status !== "SENDING") ||
        (batch.nextDispatchAt && batch.nextDispatchAt > now)
      ) {
        return [];
      }

      // An expired lease can be retried only when the provider deduplicates that recipient.
      for (const stale of await this.batches.expiredLeases(scope, batch.id, now, tx)) {
        const retry = canRetry && stale.attempts < MAX_RESEND_ATTEMPTS;
        await this.batches.updateRecipient(
          scope,
          stale.id,
          { status: retry ? "PENDING" : "FAILED", leaseUntil: null },
          ["SENDING"],
          tx
        );
      }

      const lastSentAt = await this.batches.lastSentAt(scope, batch.id, tx);
      const nextAllowedAt = lastSentAt ? lastSentAt.getTime() + DISPATCH_INTERVAL_MS : 0;
      const inFlight = await this.batches.hasInFlight(scope, batch.id, tx);
      const claimed =
        !inFlight && nextAllowedAt <= now.getTime()
          ? await this.batches.claim(
              scope,
              batch.id,
              batch.ratePerMinute,
              new Date(now.getTime() + LEASE_MS),
              tx
            )
          : [];

      // Persist the recovery event before any provider call. An early redelivery can safely
      // return because the next dispatch and the recipient leases commit together.
      const nextDispatchAt = new Date(
        !inFlight && nextAllowedAt > now.getTime()
          ? nextAllowedAt
          : now.getTime() + DISPATCH_INTERVAL_MS
      );
      await this.batches.update(scope, batch.id, { status: "SENDING", nextDispatchAt }, tx);
      await this.outbox.enqueue(
        {
          tenantId: scope.tenantId,
          eventType: "crm.mail.batch.dispatch",
          payload: { workspaceId: scope.workspaceId, batchId: batch.id },
          availableAt: nextDispatchAt,
        },
        tx
      );
      return claimed;
    });
  }

  private async sendOne(
    scope: MailBatchScope,
    batch: StoredMailBatch,
    mailbox: Awaited<ReturnType<MailBatchService["mailbox"]>>,
    policy: Awaited<ReturnType<MailboxPolicyService["assert"]>>,
    recipient: StoredMailBatchRecipient
  ): Promise<CrmMailBatchRecipientStatus | null> {
    const settle = async (status: CrmMailBatchRecipientStatus, extra: object = {}) => {
      return this.uow.withinTransaction(async (tx) => {
        await this.batches.lock(scope, batch.id, tx);
        const current = await this.batches.findRecipient(scope, recipient.id, tx);
        if (current?.status !== "SENDING" || current.attempts !== recipient.attempts) {
          return null;
        }
        const currentBatch = await this.find(scope, batch.id, tx);
        const finalStatus =
          status === "PENDING" && currentBatch.status === "CANCELED" ? "CANCELED" : status;
        await this.batches.updateRecipient(
          scope,
          recipient.id,
          { status: finalStatus, leaseUntil: null, ...extra },
          ["SENDING"],
          tx
        );
        return finalStatus;
      });
    };
    if (!recipient.email) {
      return settle("SKIPPED_NO_EMAIL");
    }
    const contact = await this.audience.contactMergeData(scope.tenantId, recipient.partyId);
    if (!contact) {
      return settle("FAILED");
    }
    const address = recipient.email.toLowerCase();
    if (contact.email?.toLowerCase() !== address) {
      return settle(contact.email ? "SKIPPED_NOT_PERMITTED" : "SKIPPED_NO_EMAIL");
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
    // Resolve eligibility immediately before this recipient's provider call. Earlier
    // sends in the same slice may have allowed time for a permission change or an opt-out.
    const [suppressed, bases] = await Promise.all([
      this.audience.suppressedAmong(scope, [recipient.email]),
      this.audience.basesFor(scope.tenantId, [recipient.partyId]),
    ]);
    if (suppressed.has(address) || policy.blockedRecipients.includes(address)) {
      return settle("SKIPPED_SUPPRESSED");
    }
    if ((bases.get(recipient.partyId) ?? "NONE") === "NONE") {
      return settle("SKIPPED_NOT_PERMITTED");
    }
    // A previous provider call in this slice may have outlasted the lease or a cancellation.
    const [currentBatch, currentRecipient] = await Promise.all([
      this.find(scope, batch.id),
      this.batches.findRecipient(scope, recipient.id),
    ]);
    if (currentBatch.status === "CANCELED") {
      return settle("CANCELED");
    }
    if (
      currentRecipient?.status !== "SENDING" ||
      currentRecipient.attempts !== recipient.attempts ||
      !currentRecipient.leaseUntil ||
      currentRecipient.leaseUntil <= this.clock.now()
    ) {
      return null;
    }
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
