import { Inject, Injectable } from "@nestjs/common";
import {
  MAX_POSTED_MONEY_AMOUNT,
  VietnameseVatSnapshotSchema,
  localDateSchema,
  type CreateJournalEntryInput,
  type InvoiceAccountingTrace,
  type InvoiceJournalLink,
  type JournalLineInput,
} from "@corely/contracts";
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
  unwrap,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { formatInTimeZone } from "date-fns-tz";
import { AccountingApplication, AccountingLedgerQueries } from "../../../accounting/public";
import { TenantEntitlementService } from "../../../platform/public";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../workspaces/public";
import type { InvoiceSalesLedgerPort } from "../../application/ports/invoice-sales-ledger.port";
import type { InvoiceAggregate } from "../../domain/invoice.aggregate";
import type { InvoicePayment } from "../../domain/invoice.types";

const vietnamPostingDate = (date: Date) => formatInTimeZone(date, "Asia/Ho_Chi_Minh", "yyyy-MM-dd");

const journalLink = (
  entry: { id: string; entryNumber?: string; postingDate: string } | null
): InvoiceJournalLink | undefined =>
  entry?.entryNumber
    ? { id: entry.id, entryNumber: entry.entryNumber, postingDate: entry.postingDate }
    : undefined;

type PilotScope = {
  tenantId: string;
  enabled: boolean;
  context: UseCaseContext;
};

@Injectable()
export class InvoiceSalesLedgerAdapter implements InvoiceSalesLedgerPort {
  constructor(
    @Inject(AccountingApplication)
    private readonly accounting: Pick<
      AccountingApplication,
      "getSetupStatus" | "createJournalEntry" | "postJournalEntry" | "reverseJournalEntry"
    >,
    private readonly ledger: AccountingLedgerQueries,
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaces: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">,
    @Inject(TenantEntitlementService)
    private readonly entitlements: Pick<TenantEntitlementService, "isAppEnabled">
  ) {}

  async postSale(
    invoice: InvoiceAggregate,
    ctx: UseCaseContext,
    tx: TransactionContext,
    assertServiceSale: () => Promise<void>
  ): Promise<boolean> {
    const snapshot = invoice.taxSnapshot;
    const scope = await this.pilotScope(invoice, ctx, tx);
    if (!scope) {
      return false;
    }
    this.assertAvailable(scope);
    const vat = VietnameseVatSnapshotSchema.safeParse(snapshot?.vietnamVat);
    const { subtotalCents, taxCents, totalCents } = invoice.totals;
    if (
      !invoice.number ||
      !invoice.issuedAt ||
      !snapshot ||
      !vat.success ||
      vat.data.legalEntityId !== scope.context.metadata?.accountingLegalEntityId ||
      invoice.invoiceDate !== vat.data.taxDate ||
      ![subtotalCents, taxCents, totalCents].every(
        (value) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_POSTED_MONEY_AMOUNT
      ) ||
      subtotalCents === 0 ||
      BigInt(subtotalCents) + BigInt(taxCents) !== BigInt(totalCents) ||
      subtotalCents !== snapshot.subtotalAmountCents ||
      taxCents !== snapshot.taxTotalAmountCents ||
      totalCents !== snapshot.totalAmountCents
    ) {
      throw new ValidationError(
        "Posting requires a positive VND sale with a matching reviewed VAT snapshot."
      );
    }
    await assertServiceSale();

    const { tenantId } = scope;
    const [ar, revenue, vatAccount] = await Promise.all([
      this.ledger.requireSystemAccountId(tenantId, "AR", "Asset", tx),
      this.ledger.requireSystemAccountId(tenantId, "Revenue", "Income", tx),
      taxCents > 0
        ? this.ledger.requireSystemAccountId(tenantId, "OutputVat", "Liability", tx)
        : undefined,
    ]);
    const line = this.lineFor(invoice);
    const lines = [line(ar, "Debit", totalCents), line(revenue, "Credit", subtotalCents)];
    if (vatAccount) {
      lines.push(line(vatAccount, "Credit", taxCents));
    }
    await this.post(
      {
        postingDate: vat.data.taxDate,
        memo: `Service sale ${invoice.number}`,
        lines,
        sourceType: "Invoice",
        sourceId: invoice.id,
        sourceRef: invoice.number,
      },
      scope
    );
    return true;
  }

