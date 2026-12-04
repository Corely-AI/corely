import { createHash } from "node:crypto";
import type {
  CreateJournalEntryInput,
  JournalLineInput,
  PostVendorBillOutput,
  RecordBillPaymentInput,
  RecordBillPaymentOutput,
} from "@corely/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  parseLocalDate,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { ACCOUNTING_APP_ID, type AccountingApplication } from "../../accounting";
import type { TenantEntitlementService } from "../../platform/public";
import type { WorkspaceRepositoryPort } from "../../workspaces/public";
import type { IdempotencyStoragePort } from "../../../shared/ports/idempotency-storage.port";
import type { BillPayment } from "../domain/purchasing.types";
import type { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import { toVendorBillDto } from "./mappers/purchasing-dto.mapper";
import type { BillPaymentRepositoryPort } from "./ports/bill-payment-repository.port";
import type { VendorBillRepositoryPort } from "./ports/vendor-bill-repository.port";
import type { VendorBillVatBasisPort } from "./ports/vendor-bill-vat-basis.port";
import { getIdempotentResult, storeIdempotentResult } from "./use-cases/idempotency";
import type { VendorBillVatReviewService } from "./vendor-bill-vat-review.service";

type PilotScope = { tenantId: string; workspaceId: string; legalEntityId: string; userId: string };
type PilotAccount = "AP" | "OperatingExpense" | "InputVat" | "Cash" | "Bank";

const accountCodes: Record<PilotAccount, string> = {
  AP: "331",
  OperatingExpense: "6422",
  InputVat: "1331",
  Cash: "1111",
  Bank: "1121",
};

type Dependencies = {
  workspaces: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">;
  entitlements: Pick<TenantEntitlementService, "isAppEnabled">;
  basis: VendorBillVatBasisPort;
  reviews: Pick<VendorBillVatReviewService, "get">;
  bills: VendorBillRepositoryPort;
  payments: BillPaymentRepositoryPort;
  accounting: Pick<
    AccountingApplication,
    "getSetupStatus" | "listLedgerAccounts" | "createJournalEntry" | "postJournalEntry"
  >;
  audit: AuditPort;
  clock: ClockPort;
  ids: IdGeneratorPort;
  idempotency: IdempotencyStoragePort;
};

export class VietnameseVendorBillPosting {
  constructor(private readonly deps: Dependencies) {}

  async resolveScope(context: UseCaseContext, scopeRequired = true): Promise<PilotScope | null> {
    const { tenantId, workspaceId, userId } = context;
    if (!tenantId) {
      return null;
    }
    const setup = await this.deps.accounting.getSetupStatus.getStatus(tenantId);
    const profile = setup.settings?.reportingProfile;
    if (!profile) {
      return null;
    }
    if (
      !workspaceId ||
      !userId ||
      !(await this.deps.entitlements.isAppEnabled(tenantId, ACCOUNTING_APP_ID))
    ) {
      if (!scopeRequired) {
        return null;
      }
      throw new ForbiddenError("The authorized Vietnamese pilot workspace is required.");
    }
    const workspace = await this.deps.workspaces.getWorkspaceByIdWithLegalEntity(
      tenantId,
      workspaceId
    );
    const entity = workspace?.legalEntity;
    if (
      workspace?.tenantId !== tenantId ||
      workspace.legalEntityId !== profile.legalEntityId ||
      entity?.id !== profile.legalEntityId ||
      entity.tenantId !== tenantId ||
      entity.kind !== "COMPANY" ||
      entity.countryCode !== "VN" ||
      entity.currency !== "VND"
    ) {
      if (!scopeRequired) {
        return null;
      }
      throw new ForbiddenError("The authorized Vietnamese pilot workspace is required.");
    }
    return { tenantId, workspaceId, legalEntityId: entity.id, userId };
  }

  post(billId: string, scope: PilotScope, context: UseCaseContext): Promise<PostVendorBillOutput> {
    return this.withBill(billId, scope, context, async (bill, ctx, tx) => {
      if (bill.postedJournalEntryId && ["POSTED", "PARTIALLY_PAID", "PAID"].includes(bill.status)) {
        return { vendorBill: toVendorBillDto(bill) };
      }
      if (
        bill.status !== "APPROVED" ||
        !bill.billDate ||
        !bill.supplierPartyId ||
        !bill.billNumber
      ) {
        throw new ValidationError("Posting requires an approved Vietnamese supplier bill.");
      }
      const { review, stale } = await this.deps.reviews.get(bill.id, ctx, tx);
      if (
        !review ||
        stale ||
        review.deductibleVatMinor === null ||
        review.invoiceGrossMinor !== bill.totals.totalCents
      ) {
        throw new ValidationError(
          "Complete the VAT review against the current supplier bill before posting."
        );
      }

      const gross = bill.totals.totalCents;
      const deductible = review.deductibleVatMinor;
      const debit: JournalLineInput[] = [];
      if (gross > deductible) {
        debit.push(
          this.line(await this.account("OperatingExpense", ctx), "Debit", gross - deductible)
        );
      }
      if (deductible > 0) {
        debit.push(this.line(await this.account("InputVat", ctx), "Debit", deductible));
      }
      const payable = this.line(
        await this.account("AP", ctx),
        "Credit",
        gross,
        bill.supplierPartyId
      );
      const journalId = await this.postJournal(
        {
          postingDate: bill.billDate,
          memo: `Supplier bill ${bill.billNumber}`,
          lines: [...debit, payable],
          sourceType: "VendorBill",
          sourceId: bill.id,
          sourceRef: bill.billNumber,
        },
        ctx
      );
      const now = this.deps.clock.now();
      bill.setPostedJournalEntry(journalId, now);
      bill.post(now, now);
      await this.deps.bills.save(scope.tenantId, bill, tx);
      await this.deps.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "purchasing.bill.posted",
          entityType: "VendorBill",
          entityId: bill.id,
          metadata: {
            workspaceId: scope.workspaceId,
            legalEntityId: scope.legalEntityId,
            journalEntryId: journalId,
            vatProfileId: review.vatProfileId,
            vatReviewVersion: review.version,
            invoiceEvidenceRef: review.invoiceEvidenceRef,
          },
        },
        tx
      );
      return { vendorBill: toVendorBillDto(bill) };
    });
  }

  recordPayment(
    input: RecordBillPaymentInput,
    scope: PilotScope,
    context: UseCaseContext
  ): Promise<RecordBillPaymentOutput> {
    return this.withBill(input.vendorBillId, scope, context, async (bill, ctx, tx) => {
      if (!input.idempotencyKey) {
        throw new ValidationError(
          "An idempotency key is required to record this supplier payment."
        );
      }
      const { tenantId, workspaceId, userId } = scope;
      const requestHash = createHash("sha256")
        .update(
          JSON.stringify([
            input.amountCents,
            input.currency,
            input.paymentDate,
            input.method,
            input.reference ?? null,
            input.notes ?? null,
            input.bankAccountId ?? null,
          ])
        )
        .digest("hex");
      const replay = {
        actionKey: `purchasing.vn-bill-payment:${workspaceId}:${bill.id}`,
        idempotency: this.deps.idempotency,
        idempotencyKey: input.idempotencyKey,
        tenantId,
        transaction: tx,
      };
      const previous = await getIdempotentResult<{
        requestHash: string;
        result: RecordBillPaymentOutput;
      }>(replay);
      if (previous) {
        if (previous.requestHash !== requestHash) {
          throw new ConflictError(
            "This payment request already used the idempotency key for different details."
          );
        }
        return previous.result;
      }
      if (
        !bill.postedJournalEntryId ||
        !bill.supplierPartyId ||
        !bill.billDate ||
        (bill.status !== "POSTED" && bill.status !== "PARTIALLY_PAID")
      ) {
        throw new ValidationError("Post the approved supplier bill before recording payment.");
      }
      if (
        input.currency !== "VND" ||
        !Number.isSafeInteger(input.amountCents) ||
        input.amountCents < 1 ||
        input.amountCents > bill.totals.dueCents ||
        input.paymentDate < bill.billDate
      ) {
        throw new ValidationError(
          "Use a valid whole-đồng payment within the outstanding balance and bill dates."
        );
      }
      if (input.method !== "BANK_TRANSFER" && input.method !== "CASH") {
        throw new ValidationError(
          "The Vietnamese pilot supports bank transfer and cash supplier payments."
        );
      }
      const paymentAccount = await this.account(input.method === "CASH" ? "Cash" : "Bank", ctx);
      if (input.bankAccountId && input.bankAccountId !== paymentAccount) {
        throw new ValidationError("Select the approved Vietnamese bank or cash account.");
      }
      const now = this.deps.clock.now();
      const payment: BillPayment = {
        id: this.deps.ids.newId(),
        vendorBillId: bill.id,
        currency: "VND",
        amountCents: input.amountCents,
        paymentDate: parseLocalDate(input.paymentDate),
        method: input.method,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        recordedAt: now,
        recordedByUserId: userId,
        journalEntryId: null,
      };
      payment.journalEntryId = await this.postJournal(
        {
          postingDate: payment.paymentDate,
          memo: `Supplier payment for ${bill.billNumber ?? bill.id}`,
          lines: [
            this.line(
              await this.account("AP", ctx),
              "Debit",
              payment.amountCents,
              bill.supplierPartyId
            ),
            this.line(paymentAccount, "Credit", payment.amountCents),
          ],
          sourceType: "BillPayment",
          sourceId: payment.id,
          sourceRef: bill.id,
        },
        ctx
      );
      bill.addPayment(payment, now);
      await this.deps.payments.create(tenantId, payment, tx);
      await this.deps.bills.save(tenantId, bill, tx);
      await this.deps.audit.log(
        {
          tenantId,
          userId,
          action: "purchasing.bill.payment.recorded",
          entityType: "VendorBill",
          entityId: bill.id,
          metadata: { workspaceId, paymentId: payment.id, journalEntryId: payment.journalEntryId },
        },
        tx
      );

      const result = { vendorBill: toVendorBillDto(bill) };
      await storeIdempotentResult({ ...replay, body: { requestHash, result } });
      return result;
    });
  }

  private withBill<T>(
    billId: string,
    scope: PilotScope,
    context: UseCaseContext,
    task: (bill: VendorBillAggregate, context: UseCaseContext, tx: TransactionContext) => Promise<T>
  ): Promise<T> {
    return this.deps.basis.withBill({ ...scope, billId }, async (basis, tx) => {
      if (basis?.currency !== "VND") {
        throw new NotFoundError(
          "The Vietnamese supplier bill was not found in the selected workspace."
        );
      }
      const bill = await this.deps.bills.findById(scope.tenantId, billId, scope.workspaceId, tx);
      if (bill?.workspaceId !== scope.workspaceId) {
        throw new NotFoundError(
          "The Vietnamese supplier bill was not found in the selected workspace."
        );
      }
      if (bill.amountScale !== 0) {
        throw new ValidationError(
          "This historical supplier bill has no confirmed whole-đồng basis."
        );
      }
      return task(
        bill,
        {
          ...context,
          transaction: tx,
          metadata: {
            ...context.metadata,
            accountingLegalEntityId: scope.legalEntityId,
            accountingManagedSource: "Purchasing",
          },
        },
        tx
      );
    });
  }

  private async account(key: PilotAccount, ctx: UseCaseContext): Promise<string> {
    const code = accountCodes[key];
    const lookup = await this.deps.accounting.listLedgerAccounts.execute(
      { search: code, isActive: true, limit: 25 },
      ctx
    );
    if ("error" in lookup) {
      throw lookup.error;
    }
    const account = lookup.value.accounts.find(
      (candidate) => candidate.code === code && candidate.systemAccountKey === key
    );
    if (!account) {
      throw new ValidationError(`The approved Vietnamese chart needs active account ${code}.`);
    }
    return account.id;
  }

  private line(
    ledgerAccountId: string,
    direction: JournalLineInput["direction"],
    amountCents: number,
    supplierId?: string
  ): JournalLineInput {
    return {
      ledgerAccountId,
      direction,
      amountCents,
      currency: "VND",
      ...(supplierId ? { tags: [`supplier:${supplierId}`] } : {}),
    };
  }

  private async postJournal(input: CreateJournalEntryInput, ctx: UseCaseContext): Promise<string> {
    const created = await this.deps.accounting.createJournalEntry.execute(input, ctx);
    if ("error" in created) {
      throw created.error;
    }
    const posted = await this.deps.accounting.postJournalEntry.execute(
      { entryId: created.value.entry.id },
      ctx
    );
    if ("error" in posted) {
      throw posted.error;
    }
    return posted.value.entry.id;
  }
}
