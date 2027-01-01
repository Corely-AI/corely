import { createHash } from "node:crypto";
import {
  BaseUseCase,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  type TransactionContext,
  ConflictError,
  ValidationError,
  NotFoundError,
  ForbiddenError,
  err,
  ok,
  parseLocalDate,
  RequireTenant,
} from "@corely/kernel";
import type {
  RecordBillPaymentInput,
  RecordBillPaymentOutput,
  CreateJournalEntryInput,
  PostJournalEntryInput,
} from "@corely/contracts";
import { PurchasingSettingsAggregate } from "../../domain/settings.aggregate";
import { toVendorBillDto } from "../mappers/purchasing-dto.mapper";
import { getIdempotentResult, storeIdempotentResult } from "./idempotency";
import {
  purchasingLedgerContext,
  withPurchasingLedgerTransaction,
} from "../statutory-ledger-context";
import type { PaymentDeps } from "./purchasing-payment.deps";
import type { BillPayment } from "../../domain/purchasing.types";
import type { VendorBillAggregate } from "../../domain/vendor-bill.aggregate";
import { publishFinanceRuleOwnerEvent } from "../../../../shared/finance-inbox/finance-rule-owner";

@RequireTenant()
export class RecordBillPaymentUseCase extends BaseUseCase<
  RecordBillPaymentInput,
  RecordBillPaymentOutput
