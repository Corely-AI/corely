import {
  err,
  BaseUseCase,
  type AuditPort,
  type ClockPort,
  ConflictError,
  type LoggerPort,
  NotFoundError,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  type UnitOfWorkPort,
  type TransactionContext,
  ValidationError,
  RequireTenant,
  ok,
} from "@corely/kernel";
import {
  VietnameseEInvoicePrepareReplacementInputSchema,
  type CancelInvoiceInput,
  type CancelInvoiceOutput,
  type VietnameseEInvoicePrepareReplacementInput,
} from "@corely/contracts";
import { toInvoiceDto } from "../shared/invoice-dto.mapper";
import { InvoiceChangedError, type InvoiceRepoPort } from "../../ports/invoice-repository.port";
import type { VietnameseEInvoiceRecordsPort } from "../../ports/vietnamese-einvoice-records.port";
import type { InvoiceAggregate } from "../../../domain/invoice.aggregate";
import { isInvoiceListDeletionReason } from "../../../domain/invoice-list-visibility";
import type { InvoiceSalesLedgerPort } from "../../ports/invoice-sales-ledger.port";
import {
  matchesUnreplacedOriginal,
  rejectedReplacementOriginalId,
  type ElectronicReplacementProof,
} from "../../services/vietnamese-einvoice-replacement";

type Deps = {
  logger: LoggerPort;
  invoiceRepo: InvoiceRepoPort;
  clock: ClockPort;
  audit: AuditPort;
  unitOfWork: UnitOfWorkPort;
  salesLedger?: Pick<InvoiceSalesLedgerPort, "reverseSale">;
  eInvoices?: Pick<VietnameseEInvoiceRecordsPort, "lock" | "get" | "save">;
  accounting?: {
    assertCorrectionAllowed(
      tenantId: string,
      invoiceId: string,
      tx: TransactionContext
    ): Promise<void>;
  };
};

type ReplacementPreparation = VietnameseEInvoicePrepareReplacementInput &
  ElectronicReplacementProof;

