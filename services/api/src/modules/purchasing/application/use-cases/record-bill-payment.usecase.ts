import {
  BaseUseCase,
  type Result,
  type UseCaseContext,
  type UseCaseError,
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
    if (!ctx.userId) {
      return err(new ValidationError("userId is required"));
    }

    const vendorBill = await this.services.billRepo.findById(
      tenantId,
      input.vendorBillId,
      ctx.workspaceId
    );
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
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

    const paymentDate = parseLocalDate(input.paymentDate);
    const now = this.services.clock.now();

    const payment: BillPayment = {
      id: this.services.idGenerator.newId(),
      vendorBillId: vendorBill.id,
      amountCents: input.amountCents,
      currency: input.currency,
      paymentDate,
      method: input.method,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      recordedAt: now,
      recordedByUserId: ctx.userId,
      journalEntryId: null,
    };

    const createInput: CreateJournalEntryInput = {
      postingDate: paymentDate,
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
        if (bill.status !== "POSTED" && bill.status !== "PARTIALLY_PAID") {
          throw new ValidationError("Payments can only be recorded on posted vendor bills");
        }
        if (bill.totals.dueCents < payment.amountCents) {
          throw new ValidationError("Payment exceeds remaining balance");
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
}
