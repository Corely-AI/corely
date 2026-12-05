import { randomUUID } from "node:crypto";
import { Injectable, Inject } from "@nestjs/common";
import type { RecalculateTaxFilingResponse, TaxFilingActivityEvent } from "@corely/contracts";
import {
  BaseUseCase,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  NotFoundError,
  ValidationError,
  ok,
  err,
  RequireTenant,
  OUTBOX_PORT,
  type OutboxPort,
  UNIT_OF_WORK,
  type UnitOfWorkPort,
} from "@corely/kernel";
import type { TaxReportEntity } from "../../domain/entities";
import { TaxReportRepoPort } from "../../domain/ports";
import { GetTaxFilingDetailUseCase } from "./get-tax-filing-detail.use-case";
import { FilingExpenseQuery } from "../../../expenses/public";
import { FilingInvoiceQuery } from "../../../invoices/public";
import {
  SourceTaxSnapshotWriter,
  type SourceTaxSnapshotInput,
} from "../ports/source-tax-snapshot-writer.port";

const snapshotMinimum = -2_147_483_648;
const snapshotMaximum = 2_147_483_647;

type FilingInvoiceSource = {
  id: string;
  currency: string;
  lines: Array<{ qty: number; unitPriceCents: number }>;
  taxSnapshot: unknown;
};

/**
 * RecalculateTaxFilingUseCase
 *
 * Backfills tax snapshots for source documents in the filing's currency and period,
 * emits a TaxFilingRecalculated domain event, and refreshes the detail view.
 */
@RequireTenant()
@Injectable()
export class RecalculateTaxFilingUseCase extends BaseUseCase<string, RecalculateTaxFilingResponse> {
  constructor(
    private readonly reportRepo: TaxReportRepoPort,
    private readonly detailUseCase: GetTaxFilingDetailUseCase,
    private readonly expenses: FilingExpenseQuery,
    private readonly invoices: FilingInvoiceQuery,
    private readonly snapshots: SourceTaxSnapshotWriter,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(UNIT_OF_WORK) private readonly transactions: UnitOfWorkPort
  ) {
    super({});
  }

  protected async handle(
    filingId: string,
    ctx: UseCaseContext
  ): Promise<Result<RecalculateTaxFilingResponse, UseCaseError>> {
    const workspaceId = ctx.workspaceId || ctx.tenantId!;
    const report = await this.reportRepo.findById(workspaceId, filingId);
    if (!report) {
      return err(new NotFoundError("Filing not found", { code: "Tax:FilingNotFound" }));
    }

    const [expenses, invoiceSnapshots] = await Promise.all([
      this.expenses.listApproved(
        workspaceId,
        report.periodStart,
        report.periodEnd,
        report.currency
      ),
      this.resolveInvoiceSnapshots(workspaceId, report),
    ]);
    const expenseSnapshots: SourceTaxSnapshotInput[] = expenses.map((expense) => {
      const tax = expense.taxAmountCents ?? 0;
      return {
        tenantId: workspaceId,
        sourceType: "EXPENSE",
        sourceId: expense.id,
        subtotalAmountCents: expense.totalAmountCents - tax,
        taxTotalAmountCents: tax,
        totalAmountCents: expense.totalAmountCents,
        currency: expense.currency,
        calculatedAt: expense.expenseDate,
      };
    });
    const snapshots = [...expenseSnapshots, ...invoiceSnapshots];
    for (const snapshot of snapshots) {
      this.validateSnapshotAmounts(snapshot);
    }

    const recalculatedAt = new Date().toISOString();
    const meta = {
      ...(report.meta ?? {}),
      lastRecalculatedAt: recalculatedAt,
      activity: this.appendActivity(report.meta, {
        id: randomUUID(),
        type: "recalculated",
        timestamp: recalculatedAt,
        actor: ctx.userId ? { id: ctx.userId } : undefined,
        payload: {
          lastRecalculatedAt: recalculatedAt,
        },
      }),
    };
    await this.transactions.withinTransaction(async (tx) => {
      await this.reportRepo.updateMeta(
        { tenantId: workspaceId, reportId: filingId, meta, expectedUpdatedAt: report.updatedAt },
        tx
      );
      for (const snapshot of snapshots) {
        await this.snapshots.upsert(snapshot, tx);
      }
      await this.outbox.enqueue(
        {
          eventType: "TaxFilingRecalculated",
          payload: { filingId, tenantId: workspaceId, recalculatedAt },
          tenantId: workspaceId,
        },
        tx
      );
    });

    const refreshed = await this.detailUseCase.execute(filingId, ctx);
    if ("error" in refreshed) {
      return refreshed;
    }
    return ok({ filing: refreshed.value.filing });
  }

