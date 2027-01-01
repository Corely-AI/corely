import { EnvService } from "@corely/config";
import {
  NOTIFICATION_EVENTS,
  PAYMENT_BATCH_HANDOFF_DELIVERED,
  type NotificationIntentPayload,
  PaymentBatchHandoffDeliverySchema,
  type PaymentBatchDetail,
  type PaymentBatchHandoffDecision,
  type PaymentBatchHandoffPreview,
  type PaymentBatchHandoffReview,
  type PaymentBatchHandoffSettings,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  type AuditPort,
  type EmailSenderPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  paymentSourceRevision,
  type PaymentBatchActor,
} from "../../../shared/payment-batches/payment-source";
import { ApprovalPolicyService, PaymentBatchApprovalRecords } from "../../approvals/public";
import { SpendOriginalFingerprints } from "../../documents/spend-originals.public";
import { ClaimPaymentSource } from "../../expenses/claim-payment-source.public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import {
  PaymentBatchHandoffStore,
  type HandoffAttempt,
  type HandoffScope,
} from "../infrastructure/payment-batch-handoff.store";
import type { CliPaymentHandoffReader } from "./cli-payment-handoff-reader.token";
import { PaymentBatchService } from "./payment-batch.service";

export const PAYMENT_BATCH_HANDOFF_QUEUED = "finance.payment-batch.handoff-queued";
const deliveryLeaseMs = 15 * 60 * 1000;

const headings = {
  en: {
    subject: "Approved payment request",
    total: "Totals by currency",
    evidence: "Sign in to review supporting documents",
  },
  de: {
    subject: "Genehmigte Zahlungsanforderung",
    total: "Summen nach Währung",
    evidence: "Anmelden, um die Belege zu prüfen",
  },
  vi: {
    subject: "Đề nghị thanh toán đã duyệt",
    total: "Tổng theo đơn vị tiền tệ",
    evidence: "Đăng nhập để xem chứng từ",
  },
};

@Injectable()
export class PaymentBatchHandoffService implements CliPaymentHandoffReader {
  constructor(
    @Inject(PaymentBatchService)
    private readonly batches: Pick<PaymentBatchService, "get" | "requireCurrent">,
    private readonly store: PaymentBatchHandoffStore,
    @Inject(AuthorizeWorkspaceUseCase)
    private readonly access: Pick<AuthorizeWorkspaceUseCase, "execute">,
    @Inject(SpendOriginalFingerprints)
    private readonly originals: Pick<SpendOriginalFingerprints, "find">,
    @Inject(ClaimPaymentSource) private readonly claims: Pick<ClaimPaymentSource, "hasOriginal">,
    @Inject(EnvService) private readonly env: Pick<EnvService, "WEB_BASE_URL" | "RESEND_API_KEY">,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(ApprovalPolicyService)
    private readonly policies: Pick<
      ApprovalPolicyService,
      "createPaymentBatchReviewPolicy" | "paymentBatchReviewers"
    >,
    @Inject(PaymentBatchApprovalRecords)
    private readonly approvals: Pick<PaymentBatchApprovalRecords, "approval" | "saveApproval">
  ) {}

  async settings(actor: PaymentBatchActor) {
    await this.access.execute({ ...actor, manage: true });
    return this.store.settings(actor);
  }

  /** Rules can reuse the native Finance assignment without accessing delivery settings or addresses. */
  async financeAssignment(scope: HandoffScope, tx: TransactionContext) {
    const settings = await this.store.settings(scope, tx);
    return { userIds: settings?.senderIds ?? [], language: settings?.language ?? "en" };
  }

