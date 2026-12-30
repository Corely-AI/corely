import {
  BaseUseCase,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ConflictError,
  NotFoundError,
  ForbiddenError,
  ValidationError,
  err,
  ok,
  RequireTenant,
} from "@corely/kernel";
import type {
  PostVendorBillInput,
  PostVendorBillOutput,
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
import type { VendorBillDeps } from "./purchasing-bill.deps";
import { resolveAccountForLine } from "./purchasing-bill.deps";

@RequireTenant()
export class PostVendorBillUseCase extends BaseUseCase<PostVendorBillInput, PostVendorBillOutput> {
  constructor(private readonly services: VendorBillDeps) {
    super({ logger: services.logger });
  }

  protected async handle(
    input: PostVendorBillInput,
    ctx: UseCaseContext
  ): Promise<Result<PostVendorBillOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;
    if (!ctx.userId) {
      return err(new ValidationError("userId is required"));
    }

    const vendorBill = await this.services.repo.findById(
      tenantId,
      input.vendorBillId,
      ctx.workspaceId
    );
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
    }
    if (vendorBill.currency === "VND" && this.services.vietnamesePosting) {
      const pilot = await this.services.vietnamesePosting.resolveScope(ctx);
      if (pilot) {
        return ok(await this.services.vietnamesePosting.post(vendorBill.id, pilot, ctx));
      }
    }
    if (vendorBill.amountScale === 0) {
      return err(
        new ConflictError("Restore the verified Vietnamese pilot ledger before posting this bill.")
      );
    }

    const actionKey = vendorBill.workspaceId
      ? `purchasing.post-bill:${vendorBill.id}`
      : "purchasing.post-bill";
    const cached = await getIdempotentResult<PostVendorBillOutput>({
      idempotency: this.services.idempotency,
      actionKey,
      tenantId,
      idempotencyKey: input.idempotencyKey,
    });
    if (cached) {
      if (cached.vendorBill.id !== vendorBill.id) {
        return err(new ValidationError("This idempotency key belongs to another bill"));
      }
      return ok(cached);
    }

    if (
      vendorBill.status !== "APPROVED" ||
      !vendorBill.supplierPartyId ||
      !vendorBill.billDate ||
      !vendorBill.currency
    ) {
      return err(new ValidationError("Only complete, approved vendor bills can be posted"));
    }
    const { supplierPartyId, billDate, currency } = vendorBill;

    if (currency === "VND") {
      const ledger = await this.services.accounting.getSetupStatus.getStatus(tenantId);
      if (ledger.settings?.reportingProfile?.jurisdiction === "VN") {
        return err(new ConflictError("Use Vietnamese supplier posting for this pilot bill."));
      }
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
      return err(new ValidationError("Default AP account is required for posting"));
    }

    const debitBuckets = new Map<string, number>();
    for (let idx = 0; idx < vendorBill.lineItems.length; idx += 1) {
      const line = vendorBill.lineItems[idx];
      const amount = line.quantity * line.unitCostCents;
      if (amount === 0) {
        continue;
      }
      const resolved = await resolveAccountForLine({
        line,
        tenantId,
        supplierPartyId,
        mappingRepo: this.services.mappingRepo,
        defaultExpenseAccountId: settings.defaultExpenseAccountId,
      });
      if (!resolved) {
        return err(
          new ValidationError(
            `Missing GL account mapping for line ${idx + 1}`,
            { lineIndex: idx },
            "MISSING_GL_MAPPING"
          )
        );
      }
      debitBuckets.set(resolved, (debitBuckets.get(resolved) ?? 0) + amount);
    }

    const ledgerCtx = await purchasingLedgerContext(ctx, this.services);
    if (!ledgerCtx) {
      return err(
        new ForbiddenError("This workspace does not belong to the accounting legal entity.")
      );
    }

    const createInput: CreateJournalEntryInput = {
      postingDate: billDate,
      memo: `Vendor Bill ${vendorBill.billNumber ?? vendorBill.id} posted`,
      lines: [
        ...Array.from(debitBuckets.entries()).map(([ledgerAccountId, amountCents]) => ({
          ledgerAccountId,
          direction: "Debit" as const,
          amountCents,
          currency,
        })),
        {
          ledgerAccountId: settings.defaultAccountsPayableAccountId,
          direction: "Credit" as const,
          amountCents: vendorBill.totals.totalCents,
          currency,
        },
      ],
      sourceType: "VendorBill",
      sourceId: vendorBill.id,
      sourceRef: vendorBill.billNumber ?? undefined,
    };

    // Purchasing settings have no transaction port; saving the (possibly new) defaults first is
    // harmless if the posting below rolls back.
    await this.services.settingsRepo.save(settings);
    const result = await withPurchasingLedgerTransaction(
      ctx,
      ledgerCtx,
      this.services.unitOfWork,
      async (ledger, tx) => {
        const bill = tx
          ? await this.services.repo.findByIdForUpdate(tenantId, vendorBill.id, ctx.workspaceId, tx)
          : vendorBill;
        if (bill?.status !== "APPROVED") {
          throw new ConflictError("The vendor bill changed. Reload it before posting.");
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

        const now = this.services.clock.now();
        try {
          bill.setPostedJournalEntry(created.value.entry.id, now);
          bill.post(now, now);
        } catch (error) {
          throw new ValidationError((error as Error).message);
        }

        await this.services.repo.save(tenantId, bill, tx);
        await this.services.audit.log(
          {
            tenantId,
            userId: ctx.userId!,
            action: "purchasing.bill.posted",
            entityType: "VendorBill",
            entityId: bill.id,
            metadata: { journalEntryId: created.value.entry.id },
          },
          tx
        );

        const output = { vendorBill: toVendorBillDto(bill) };
        await storeIdempotentResult({
          idempotency: this.services.idempotency,
          actionKey,
          tenantId,
          idempotencyKey: input.idempotencyKey,
          body: output,
          transaction: tx,
        });
        return output;
      },
      { atomicWithoutProfile: Boolean(this.services.safety && vendorBill.workspaceId) }
    );

    return ok(result);
  }
}