  async postSettlement(
    invoice: InvoiceAggregate,
    payment: InvoicePayment,
    creditReference: string | undefined,
    recordedAt: Date,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void> {
    const scope = await this.pilotScope(invoice, ctx, tx);
    const sale =
      scope && (await this.ledger.findSourceEntry(scope.tenantId, "Invoice", invoice.id, tx));
    if (!scope || !sale) {
      return;
    }
    this.assertAvailable(scope);
    if (sale.status !== "Posted") {
      throw new ConflictError("Only a posted sale can receive a receipt.");
    }
    if (creditReference) {
      throw new ValidationError(
        "Ledger-linked invoices require a cash or bank receipt. Use the approved correction workflow for other adjustments."
      );
    }
    if (!payment.idempotencyKey || !payment.receiptChannel) {
      throw new ValidationError(
        "Choose cash or bank and provide an idempotency key for this receipt."
      );
    }

    const postingDate = vietnamPostingDate(payment.paidAt);
    if (postingDate < sale.postingDate || postingDate > vietnamPostingDate(recordedAt)) {
      throw new ValidationError(
        "Set the actual receipt date between the sale date and today in Vietnam."
      );
    }
    const { tenantId } = scope;
    const [ar, received] = await Promise.all([
      this.ledger.requireSystemAccountId(tenantId, "AR", "Asset", tx),
      this.ledger.requireSystemAccountId(
        tenantId,
        payment.receiptChannel === "cash" ? "Cash" : "Bank",
        "Asset",
        tx
      ),
    ]);
    const line = this.lineFor(invoice);
    await this.post(
      {
        postingDate,
        memo: `Receipt for ${invoice.number}`,
        lines: [
          line(received, "Debit", payment.amountCents),
          line(ar, "Credit", payment.amountCents),
        ],
        sourceType: "Payment",
        sourceId: payment.id,
        sourceRef: invoice.number ?? undefined,
      },
      scope
    );
  }

  async reverseSale(
    invoice: InvoiceAggregate,
    correction: { date?: string; reason: string | null; recordedAt: Date },
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void> {
    const scope = await this.pilotScope(invoice, ctx, tx);
    const sale =
      scope && (await this.ledger.findSourceEntry(scope.tenantId, "Invoice", invoice.id, tx));
    if (!scope || !sale) {
      return;
    }
    this.assertAvailable(scope);
    const { date, reason, recordedAt } = correction;
    if (!reason || reason.length > 300) {
      throw new ValidationError("Enter an approved correction reason of up to 300 characters.");
    }
    if (
      !date ||
      !localDateSchema.safeParse(date).success ||
      date > vietnamPostingDate(recordedAt)
    ) {
      throw new ValidationError("Enter the approved correction date, through today in Vietnam.");
    }
    unwrap(
      await this.accounting.reverseJournalEntry.execute(
        {
          entryId: sale.id,
          reversalDate: date,
          reversalMemo: `Correction of ${invoice.number}: ${reason}`,
        },
        scope.context
      )
    );
  }

  async getTrace(
    invoice: InvoiceAggregate,
    ctx: UseCaseContext
  ): Promise<InvoiceAccountingTrace | undefined> {
    const scope = await this.pilotScope(invoice, ctx);
    if (!scope?.enabled || invoice.status === "DRAFT") {
      return undefined;
    }
    const { tenantId } = scope;
    const sale = await this.ledger.findSourceEntry(tenantId, "Invoice", invoice.id);
    const invoiceJournal = journalLink(sale);
    if (!invoiceJournal) {
      return undefined;
    }
    const receipts = await Promise.all(
      invoice.payments.map(async ({ id }) => {
        const journal = journalLink(await this.ledger.findSourceEntry(tenantId, "Payment", id));
        return journal ? [{ paymentId: id, journal }] : [];
      })
    );
    return {
      invoice: invoiceJournal,
      reversal: journalLink(sale?.reversal ?? null),
      receipts: receipts.flat(),
    };
  }

  private lineFor(invoice: InvoiceAggregate) {
    const tags = [
      `customer:${invoice.customerPartyId}`,
      `invoice:${invoice.id}`,
      `invoice-revision:${invoice.revision}`,
    ];
    if (invoice.sourceType === "invoice_correction" && invoice.sourceId) {
      tags.push(`correction-of:${invoice.sourceId}`);
    }
    return (
      ledgerAccountId: string,
      direction: JournalLineInput["direction"],
      amountCents: number
    ): JournalLineInput => ({
      ledgerAccountId,
      direction,
      amountCents,
      currency: "VND",
      reference: invoice.number ?? undefined,
      tags,
    });
  }

  private async post(input: CreateJournalEntryInput, { context }: PilotScope) {
    const { entry } = unwrap(await this.accounting.createJournalEntry.execute(input, context));
    unwrap(await this.accounting.postJournalEntry.execute({ entryId: entry.id }, context));
  }

  private assertAvailable({ enabled, context }: PilotScope) {
    if (!enabled || !context.userId) {
      throw new ForbiddenError(
        "An authenticated actor and enabled Vietnamese ledger are required."
      );
    }
  }

  private async pilotScope(
    invoice: InvoiceAggregate,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<PilotScope | undefined> {
    const { tenantId, workspaceId } = ctx;
    if (
      !tenantId ||
      !workspaceId ||
      invoice.currency !== "VND" ||
      invoice.tenantId !== workspaceId
    ) {
      return undefined;
    }
    const { settings } = await this.accounting.getSetupStatus.getStatus(tenantId, tx);
    const profile = settings?.reportingProfile;
    const legalEntityId = profile?.jurisdiction === "VN" ? profile.legalEntityId : undefined;
    if (!legalEntityId) {
      return undefined;
    }
    const workspace = await this.workspaces.getWorkspaceByIdWithLegalEntity(tenantId, workspaceId);
    const entity = workspace?.legalEntity;
    if (workspace?.legalEntityId !== legalEntityId) {
      if (invoice.taxSnapshot?.vietnamVat?.legalEntityId === legalEntityId && tx) {
        throw new ForbiddenError("The reviewed invoice does not belong to this ledger workspace.");
      }
      return undefined;
    }
    if (
      workspace.tenantId !== tenantId ||
      entity?.id !== legalEntityId ||
      entity.tenantId !== tenantId ||
      entity.kind !== "COMPANY" ||
      entity.countryCode !== "VN" ||
      entity.currency !== "VND" ||
      (invoice.legalEntityId && invoice.legalEntityId !== legalEntityId)
    ) {
      if (tx) {
        throw new ForbiddenError("The verified Vietnamese legal entity must match the invoice.");
      }
      return undefined;
    }
    return {
      tenantId,
      enabled: await this.entitlements.isAppEnabled(tenantId, "accounting"),
      context: {
        ...ctx,
        transaction: tx,
        metadata: {
          ...ctx.metadata,
          accountingLegalEntityId: legalEntityId,
          accountingManagedSource: "Invoices",
        },
      },
    };
  }
}