  async configure(actor: PaymentBatchActor, input: PaymentBatchHandoffSettings) {
    return this.uow.withinTransaction(async (tx) => {
      await this.store.lock(actor, tx);
      await this.access.execute({ ...actor, manage: true }, tx);
      const users = new Set([input.reviewerId, ...input.senderIds]);
      if (input.alternateId) users.add(input.alternateId);
      await Promise.all(
        [...users].map((userId) =>
          this.access.execute({ ...actor, userId, tenantAdminRoleId: undefined }, tx)
        )
      );
      const recipients = [...new Set(input.recipients.map((email) => email.toLowerCase()))].sort();
      const settings = { ...input, recipients };
      const [old, policy] = await Promise.all([
        this.store.settings(actor, tx),
        this.store.policy(actor, tx),
      ]);
      if (!old || !policy || this.routeRevision(old) !== this.routeRevision(settings)) {
        const route = await this.policies.createPaymentBatchReviewPolicy(
          actor.tenantId,
          actor.workspaceId,
          settings.reviewerId,
          settings.alternateId,
          actor.userId,
          tx
        );
        await this.store.setPolicy(actor, route.id, tx);
      }
      await this.store.setSettings(actor, settings, tx);
      await this.record(
        actor,
        actor.workspaceId,
        "settings.updated",
        { sendingEnabled: settings.sendingEnabled },
        tx,
        "Workspace"
      );
      return settings;
    });
  }

  async view(actor: PaymentBatchActor, id: string, version?: number) {
    const [batch, config, workspace] = await Promise.all([
      this.batches.get(id, actor),
      this.store.settings(actor),
      this.access.execute(actor),
    ]);
    this.requireReadableHandoff(batch);
    const selected = version ?? batch.manifest.version;
    if (selected > batch.manifest.version)
      throw new NotFoundError("Payment batch version not found.");
    const [review, delivery] = await Promise.all([
      this.approvals.approval(actor, id, selected),
      this.store.attempt(actor, id, selected),
    ]);
    const current = batch.manifest.status === "DRAFT" && batch.manifest.version === selected;
    const routeRevision = config ? await this.store.policy(actor) : null;
    const reviewer =
      config && review
        ? await this.reviewer(actor, id, review.requesterId, batch.manifest.createdBy)
        : null;
    return {
      review,
      delivery: delivery ? PaymentBatchHandoffDeliverySchema.parse(delivery) : null,
      configured: Boolean(config),
      canConfigure: Boolean(workspace.canManage),
      canSubmit: Boolean(
        current &&
        config &&
        (!review ||
          review.status === "RETURNED" ||
          review.status === "WITHDRAWN" ||
          (review.status === "PENDING" &&
            review.routeRevision !== routeRevision &&
            review.requesterId === actor.userId))
      ),
      canDecide: Boolean(
        current &&
        review?.status === "PENDING" &&
        review.routeRevision === routeRevision &&
        reviewer === actor.userId
      ),
      canWithdraw: Boolean(
        current &&
        review &&
        (!delivery || delivery.status === "FAILED") &&
        (review.status === "APPROVED" || review.status === "PENDING") &&
        (review.requesterId === actor.userId || workspace.canManage)
      ),
      canPreview: Boolean(
        current &&
        batch.lines.every(({ state }) => state === "READY") &&
        review?.status === "APPROVED" &&
        review.routeRevision === routeRevision &&
        reviewer === review.decisionBy &&
        config?.senderIds.includes(actor.userId)
      ),
    };
  }