@RequireTenant()
export class CancelInvoiceUseCase extends BaseUseCase<CancelInvoiceInput, CancelInvoiceOutput> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  protected async handle(
    input: CancelInvoiceInput,
    ctx: UseCaseContext
  ): Promise<Result<CancelInvoiceOutput, UseCaseError>> {
    return this.cancel(input, ctx);
  }

  async prepareElectronicReplacement(
    invoiceId: string,
    input: VietnameseEInvoicePrepareReplacementInput,
    proof: ElectronicReplacementProof,
    ctx: UseCaseContext
  ): Promise<Result<CancelInvoiceOutput, UseCaseError>> {
    const parsed = VietnameseEInvoicePrepareReplacementInputSchema.safeParse(input);
    if (!parsed.success || Boolean(parsed.data.recoverRejected) !== "originalInvoiceId" in proof) {
      return err(new ValidationError("A replacement reason and valid reversal date are required."));
    }
    return this.cancel(
      { invoiceId, reason: parsed.data.reason, accountingCorrectionDate: parsed.data.reversalDate },
      ctx,
      { ...parsed.data, ...proof }
    );
  }

  private async cancel(
    input: CancelInvoiceInput & { accountingCorrectionDate?: string },
    ctx: UseCaseContext,
    replacement?: ReplacementPreparation
  ): Promise<Result<CancelInvoiceOutput, UseCaseError>> {
    const { workspaceId, tenantId, userId } = ctx;
    if (!workspaceId || !tenantId) {
      return err(new ValidationError("Tenant and workspace context are required"));
    }

    const reason = input.reason?.trim() || null;
    const hideFromList = !replacement && isInvoiceListDeletionReason(input.reason);
    const isCancellationComplete = (invoice: InvoiceAggregate) =>
      invoice.status === "CANCELED" &&
      (!hideFromList || (invoice.hiddenFromList ?? isInvoiceListDeletionReason(invoice.notes)));
    let invoice = await this.useCaseDeps.invoiceRepo.findById(workspaceId, input.invoiceId);
    if (!invoice) {
      return err(new NotFoundError("Invoice not found"));
    }

    for (let attempt = 0; ; attempt++) {
      if (!replacement && isCancellationComplete(invoice)) {
        return ok({ invoice: toInvoiceDto(invoice) });
      }

      const currentInvoice = invoice;
      const expectedRevision = currentInvoice.revision;
      const previousStatus = currentInvoice.status;
      const wasCanceled = previousStatus === "CANCELED";
      const changedAt = this.useCaseDeps.clock.now();
      if (
        replacement &&
        (!userId ||
          currentInvoice.currency !== "VND" ||
          currentInvoice.legalEntityId !== replacement.legalEntityId ||
          !currentInvoice.number ||
          !currentInvoice.issuedAt ||
          (previousStatus !== "ISSUED" && previousStatus !== "SENT" && !wasCanceled))
      ) {
        return err(new ConflictError("An unsettled issued Vietnamese invoice is required."));
      }
      try {
        currentInvoice.cancel(changedAt, hideFromList);
      } catch (error) {
        return err(
          new ConflictError(error instanceof Error ? error.message : "Invoice cannot be canceled.")
        );
      }

      try {
        const canceled = await this.useCaseDeps.unitOfWork.withinTransaction(async (tx) => {
          const { eInvoices } = this.useCaseDeps;
          if (eInvoices && currentInvoice.currency === "VND") {
            const owner = { tenantId, workspaceId, invoiceId: currentInvoice.id };
            if (replacement || (previousStatus !== "DRAFT" && (!wasCanceled || hideFromList))) {
              await eInvoices.lock(owner, tx);
              const record = await eInvoices.get(owner, tx);
              if (replacement && "originalInvoiceId" in replacement) {
                if (
                  !record ||
                  !userId ||
                  rejectedReplacementOriginalId(currentInvoice, record) !==
                    replacement.originalInvoiceId
                ) {
                  throw new ConflictError(
                    "A definitively rejected electronic replacement is required."
                  );
                }
                const recovered = record.rejectedReplacementRecovery;
                if (currentInvoice.releasedRejectedCorrectionAt || recovered) {
                  if (
                    recovered?.preparedBy === userId &&
                    recovered.reason === replacement.reason &&
                    recovered.reversalDate === replacement.reversalDate
                  ) {
                    const stored = await this.useCaseDeps.invoiceRepo.findById(
                      workspaceId,
                      currentInvoice.id,
                      tx
                    );
                    if (stored?.releasedRejectedCorrectionAt && stored.status === "CANCELED") {
                      return stored;
                    }
                  }
                  throw new ConflictError(
                    "This invoice already has a different recovery decision."
                  );
                }
                const original = await eInvoices.get(
                  { ...owner, invoiceId: replacement.originalInvoiceId },
                  tx
                );
                if (!matchesUnreplacedOriginal(original, record)) {
                  throw new ConflictError(
                    "The rejected replacement must still refer to its accepted original."
                  );
                }
                currentInvoice.releasedRejectedCorrectionAt = changedAt;
                await eInvoices.save(
                  owner,
                  {
                    ...record,
                    rejectedReplacementRecovery: {
                      reason: replacement.reason,
                      reversalDate: replacement.reversalDate,
                      preparedAt: changedAt.toISOString(),
                      preparedBy: userId,
                    },
                  },
                  tx
                );
              } else if (replacement && "xmlSha256" in replacement) {
                if (
                  !record ||
                  !userId ||
                  record.legalEntityId !== replacement.legalEntityId ||
                  record.status.status !== "ACCEPTED" ||
                  record.status.originalInvoiceId ||
                  !record.status.authority?.number ||
                  record.status.xml?.sha256 !== replacement.xmlSha256
                ) {
                  throw new ConflictError(
                    "The accepted original and its archived XML are required."
                  );
                }
                const prepared = record.replacementPreparation;
                if (prepared || wasCanceled || record.status.replacedByInvoiceId) {
                  if (
                    prepared?.preparedBy === userId &&
                    prepared.reason === replacement.reason &&
                    prepared.reversalDate === replacement.reversalDate
                  ) {
                    const stored = await this.useCaseDeps.invoiceRepo.findById(
                      workspaceId,
                      currentInvoice.id,
                      tx
                    );
                    if (stored?.status === "CANCELED") {
                      return stored;
                    }
                  }
                  throw new ConflictError(
                    "This invoice already has a different replacement decision."
                  );
                }
                await eInvoices.save(
                  owner,
                  {
                    ...record,
                    replacementPreparation: {
                      reason: replacement.reason,
                      reversalDate: replacement.reversalDate,
                      preparedAt: changedAt.toISOString(),
                      preparedBy: userId,
                    },
                  },
                  tx
                );
              } else if (record?.status.status === "ACCEPTED") {
                throw new ConflictError(
                  "Use the Vietnamese electronic correction workflow for an accepted invoice."
                );
              } else if (
                record?.status.status === "SUBMITTED" &&
                (record.attemptCount > 0 || record.transactionId)
              ) {
                throw new ConflictError(
                  "Reconcile the Vietnamese e-invoice submission before canceling."
                );
              }
            }
          } else if (replacement) {
            throw new ConflictError("Electronic replacement is unavailable for this invoice.");
          }
          if (previousStatus !== "DRAFT" && !wasCanceled) {
            await this.useCaseDeps.accounting?.assertCorrectionAllowed(
              tenantId,
              currentInvoice.id,
              tx
            );
          }
          await this.useCaseDeps.invoiceRepo.save(workspaceId, currentInvoice, {
            expectedRevision,
            tx,
          });
          if (previousStatus !== "DRAFT" && !wasCanceled) {
            await this.useCaseDeps.salesLedger?.reverseSale(
              currentInvoice,
              { date: input.accountingCorrectionDate, reason, recordedAt: changedAt },
              ctx,
              tx
            );
          }
          await this.useCaseDeps.audit.log(
            {
              tenantId,
              userId: ctx.userId ?? "system",
              action: replacement?.recoverRejected
                ? "invoice.vn-einvoice.rejected-replacement-released"
                : replacement
                  ? "invoice.vn-einvoice.replacement-prepared"
                  : wasCanceled
                    ? "invoice.hidden_from_list"
                    : "invoice.canceled",
              entityType: "Invoice",
              entityId: currentInvoice.id,
              metadata: {
                workspaceId,
                previousStatus,
                invoiceNumber: currentInvoice.number,
                ...(!wasCanceled && { canceledAt: changedAt.toISOString() }),
                ...(wasCanceled && hideFromList && { hiddenAt: changedAt.toISOString() }),
                reason,
                accountingCorrectionDate: input.accountingCorrectionDate,
                ...(replacement ? { reversalDate: replacement.reversalDate } : {}),
                ...(replacement?.recoverRejected
                  ? {
                      originalInvoiceId: currentInvoice.sourceId,
                      releasedAt: changedAt.toISOString(),
                    }
                  : {}),
                hiddenFromList: hideFromList,
              },
            },
            tx
          );
          return currentInvoice;
        });
        return ok({ invoice: toInvoiceDto(canceled) });
      } catch (error) {
        if (error instanceof InvoiceChangedError) {
          const current = await this.useCaseDeps.invoiceRepo.findById(workspaceId, input.invoiceId);
          if (!replacement && current && isCancellationComplete(current)) {
            return ok({ invoice: toInvoiceDto(current) });
          }
          if (attempt === 0 && current?.status === "CANCELED") {
            invoice = current;
            continue;
          }
        }
        throw error;
      }
    }
  }
}
