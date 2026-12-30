import {
  type ConfirmPaymentReconciliationSchema,
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  PaymentReconciliationLineSchema,
  type PaymentBatchReconciliation,
  type PaymentBatchSource,
  type PaymentReconciliationAction,
  type PaymentReconciliationLine,
  type PaymentReconciliationResult,
  type PaymentReconciliationEvidence,
  type PaymentSupportingFileSchema,
  type ReconcilePaymentBatch,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  UseCaseError,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type TransactionContext,
  type UseCaseContext,
  type ClockPort,
} from "@corely/kernel";
import { HttpException, Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { z } from "zod";
import { CLOCK_PORT_TOKEN } from "../../../shared/ports/clock.port";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../shared/ports/idempotency-storage.port";
import {
  paymentSourceRevision,
  type PaymentBatchActor,
} from "../../../shared/payment-batches/payment-source";
import { matchesReceiptAttachment } from "../../../shared/inbound-email/receipt-attachment";
import {
  FINANCE_EVIDENCE_DOCUMENTS,
  type FinanceEvidenceDocumentsPort,
  type FinanceEvidenceOwner,
} from "../../documents/public";
import { ClaimPaymentSource } from "../../expenses/claim-payment-source.public";
import { ClaimReimbursementUseCase } from "../../expenses/payment-reconciliation.public";
import { VendorBillPaymentSource } from "../../purchasing/vendor-bill-payment-source.public";
import {
  PurchasingApplication,
  VendorBillReviewService,
} from "../../purchasing/payment-reconciliation.public";
import { SpendSafetyService } from "../../spend-safety/public";
import { PaymentBatchService } from "../application/payment-batch.service";
import { PaymentBatchChangedError, paymentSourceKey } from "../domain/payment-batch";
import { PaymentReconciliationStore } from "../infrastructure/payment-reconciliation.store";
import {
  PAYMENT_RECONCILIATION_CREDIT_READER,
  reconciliationState,
  type PaymentReconciliationCreditReader,
} from "./payment-reconciliation";

const replaySchema = z.object({ fingerprint: z.string() });
const documentOwner = (
  actor: PaymentBatchActor,
  kind: PaymentBatchSource["kind"],
  id: string
): FinanceEvidenceOwner => ({
  tenantId: actor.tenantId,
  workspaceId: actor.workspaceId,
  kind: kind === "BILL" ? "VENDOR_BILL_PAYMENT" : "CLAIM_REIMBURSEMENT",
  id,
});

@Injectable()
export class PaymentReconciliationService {
  private readonly logger = new Logger(PaymentReconciliationService.name);

  constructor(
    private readonly batches: PaymentBatchService,
    private readonly store: PaymentReconciliationStore,
    private readonly bills: VendorBillPaymentSource,
    private readonly claims: ClaimPaymentSource,
    private readonly purchasing: PurchasingApplication,
    private readonly reviews: VendorBillReviewService,
    private readonly reimbursements: ClaimReimbursementUseCase,
    private readonly safety: SpendSafetyService,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly idempotency: IdempotencyStoragePort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Optional()
    @Inject(PAYMENT_RECONCILIATION_CREDIT_READER)
    private readonly credits?: PaymentReconciliationCreditReader,
    @Optional()
    @Inject(FINANCE_EVIDENCE_DOCUMENTS)
    private readonly documents?: FinanceEvidenceDocumentsPort
  ) {}

  async get(id: string, ctx: UseCaseContext): Promise<PaymentBatchReconciliation> {
    return this.read(id, ctx, true);
  }

  async getForFinanceFollowUp(
    id: string,
    ctx: UseCaseContext
  ): Promise<PaymentBatchReconciliation> {
    return this.read(id, ctx, false);
  }

  private async read(
    id: string,
    ctx: UseCaseContext,
    includeEvidenceDocuments: boolean
  ): Promise<PaymentBatchReconciliation> {
    const actor = this.actor(ctx);
    const batch = await this.batches.reconciliationManifest(id, actor);
    const deliveredAt =
      (await this.store.delivery(actor.tenantId, actor.workspaceId, id, batch.version))
        ?.deliveredAt ?? null;
    const inspected = await Promise.all(
      batch.lines.map(({ source }) => this.inspect(actor, id, source, deliveredAt))
    );
    const cancelled = batch.status === "CANCELLED";
    const lines = inspected.flatMap((item) =>
      item
        ? [
            {
              ...item.line,
              canConfirm: !cancelled && item.line.canConfirm,
              canSchedule: !cancelled && item.line.canSchedule,
            },
          ]
        : []
    );
    return {
      batchId: id,
      version: batch.version,
      cancelled,
      cancellationReason: batch.cancellation?.reason ?? null,
      evidenceDocumentsAvailable: includeEvidenceDocuments && Boolean(this.documents),
      deliveredAt,
      lines:
        includeEvidenceDocuments && this.documents
          ? await Promise.all(
              lines.map(async (line) => ({
                ...line,
                evidence: await this.listEvidenceDocuments(actor, line.source.kind, line.evidence),
              }))
            )
          : lines,
    };
  }

  async downloadEvidence(
    id: string,
    source: PaymentBatchSource,
    paymentId: string,
    fileId: string,
    ctx: UseCaseContext
  ) {
    const actor = this.actor(ctx);
    const batch = await this.batches.reconciliationManifest(id, actor);
    if (
      !this.documents ||
      !batch.lines.some((line) => paymentSourceKey(line.source) === paymentSourceKey(source))
    ) {
      throw new NotFoundError("Payment evidence not found.");
    }
    const owner = await (source.kind === "BILL" ? this.bills : this.claims).reconciliation(
      actor,
      source.id
    );
    if (!owner?.evidence.some((payment) => payment.id === paymentId)) {
      throw new NotFoundError("Payment evidence not found.");
    }
    const download = await this.documents.downloadUrl(
      documentOwner(actor, source.kind, paymentId),
      fileId
    );
    if (!download) {
      throw new NotFoundError("Payment evidence not found.");
    }
    return download;
  }

  async reconcile(
    id: string,
    input: ReconcilePaymentBatch,
    requestKey: string,
    ctx: UseCaseContext
  ): Promise<PaymentReconciliationResult> {
    const actor = this.actor(ctx);
    await this.batches.reconciliationManifest(id, actor);
    const results: PaymentReconciliationResult["results"] = [];
    for (const command of input.actions) {
      try {
        const outcome = await this.apply(actor, id, input.version, command, requestKey);
        results.push({ source: command.source, outcome, error: null, reason: null });
      } catch (error) {
        results.push({
          source: command.source,
          outcome: "REJECTED",
          error: this.publicError(error),
          reason: error instanceof PaymentBatchChangedError ? "STALE" : "UNRESOLVED",
        });
      }
    }
    return { results };
  }

  confirmImportedPayment(
    id: string,
    version: number,
    command: z.infer<typeof ConfirmPaymentReconciliationSchema> & { supportingFile?: never },
    requestKey: string,
    actor: PaymentBatchActor,
    tx: TransactionContext
  ) {
    return this.apply(actor, id, version, command, requestKey, tx);
  }

  private async inspect(
    actor: PaymentBatchActor,
    id: string,
    source: PaymentBatchSource,
    deliveredAt: string | null,
    tx?: TransactionContext
  ) {
    const owner = await (source.kind === "BILL" ? this.bills : this.claims).reconciliation(
      actor,
      source.id,
      tx
    );
    if (!owner) {
      return null;
    }
    const bill = source.kind === "BILL" ? await this.reviews.view(actor, source.id, tx) : null;
    const progress = await this.store.progress(actor, id, paymentSourceKey(source), tx);
    const scheduledOn = bill
      ? (bill.externalSchedule?.scheduledDate ?? null)
      : progress.scheduledOn;
    const canConfirm = owner.canConfirm && owner.outstandingMinor > 0;
    const { closure, evidence, ...ownerFacts } = owner;
    // Keep an outstanding preview valid when only its presentation fields change.
    const revisionEvidence = evidence.map(
      ({ id, amountMinor, currency, paidOn, reversedAt, reversalReason }) => ({
        id,
        amountMinor,
        currency,
        paidOn,
        reversedAt,
        reversalReason,
      })
    );
    const line: PaymentReconciliationLine = {
      source,
      payee: owner.payee,
      documentRef: owner.documentRef,
      currency: owner.currency,
      scale: owner.scale,
      outstandingMinor: owner.outstandingMinor,
      settledMinor: owner.settledMinor,
      revision: paymentSourceRevision([
        { ...ownerFacts, evidence: revisionEvidence, ...(closure && { closure }) },
        progress,
        bill?.externalSchedule?.revision,
      ]),
      state: reconciliationState(owner, progress, scheduledOn, deliveredAt),
      ownerClosure: closure ?? null,
      canConfirm,
      canSchedule:
        Boolean(owner.payee) &&
        owner.outstandingMinor > 0 &&
        (bill ? bill.mayRecordSchedule : canConfirm),
      scheduledOn,
      initiatedOn: progress.initiatedOn,
      failureReason: progress.failureReason,
      creditVerification:
        source.kind === "BILL" && this.credits
          ? PaymentReconciliationLineSchema.shape.creditVerification.parse(
              await this.credits.read(actor, source.id, tx)
            )
          : null,
      evidence: owner.evidence,
    };
    return { owner, bill, progress, line };
  }

  private async apply(
    actor: PaymentBatchActor,
    id: string,
    version: number,
    command: PaymentReconciliationAction,
    key: string,
    transaction?: TransactionContext
  ) {
    const { source } = command;
    const sourceKey = paymentSourceKey(source);
    const actionKey = JSON.stringify([
      "finance.payment-reconciliation",
      actor.workspaceId,
      actor.userId,
      id,
      sourceKey,
    ]);
    const fingerprint = paymentSourceRevision([version, command]);
    let discardStaged: (() => Promise<void>) | undefined;
    const applyCommand = async (tx: TransactionContext) => {
      // The receipt lock is private to this operation and acquired before the shared owner/batch locks.
      await this.idempotency.lock?.(actionKey, actor.tenantId, key, tx);
      await this.batches.reconciliationManifest(id, actor, tx);
      const replay = await this.idempotency.get(actionKey, actor.tenantId, key, tx);
      if (replay) {
        if (replaySchema.parse(replay.body).fingerprint !== fingerprint) {
          throw new ConflictError(
            "The request key was already used for a different payment action."
          );
        }
        return "REPLAYED" as const;
      }
      await this.batches.lockReconciliationLine(id, version, source, actor, tx);
      const item = await this.inspect(actor, id, source, null, tx);
      if (!item) {
        throw new NotFoundError("Payment batch item not found.");
      }
      const { line, owner, bill, progress } = item;
      if (line.revision !== command.revision) {
        throw new PaymentBatchChangedError(
          "The payment item changed. Refresh before recording the outcome."
        );
      }
      const ctx = { ...actor, transaction: tx };
      const ownerKey = paymentSourceRevision([actionKey, key]);
      let evidenceId: string | undefined;
      let documentId: string | undefined;
      let changed = progress;
      switch (command.action) {
        case "SCHEDULE": {
          if (!line.canSchedule) {
            throw new ConflictError("This item cannot be scheduled.");
          }
          if (bill) {
            await this.reviews.schedule(
              actor,
              source.id,
              {
                billRevision: bill.billRevision,
                expectedScheduleRevision: bill.externalSchedule?.revision ?? null,
                scheduledDate: command.date,
                evidenceRef: command.reference,
              },
              ownerKey,
              tx
            );
          } else {
            await this.safety.assertClear({ kind: source.kind, id: source.id }, actor, tx);
          }
          changed = {
            ...progress,
            scheduledOn: bill ? null : command.date,
            failureReason: null,
            initiatedOn: null,
            initiationRefDigest: null,
          };
          break;
        }
        case "INITIATE": {
          if (!line.canSchedule) {
            throw new ConflictError("This item is not available for external initiation.");
          }
          await this.safety.assertClear({ kind: source.kind, id: source.id }, actor, tx);
          this.checkConfirmedDate(command.date);
          const initiationRefDigest = paymentSourceRevision(command.reference.trim().toLowerCase());
          if (progress.initiationRefDigest === initiationRefDigest && !progress.failureReason) {
            throw new ConflictError("This external initiation is already recorded.");
          }
          changed = {
            ...progress,
            initiatedOn: command.date,
            initiationRefDigest,
            failureReason: null,
          };
          break;
        }
        case "FAIL":
          if (!line.outstandingMinor || line.ownerClosure) {
            throw new ConflictError("This item has no outstanding balance.");
          }
          changed = { ...progress, failureReason: command.reason };
          break;
        case "CONFIRM": {
          if (
            !line.canConfirm ||
            command.currency !== line.currency ||
            command.amountMinor > line.outstandingMinor
          ) {
            throw new ValidationError(
              "Enter an amount within the outstanding balance in the item currency."
            );
          }
          this.checkConfirmedDate(command.date);
          const supportingFile = this.validateSupportingFile(command.supportingFile);
          await this.safety.assertClear({ kind: source.kind, id: source.id }, actor, tx);
          if (bill) {
            const result = await this.purchasing.recordBillPayment.execute(
              {
                vendorBillId: source.id,
                amountCents: command.amountMinor,
                currency: command.currency,
                paymentDate: command.date,
                method: command.method ?? "OTHER",
                reference: command.reference,
                notes: command.note,
                confirmedExternally: true,
                idempotencyKey: ownerKey,
              },
              ctx
            );
            if ("error" in result) {
              throw result.error;
            }
            evidenceId = result.value.vendorBill.payments?.find(
              ({ reference, reversedAt }) => reference === command.reference && !reversedAt
            )?.id;
          } else {
            const result = await this.reimbursements.record(
              source.id,
              {
                version: Number(owner.version),
                paidOn: command.date,
                amountCents: command.amountMinor,
                reference: command.reference,
                method: command.method,
                note: command.note,
              },
              ownerKey,
              ctx
            );
            evidenceId = result.bookkeeping?.reimbursements.find(
              ({ reference, paidOn, amountCents, voided }) =>
                reference === command.reference &&
                paidOn === command.date &&
                amountCents === command.amountMinor &&
                !voided
            )?.id;
          }
          if (!evidenceId) {
            throw new ConflictError("The owner payment evidence could not be linked.");
          }
          const documents = this.documents;
          if (supportingFile && documents) {
            const scope = { tenantId: actor.tenantId, workspaceId: actor.workspaceId };
            const staged = await documents.stage(scope, ownerKey, supportingFile);
            discardStaged = async () => documents.discardStaged?.(scope, ownerKey, staged);
            documentId = await documents.register(scope, ownerKey, staged, tx);
            if (
              !(await documents.attachExisting(
                documentOwner(actor, source.kind, evidenceId),
                documentId,
                tx
              ))
            ) {
              throw new ConflictError("Could not link the supporting document to the payment.");
            }
          }
          changed = { ...progress, failureReason: null };
          break;
        }
        case "REVERSE": {
          if (
            !line.evidence.some(({ id, reversedAt }) => id === command.evidenceId && !reversedAt)
          ) {
            throw new NotFoundError("Active payment evidence not found.");
          }
          if (bill) {
            const result = await this.purchasing.reverseBillPayment.execute(
              {
                vendorBillId: source.id,
                paymentId: command.evidenceId,
                reason: command.reason,
                idempotencyKey: ownerKey,
              },
              ctx
            );
            if ("error" in result) {
              throw result.error;
            }
          } else {
            await this.reimbursements.void(
              source.id,
              command.evidenceId,
              { version: Number(owner.version), reason: command.reason },
              ownerKey,
              ctx
            );
          }
          evidenceId = command.evidenceId;
          changed = {
            ...progress,
            initiatedOn: null,
            initiationRefDigest: null,
            failureReason: null,
          };
          break;
        }
      }
      await this.store.save(actor, id, sourceKey, changed, tx);
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: `finance.payment-reconciliation.${command.action.toLowerCase()}`,
          entityType: "PaymentBatch",
          entityId: id,
          metadata: { workspaceId: actor.workspaceId, version, source, evidenceId, documentId },
        },
        tx
      );
      await this.outbox.enqueue(
        {
          tenantId: actor.tenantId,
          eventType: "finance.payment-reconciliation.recorded",
          payload: {
            workspaceId: actor.workspaceId,
            batchId: id,
            version,
            source,
            action: command.action,
            evidenceId,
          },
          correlationId: actor.correlationId,
          dispatch: "outbox-only",
        },
        tx
      );
      await this.idempotency.store(actionKey, actor.tenantId, key, { body: { fingerprint } }, tx);
      return "RECORDED" as const;
    };
    const outcome = transaction
      ? applyCommand(transaction)
      : this.unitOfWork.withinTransaction(applyCommand);
    return outcome.finally(async () => {
      try {
        await discardStaged?.();
      } catch {
        this.logger.warn("Could not discard staged payment evidence.");
      }
    });
  }

  private validateSupportingFile(upload: z.infer<typeof PaymentSupportingFileSchema> | undefined) {
    if (!upload) {
      return null;
    }
    if (!this.documents) {
      throw new ConflictError(
        "Supporting file upload is currently unavailable. Try again when document storage is ready."
      );
    }
    const bytes = Buffer.from(upload.base64 ?? "", "base64");
    if (
      !upload.fileName ||
      !upload.contentType ||
      !bytes.length ||
      bytes.length > EXPENSE_RECEIPT_UPLOAD_MAX_BYTES ||
      !matchesReceiptAttachment(upload.contentType, bytes)
    ) {
      throw new ValidationError("Choose a PDF, JPEG or PNG of at most 2 MiB.");
    }
    return { filename: upload.fileName, contentType: upload.contentType, bytes };
  }

  private listEvidenceDocuments(
    actor: PaymentBatchActor,
    kind: PaymentBatchSource["kind"],
    evidence: PaymentReconciliationEvidence[]
  ) {
    return Promise.all(
      evidence.map(async (entry) => ({
        ...entry,
        documents: await this.documents?.list(documentOwner(actor, kind, entry.id)),
      }))
    );
  }

  latestConfirmationDate() {
    return this.clock.now().toISOString().slice(0, 10);
  }

  private checkConfirmedDate(date: string) {
    if (date > this.latestConfirmationDate()) {
      throw new ValidationError("The external outcome date must be today or earlier.");
    }
  }

  private actor(ctx: UseCaseContext): PaymentBatchActor {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("Workspace access is required.");
    }
    return { ...ctx, tenantId, workspaceId, userId };
  }

  private publicError(error: unknown) {
    if (
      error instanceof UseCaseError ||
      (error instanceof HttpException && error.getStatus() < 500)
    ) {
      return error.message;
    }
    this.logger.warn(
      `Payment reconciliation did not commit (${error instanceof Error ? error.name : "unknown"})`
    );
    return "The outcome could not be recorded. Refresh and retry this item.";
  }
}