  async read(id: string, version: number, ctx: UseCaseContext) {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("Workspace access denied");
    }
    try {
      const { review, delivery } = await this.view(
        { ...ctx, tenantId, workspaceId, userId },
        id,
        version
      );
      return {
        review: { status: review?.status ?? ("NONE" as const) },
        delivery: {
          status: delivery?.status ?? ("NONE" as const),
          deliveredAt: delivery?.deliveredAt ?? null,
        },
      };
    } catch (error) {
      if (error instanceof ForbiddenError || error instanceof ForbiddenException) {
        return null;
      }
      throw error;
    }
  }

  async decide(actor: PaymentBatchActor, id: string, input: PaymentBatchHandoffDecision) {
    await this.uow.withinTransaction(async (tx) => {
      await this.store.lock(actor, tx);
      const config = await this.requireSettings(actor, tx);
      const review = await this.approvals.approval(actor, id, input.version, tx);
      const routeRevision = await this.store.policy(actor, tx);
      if (!routeRevision) throw new ConflictError("Configure a reviewer for this workspace.");
      const now = new Date().toISOString();
      let decision: PaymentBatchHandoffReview;
      if (input.action === "WITHDRAW") {
        const batch = await this.batches.get(id, actor, tx);
        this.requireReadableHandoff(batch);
        if (batch.manifest.version !== input.version || !review || review.id !== input.reviewId) {
          throw new ConflictError("The review changed.");
        }
        if (
          review.status === "WITHDRAWN" &&
          review.decisionBy === actor.userId &&
          review.reason === input.reason
        )
          return;
        const workspace = await this.access.execute(actor, tx);
        if (review.requesterId !== actor.userId && !workspace.canManage)
          throw new ForbiddenError(
            "Only the requester or a workspace manager can withdraw this review."
          );
        const delivery = await this.store.attempt(actor, id, input.version, tx);
        if (
          (delivery && delivery.status !== "FAILED") ||
          !["PENDING", "APPROVED"].includes(review.status)
        )
          throw new ConflictError("The review can no longer be withdrawn.");
        decision = {
          ...review,
          status: "WITHDRAWN",
          decisionBy: actor.userId,
          reason: input.reason,
          decidedAt: now,
        };
      } else {
        const batch = await this.batches.requireCurrent(id, input.version, actor, tx);
        if (input.action === "SUBMIT") {
          if (review?.status === "REJECTED") {
            throw new ConflictError("Correct the rejected batch and submit a new version.");
          }
          if (review?.status === "PENDING" && review.requesterId !== actor.userId) {
            throw new ConflictError("Only the requester can resubmit a pending review.");
          }
          if (
            review?.status === "PENDING" &&
            review.routeRevision === routeRevision &&
            review.requesterId === actor.userId
          )
            return;
          if (review?.status === "APPROVED" && review.routeRevision === routeRevision)
            throw new ConflictError(
              "Withdraw the approved request before resubmitting this version."
            );
          if (!(await this.reviewer(actor, id, actor.userId, batch.manifest.createdBy, tx)))
            throw new ConflictError(
              "Configure a reviewer who did not prepare or submit this batch."
            );
          const delivery = await this.store.attempt(actor, id, input.version, tx);
          if (delivery && delivery.status !== "FAILED")
            throw new ConflictError(
              "This version has a delivery attempt in progress or on record."
            );
          decision = {
            id: randomUUID(),
            version: input.version,
            status: "PENDING",
            requesterId: actor.userId,
            decisionBy: null,
            reason: null,
            decidedAt: null,
            routeRevision,
          };
        } else {
          const statuses = { APPROVE: "APPROVED", RETURN: "RETURNED", REJECT: "REJECTED" } as const;
          const status = statuses[input.action];
          const reason = input.action === "APPROVE" ? null : input.reason;
          if (!review || review.id !== input.reviewId) {
            throw new ConflictError(
              "The review changed. Open the current request before deciding."
            );
          }
          if (
            review.status === status &&
            review.decisionBy === actor.userId &&
            review.reason === reason &&
            review.routeRevision === routeRevision
          )
            return;
          if (review.status !== "PENDING" || review.routeRevision !== routeRevision)
            throw new ConflictError(
              "The request or reviewer assignment changed. Submit the current batch for review again."
            );
          if (
            (await this.reviewer(actor, id, review.requesterId, batch.manifest.createdBy, tx)) !==
            actor.userId
          )
            throw new ForbiddenError("Only the assigned reviewer can decide this request.");
          decision = { ...review, status, decisionBy: actor.userId, reason, decidedAt: now };
        }
      }
      await this.approvals.saveApproval(actor, id, decision, tx);
      if (decision.status === "APPROVED") {
        await this.announceFinanceRequest(actor, id, decision, config.senderIds, tx);
      }
      await this.record(
        actor,
        id,
        `review.${decision.status.toLowerCase()}`,
        { approvalId: decision.id, version: decision.version, reason: decision.reason },
        tx
      );
    });
    return this.view(actor, id);
  }

  preview(actor: PaymentBatchActor, id: string, version: number) {
    return this.uow.withinTransaction(async (tx) => {
      await this.store.lock(actor, tx);
      return this.buildPreview(actor, id, version, tx);
    });
  }

  async send(
    actor: PaymentBatchActor,
    id: string,
    version: number,
    previewRevision: string,
    commandKey: string
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.store.lock(actor, tx);
      await this.access.execute(actor, tx);
      const previous = await this.store.attempt(actor, id, version, tx);
      if (previous?.commandKey === commandKey && previous.requestedBy === actor.userId) {
        this.requireReadableHandoff(await this.batches.get(id, actor, tx));
        if (previous.previewRevision !== previewRevision)
          throw new ConflictError("This request key was used for a different preview.");
        return PaymentBatchHandoffDeliverySchema.parse(previous);
      }
      if (previous && previous.status !== "FAILED")
        throw new ConflictError(
          "This batch version already has a delivery attempt. Review its status before proceeding."
        );
      const preview = await this.buildPreview(actor, id, version, tx);
      if (!preview.canSend || preview.revision !== previewRevision)
        throw new ConflictError(
          "Delivery is unavailable or the preview changed. Review the current request."
        );
      const attempt: HandoffAttempt = {
        id: randomUUID(),
        version,
        status: "QUEUED",
        previewRevision,
        commandKey,
        requestedBy: actor.userId,
        createdAt: new Date().toISOString(),
        dispatchStartedAt: null,
        deliveredAt: null,
      };
      await this.store.saveAttempt(actor, id, attempt, tx);
      await this.record(actor, id, "delivery.queued", { version, deliveryId: attempt.id }, tx);
      await this.outbox.enqueue(
        {
          tenantId: actor.tenantId,
          dispatch: "outbox-only",
          eventType: PAYMENT_BATCH_HANDOFF_QUEUED,
          correlationId: id,
          payload: { workspaceId: actor.workspaceId, batchId: id, version, deliveryId: attempt.id },
        },
        tx
      );
      return PaymentBatchHandoffDeliverySchema.parse(attempt);
    });
  }

  async dispatch(
    scope: HandoffScope,
    id: string,
    version: number,
    deliveryId: string,
    mail: EmailSenderPort
  ) {
    const work = await this.uow.withinTransaction(async (tx) => {
      await this.store.lock(scope, tx);
      const attempt = await this.store.attempt(scope, id, version, tx);
      if (!attempt || attempt.id !== deliveryId) return null;
      if (attempt.status === "DISPATCHING") {
        if (
          attempt.dispatchStartedAt &&
          Date.now() >= Date.parse(attempt.dispatchStartedAt) + deliveryLeaseMs
        ) {
          await this.outcome(
            { ...scope, userId: attempt.requestedBy },
            id,
            attempt,
            "UNCERTAIN",
            tx
          );
        }
        return null;
      }
      if (attempt.status !== "QUEUED") return null;
      const actor = { ...scope, userId: attempt.requestedBy };
      let preview: PaymentBatchHandoffPreview;
      try {
        await this.access.execute(actor, tx);
        preview = await this.buildPreview(actor, id, version, tx);
      } catch (error) {
        if (
          !(
            error instanceof ConflictError ||
            error instanceof ForbiddenError ||
            error instanceof ForbiddenException ||
            error instanceof NotFoundError
          )
        )
          throw error;
        await this.outcome(actor, id, attempt, "FAILED", tx);
        return null;
      }
      if (!preview.canSend || preview.revision !== attempt.previewRevision) {
        await this.outcome(actor, id, attempt, "FAILED", tx);
        return null;
      }
      const dispatchStartedAt = new Date().toISOString();
      await this.outcome(actor, id, { ...attempt, dispatchStartedAt }, "DISPATCHING", tx);
      await this.outbox.enqueue(
        {
          tenantId: actor.tenantId,
          dispatch: "outbox-only",
          eventType: PAYMENT_BATCH_HANDOFF_QUEUED,
          correlationId: id,
          availableAt: new Date(Date.parse(dispatchStartedAt) + deliveryLeaseMs),
          payload: { workspaceId: actor.workspaceId, batchId: id, version, deliveryId },
        },
        tx
      );
      return { actor, preview };
    });
    if (!work) return;
    let status: "DELIVERED" | "UNCERTAIN" = "DELIVERED";
    try {
      await mail.sendEmail({
        tenantId: scope.tenantId,
        to: work.preview.recipients,
        subject: work.preview.subject,
        text: work.preview.body,
        idempotencyKey: deliveryId,
      });
    } catch {
      status = "UNCERTAIN";
    }
    await this.uow.withinTransaction(async (tx) => {
      await this.store.lock(scope, tx);
      const attempt = await this.store.attempt(scope, id, version, tx);
      if (!attempt || attempt.id !== deliveryId || attempt.status !== "DISPATCHING") return;
      await this.outcome(work.actor, id, attempt, status, tx);
    });
  }

  private async buildPreview(
    actor: PaymentBatchActor,
    id: string,
    version: number,
    tx: TransactionContext
  ): Promise<PaymentBatchHandoffPreview> {
    const batch = await this.batches.requireCurrent(id, version, actor, tx);
    const config = await this.requireSettings(actor, tx);
    if (!config.senderIds.includes(actor.userId))
      throw new ForbiddenError("Only an authorized sender can preview this request.");
    const approval = await this.approvals.approval(actor, id, version, tx);
    if (
      !approval ||
      approval.status !== "APPROVED" ||
      approval.routeRevision !== (await this.store.policy(actor, tx)) ||
      (await this.reviewer(actor, id, approval.requesterId, batch.manifest.createdBy, tx)) !==
        approval.decisionBy
    )
      throw new ConflictError("An up-to-date departmental approval is required.");
    const evidence = await this.evidence(actor, batch, tx);
    const base = this.env.WEB_BASE_URL;
    const phrases = headings[config.language];
    const currencyTotals = batch.subtotals.map(({ currency, amountMinor, scale }) => {
      const digits = String(amountMinor).padStart(scale + 1, "0");
      return `${currency} ${scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits}`;
    });
    const links = base
      ? evidence
          .filter((entry) => entry.available)
          .map(({ authenticatedPath }) => new URL(authenticatedPath, base).toString())
      : [];
    const body = [
      phrases.subject,
      ...(config.template === "SUMMARY" ? [phrases.total, ...currencyTotals] : []),
      ...(links.length ? [phrases.evidence, ...links] : []),
    ].join("\n");
    return {
      version,
      recipients: config.recipients,
      subject: phrases.subject,
      body,
      evidence,
      revision: paymentSourceRevision([approval.id, version, config, body, evidence]),
      canSend: Boolean(
        config.sendingEnabled &&
        this.env.RESEND_API_KEY &&
        base &&
        (!config.requireOriginals || evidence.every(({ available }) => available))
      ),
    };
  }

  private async evidence(
    actor: PaymentBatchActor,
    batch: PaymentBatchDetail,
    tx: TransactionContext
  ) {
    const bills = batch.lines
      .filter(({ source }) => source.kind === "BILL")
      .map(({ source }) => source.id);
    const originals = bills.length
      ? await this.originals.find(actor, "BILL", { ids: bills }, tx)
      : new Map<string, string>();
    return Promise.all(
      batch.lines.map(async ({ source }) => ({
        source,
        authenticatedPath:
          source.kind === "BILL"
            ? `/purchasing/vendor-bills/${encodeURIComponent(source.id)}`
            : `/expenses/claims/${encodeURIComponent(source.id)}`,
        available:
          source.kind === "BILL"
            ? originals.has(source.id)
            : await this.claims.hasOriginal(actor, source.id, tx),
      }))
    );
  }

  private async reviewer(
    scope: HandoffScope,
    batchId: string,
    requesterId: string,
    creatorId: string,
    tx?: TransactionContext
  ) {
    const policy = await this.store.policy(scope, tx);
    if (!policy) return null;
    const candidates = await this.policies.paymentBatchReviewers(
      scope.tenantId,
      scope.workspaceId,
      policy,
      tx
    );
    for (const userId of candidates) {
      if (!userId || userId === requesterId || userId === creatorId) continue;
      try {
        const actor = { tenantId: scope.tenantId, workspaceId: scope.workspaceId, userId };
        await this.access.execute(actor, tx);
        const batch = await this.batches.get(batchId, actor, tx);
        if (this.canReadSources(batch)) {
          return userId;
        }
      } catch (error) {
        if (
          !(
            error instanceof ForbiddenException ||
            error instanceof ForbiddenError ||
            error instanceof NotFoundError
          )
        )
          throw error;
      }
    }
    return null;
  }

  private async announceFinanceRequest(
    actor: PaymentBatchActor,
    batchId: string,
    decision: PaymentBatchHandoffReview,
    configuredFinanceUsers: string[],
    tx: TransactionContext
  ) {
    const recipientUserIds: string[] = [];
    for (const userId of new Set(configuredFinanceUsers)) {
      const recipient = { tenantId: actor.tenantId, workspaceId: actor.workspaceId, userId };
      try {
        await this.access.execute(recipient, tx);
        const batch = await this.batches.get(batchId, recipient, tx);
        if (this.canReadSources(batch)) {
          recipientUserIds.push(userId);
        }
      } catch (error) {
        if (
          !(
            error instanceof ForbiddenException ||
            error instanceof ForbiddenError ||
            error instanceof NotFoundError
          )
        ) {
          throw error;
        }
      }
    }
    if (!recipientUserIds.length) {
      throw new ConflictError(
        "Configure a Finance member who can access every item in this payment request."
      );
    }
    const payload: NotificationIntentPayload = {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      recipientUserIds,
      type: "finance.payment-request.approved",
      severity: "info",
      title: "Payment request ready for Finance",
      resource: {
        module: "finance",
        entityType: "PaymentBatch",
        entityId: batchId,
        url: `/finance/payment-batches/${batchId}/handoff?version=${decision.version}`,
      },
      dedupeKey: `finance.payment-request.approved:${decision.id}`,
      createdAt: decision.decidedAt ?? new Date().toISOString(),
    };
    await this.outbox.enqueue(
      {
        tenantId: actor.tenantId,
        eventType: NOTIFICATION_EVENTS.INTENT,
        correlationId: batchId,
        dispatch: "outbox-only",
        payload,
      },
      tx
    );
  }

  private routeRevision(config: PaymentBatchHandoffSettings) {
    return paymentSourceRevision([config.reviewerId, config.alternateId]);
  }

  private canReadSources(batch: PaymentBatchDetail) {
    return (
      batch.lines.length > 0 &&
      batch.lines.every(({ holdReason }) => holdReason !== "SOURCE_UNAVAILABLE")
    );
  }

  private requireReadableHandoff(batch: PaymentBatchDetail) {
    if (!this.canReadSources(batch)) {
      throw new ForbiddenError("Access to every payment request item is required.");
    }
  }

  private async requireSettings(scope: HandoffScope, tx: TransactionContext) {
    const config = await this.store.settings(scope, tx);
    if (!config)
      throw new ConflictError("Configure the payment review and handoff for this workspace.");
    return config;
  }

  private async outcome(
    actor: PaymentBatchActor,
    id: string,
    attempt: HandoffAttempt,
    status: HandoffAttempt["status"],
    tx: TransactionContext
  ) {
    const deliveredAt = status === "DELIVERED" ? new Date().toISOString() : null;
    await this.store.saveAttempt(actor, id, { ...attempt, status, deliveredAt }, tx);
    await this.record(
      actor,
      id,
      `delivery.${status.toLowerCase()}`,
      { version: attempt.version, deliveryId: attempt.id },
      tx
    );
    if (deliveredAt) {
      await this.outbox.enqueue(
        {
          tenantId: actor.tenantId,
          eventType: PAYMENT_BATCH_HANDOFF_DELIVERED,
          dispatch: "outbox-only",
          correlationId: id,
          payload: {
            workspaceId: actor.workspaceId,
            batchId: id,
            version: attempt.version,
            deliveryId: attempt.id,
            deliveredAt,
          },
        },
        tx
      );
    }
  }

  private record(
    actor: PaymentBatchActor,
    entityId: string,
    action: string,
    metadata: Record<string, unknown>,
    tx: TransactionContext,
    entityType: "PaymentBatch" | "Workspace" = "PaymentBatch"
  ) {
    return this.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: `finance.payment-batch.handoff.${action}`,
        entityType,
        entityId,
        metadata: { ...metadata, workspaceId: actor.workspaceId },
      },
      tx
    );
  }
}