> {
  constructor(private readonly services: PaymentDeps) {
    super({ logger: services.logger });
  }

  protected async handle(
    input: RecordBillPaymentInput,
    ctx: UseCaseContext
  ): Promise<Result<RecordBillPaymentOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;
    const userId = ctx.userId;
    if (!userId) {
      return err(new ValidationError("userId is required"));
    }

    const vendorBill = await this.services.billRepo.findById(
      tenantId,
      input.vendorBillId,
      ctx.workspaceId,
      ctx.transaction
    );
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
    }
    if (input.confirmedExternally) {
      return ok(
        await this.recordExternalPayment(input, tenantId, ctx.workspaceId, userId, ctx.transaction)
      );
    }
    const ledgerCtx =
      vendorBill.amountScale === 0 ? ctx : await purchasingLedgerContext(ctx, this.services);
    if (!ledgerCtx) {
      return err(
        new ForbiddenError("This workspace does not belong to the accounting legal entity.")
      );
    }
    const actionKey = vendorBill.workspaceId
      ? `purchasing.record-payment:${vendorBill.id}`
      : "purchasing.record-payment";
    const replay = {
      idempotency: this.services.idempotency,
      actionKey,
      tenantId,
      idempotencyKey: input.idempotencyKey,
    };
    const cached = await getIdempotentResult<RecordBillPaymentOutput>(replay);
    if (cached) {
      if (cached.vendorBill.id !== vendorBill.id) {
        return err(new ValidationError("This idempotency key belongs to another bill"));
      }
      return ok(cached);
    }

    if (vendorBill.amountScale === 0) {
      const posting = this.services.vietnamesePosting;
      const pilot = await posting?.resolveScope(ctx, false);
      if (!pilot || !posting) {
        return err(
          new ConflictError(
            "Restore the verified Vietnamese pilot ledger before settling this bill."
          )
        );
      }
      return ok(await posting.recordPayment(input, pilot, ctx));
    }

    if (
      vendorBill.currency === "VND" &&
      (await this.services.accounting.getSetupStatus.getStatus(tenantId)).settings?.reportingProfile
        ?.jurisdiction === "VN"
    ) {
      return err(
        new ConflictError(
          "This historical VND bill is frozen in Corely after Vietnamese pilot activation. Settle it in the legacy accounting system."
        )
      );
    }

    let settings = await this.services.settingsRepo.findByTenant(tenantId);
    if (!settings) {
      settings = PurchasingSettingsAggregate.createDefault({
        id: this.services.idGenerator.newId(),
        tenantId,
        now: this.services.clock.now(),
      });
    }

    if (!settings.defaultAccountsPayableAccountId) {
      return err(new ValidationError("Default AP account is required for payments"));
    }

    const bankAccountId = input.bankAccountId || settings.defaultBankAccountId;
    if (!bankAccountId) {
      return err(new ValidationError("Bank account is required for payment posting"));
    }

    const now = this.services.clock.now();
    const payment = this.paymentFrom(input, userId, now);

    const createInput: CreateJournalEntryInput = {
      postingDate: payment.paymentDate,
      memo: `Payment for Vendor Bill ${vendorBill.billNumber ?? vendorBill.id}`,
      lines: [
        {
          ledgerAccountId: settings.defaultAccountsPayableAccountId,
          direction: "Debit",
          amountCents: payment.amountCents,
          currency: payment.currency,
        },
        {
          ledgerAccountId: bankAccountId,
          direction: "Credit",
          amountCents: payment.amountCents,
          currency: payment.currency,
        },
      ],
      sourceType: "BillPayment",
      sourceId: payment.id,
      sourceRef: vendorBill.billNumber ?? undefined,
    };

    // Purchasing settings have no transaction port; saving the (possibly new) defaults first is
    // harmless if the payment below rolls back.
    await this.services.settingsRepo.save(settings);
    // The journal, payment, bill balance and replay result commit together,
    // so a failed persistence step leaves no posted journal behind for a retry to duplicate.
    const result = await withPurchasingLedgerTransaction(
      ctx,
      ledgerCtx,
      this.services.unitOfWork,
      async (ledger, tx) => {
        // Legacy keys are shared across workspace-null bills in the tenant.
        if (tx && input.idempotencyKey && !vendorBill.workspaceId) {
          await this.services.idempotency.lock?.(actionKey, tenantId, input.idempotencyKey, tx);
        }
        const bill = tx
          ? await this.services.billRepo.findByIdForUpdate(
              tenantId,
              vendorBill.id,
              ctx.workspaceId,
              tx
            )
          : vendorBill;
        if (!bill) {
          throw new ConflictError("The vendor bill changed. Reload it before recording a payment.");
        }
        const previous = await getIdempotentResult<RecordBillPaymentOutput>({
          ...replay,
          transaction: tx,
        });
        if (previous) {
          if (previous.vendorBill.id !== bill.id) {
            throw new ValidationError("This idempotency key belongs to another bill");
          }
          return previous;
        }
        if (
          bill.status !== "POSTED" &&
          (bill.status !== "PARTIALLY_PAID" || bill.allowsExternalSettlement)
        ) {
          throw new ValidationError("Payments can only be recorded on posted vendor bills");
        }
        if (bill.totals.dueCents < payment.amountCents) {
          throw new ValidationError("Payment exceeds remaining balance");
        }
        if (bill.workspaceId && this.services.safety) {
          if (!tx) {
            throw new ConflictError("Spend verification requires a transaction.");
          }
          await this.services.safety.assertClear(
            { kind: "BILL", id: bill.id },
            { tenantId, workspaceId: bill.workspaceId },
            tx
          );
        }
        const created = await this.services.accounting.createJournalEntry.execute(
          createInput,
          ledger
        );
        if ("error" in created) {
          throw created.error;
        }
        const postInput: PostJournalEntryInput = { entryId: created.value.entry.id };
        const posted = await this.services.accounting.postJournalEntry.execute(postInput, ledger);
        if ("error" in posted) {
          throw posted.error;
        }

        payment.journalEntryId = created.value.entry.id;
        try {
          bill.addPayment(payment, now);
        } catch (error) {
          throw new ValidationError((error as Error).message);
        }

        await this.services.paymentRepo.create(tenantId, payment, tx);
        await this.services.billRepo.save(tenantId, bill, tx);
        await this.publishSettlement(bill, userId, tx);
        await this.services.audit.log(
          {
            tenantId,
            userId: ctx.userId!,
            action: "purchasing.bill.payment.recorded",
            entityType: "VendorBill",
            entityId: bill.id,
            metadata: { paymentId: payment.id, journalEntryId: payment.journalEntryId },
          },
          tx
        );

        const output = { vendorBill: toVendorBillDto(bill) };
        await storeIdempotentResult({
          ...replay,
          body: output,
          transaction: tx,
        });
        return output;
      },
      { atomicWithoutProfile: true }
    );

    return ok(result);
  }

  private paymentFrom(input: RecordBillPaymentInput, userId: string, now: Date): BillPayment {
    return {
      id: this.services.idGenerator.newId(),
      vendorBillId: input.vendorBillId,
      amountCents: input.amountCents,
      currency: input.currency,
      paymentDate: parseLocalDate(input.paymentDate),
      method: input.method,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      recordedAt: now,
      recordedByUserId: userId,
      journalEntryId: null,
    };
  }

  private async recordExternalPayment(
    input: RecordBillPaymentInput,
    tenantId: string,
    workspaceId: string | null | undefined,
    userId: string,
    transaction?: TransactionContext
  ) {
    if (!workspaceId || !this.services.unitOfWork) {
      throw new ConflictError("External settlement requires a workspace bill and a transaction");
    }
    const reference = input.reference?.trim();
    const idempotencyKey = input.idempotencyKey?.trim();
    if (!reference || reference.length > 150 || !idempotencyKey || idempotencyKey.length > 128) {
      throw new ValidationError("Enter a confirmation reference and supply a payment request key");
    }
    if (input.bankAccountId) {
      throw new ValidationError("An external payment uses a confirmation reference for evidence");
    }
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          input.amountCents,
          input.currency,
          input.paymentDate,
          input.method,
          reference,
          input.notes,
        ])
      )
      .digest("hex");
    const record = async (tx: TransactionContext) => {
      const bill = await this.services.billRepo.findByIdForUpdate(
        tenantId,
        input.vendorBillId,
        workspaceId,
        tx
      );
      if (!bill || bill.workspaceId !== workspaceId) {
        throw new NotFoundError("Workspace vendor bill not found");
      }
      const replay = {
        idempotency: this.services.idempotency,
        actionKey: `purchasing.record-external-payment:${workspaceId}:${bill.id}:${userId}`,
        tenantId,
        idempotencyKey,
        transaction: tx,
      };
      const stored = await getIdempotentResult<{
        fingerprint: string;
        result: RecordBillPaymentOutput;
      }>(replay);
      if (stored) {
        if (stored.fingerprint !== fingerprint) {
          throw new ConflictError("The payment request key was used for a different confirmation");
        }
        return stored.result;
      }
      await this.services.safety?.assertClear(
        { kind: "BILL", id: bill.id },
        { tenantId, workspaceId },
        tx
      );
      if (
        bill.currency === "VND" &&
        (await this.services.accounting.getSetupStatus.getStatus(tenantId)).settings
          ?.reportingProfile?.jurisdiction === "VN"
      ) {
        throw new ConflictError("Settle this VND bill through its existing accounting workflow");
      }
      const now = this.services.clock.now();
      const payment = this.paymentFrom({ ...input, reference }, userId, now);
      bill.addExternalPayment(payment, now);
      await this.services.paymentRepo.create(tenantId, payment, tx);
      await this.services.billRepo.save(tenantId, bill, tx);
      await this.publishSettlement(bill, userId, tx);
      await this.services.audit.log(
        {
          tenantId,
          userId,
          action: "purchasing.bill.payment.recorded",
          entityType: "VendorBill",
          entityId: bill.id,
          metadata: { workspaceId, paymentId: payment.id, confirmedExternally: true },
        },
        tx
      );
      const result = { vendorBill: toVendorBillDto(bill) };
      await storeIdempotentResult({ ...replay, body: { fingerprint, result } });
      return result;
    };
    return transaction ? record(transaction) : this.services.unitOfWork.withinTransaction(record);
  }

  private async publishSettlement(
    bill: VendorBillAggregate,
    actorUserId: string,
    tx?: TransactionContext
  ) {
    if (!tx || !this.services.outbox || !bill.workspaceId || bill.status !== "PAID") return;
    await publishFinanceRuleOwnerEvent(
      this.services.outbox,
      bill.tenantId,
      {
        workspaceId: bill.workspaceId,
        actorUserId,
        source: { kind: "BILL", id: bill.id },
        revision: bill.updatedAt.toISOString(),
        occurredAt: this.services.clock.now().toISOString(),
        event: "SETTLEMENT_RECORDED",
      },
      tx
    );
  }
}