  private resolveInvoiceAmounts(invoice: FilingInvoiceSource): {
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
  } {
    const snapshot =
      invoice.taxSnapshot && typeof invoice.taxSnapshot === "object"
        ? (invoice.taxSnapshot as Record<string, unknown>)
        : null;

    const snapshotSubtotal = this.readNumber(snapshot, "subtotalAmountCents");
    const snapshotTax =
      this.readNumber(snapshot, "taxTotalAmountCents") ??
      this.readNumber(snapshot, "totalTaxAmountCents");
    const snapshotTotal = this.readNumber(snapshot, "totalAmountCents");

    const subtotalCents =
      snapshotSubtotal ??
      invoice.lines.reduce((sum, line) => sum + line.qty * line.unitPriceCents, 0);
    const taxCents = snapshotTax ?? 0;
    const totalCents = snapshotTotal ?? subtotalCents + taxCents;

    return {
      subtotalCents,
      taxCents,
      totalCents,
    };
  }

  private resolveInvoiceTaxDate(invoice: {
    invoiceDate: Date | null;
    issuedAt: Date | null;
    createdAt: Date;
  }): Date {
    return invoice.invoiceDate ?? invoice.issuedAt ?? invoice.createdAt;
  }

  private resolveFinalPaymentDate(payments: Array<{ paidAt: Date }>): Date | null {
    if (payments.length === 0) {
      return null;
    }
    return payments.reduce(
      (latest, payment) => (payment.paidAt > latest ? payment.paidAt : latest),
      payments[0].paidAt
    );
  }

  private buildInvoiceSnapshot(params: {
    workspaceId: string;
    invoice: FilingInvoiceSource;
    calculatedAt: Date;
  }): SourceTaxSnapshotInput {
    const { subtotalCents, taxCents, totalCents } = this.resolveInvoiceAmounts(params.invoice);
    const invoiceBreakdown = params.invoice.taxSnapshot
      ? JSON.stringify(params.invoice.taxSnapshot)
      : "{}";

    return {
      tenantId: params.workspaceId,
      sourceType: "INVOICE",
      sourceId: params.invoice.id,
      subtotalAmountCents: subtotalCents,
      taxTotalAmountCents: taxCents,
      totalAmountCents: totalCents,
      currency: params.invoice.currency,
      calculatedAt: params.calculatedAt,
      breakdownJson: invoiceBreakdown,
    };
  }

  private async resolveInvoiceSnapshots(
    workspaceId: string,
    report: TaxReportEntity
  ): Promise<SourceTaxSnapshotInput[]> {
    const { type, periodStart, periodEnd, currency } = report;
    if (type === "VAT_ANNUAL" || type === "VAT_ADVANCE") {
      const invoices = await this.invoices.listForVat(
        workspaceId,
        periodStart,
        periodEnd,
        currency
      );
      return invoices.map((invoice) =>
        this.buildInvoiceSnapshot({
          workspaceId,
          invoice,
          calculatedAt: this.resolveInvoiceTaxDate(invoice),
        })
      );
    }
    if (type !== "INCOME_TAX") {
      return [];
    }
    const invoices = await this.invoices.listPaid(workspaceId, currency);

    return invoices.flatMap((invoice) => {
      const finalPaymentDate = this.resolveFinalPaymentDate(invoice.payments);
      if (!finalPaymentDate || finalPaymentDate < periodStart || finalPaymentDate > periodEnd) {
        return [];
      }
      return [this.buildInvoiceSnapshot({ workspaceId, invoice, calculatedAt: finalPaymentDate })];
    });
  }

  private validateSnapshotAmounts(snapshot: SourceTaxSnapshotInput): void {
    const amounts = [
      snapshot.subtotalAmountCents,
      snapshot.taxTotalAmountCents,
      snapshot.totalAmountCents,
    ];
    if (
      amounts.some(
        (amount) =>
          !Number.isInteger(amount) || amount < snapshotMinimum || amount > snapshotMaximum
      )
    ) {
      throw new ValidationError(
        "A source document exceeds the amount range supported by this filing.",
        {
          sourceType: snapshot.sourceType,
          sourceId: snapshot.sourceId,
        }
      );
    }
  }

  private readNumber(snapshot: Record<string, unknown> | null, key: string): number | null {
    if (!snapshot) {
      return null;
    }
    const value = snapshot[key];
    return typeof value === "number" ? value : null;
  }

  private appendActivity(
    meta: Record<string, unknown> | null | undefined,
    event: TaxFilingActivityEvent
  ): TaxFilingActivityEvent[] {
    const current =
      meta && typeof meta === "object" && Array.isArray(meta.activity) ? meta.activity : [];
    const typed = current
      .map((item) => {
        if (!item || typeof item !== "object") {
          return null;
        }
        return item as TaxFilingActivityEvent;
      })
      .filter((item): item is TaxFilingActivityEvent => Boolean(item));
    return [...typed, event];
  }
}
