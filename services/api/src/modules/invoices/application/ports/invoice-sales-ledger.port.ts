import type { InvoiceAccountingTrace, RecordPaymentInput } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { InvoiceAggregate } from "../../domain/invoice.aggregate";
import type { InvoicePayment } from "../../domain/invoice.types";

export interface InvoiceSalesLedgerPort {
  postSettlement(
    invoice: InvoiceAggregate,
    payment: InvoicePayment,
    creditReference: RecordPaymentInput["creditReference"],
    recordedAt: Date,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void>;
  reverseSale(
    invoice: InvoiceAggregate,
    correction: { date?: string; reason: string | null; recordedAt: Date },
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void>;
  getTrace(
    invoice: InvoiceAggregate,
    ctx: UseCaseContext
  ): Promise<InvoiceAccountingTrace | undefined>;
}
