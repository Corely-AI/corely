import type { FactoryProvider } from "@nestjs/common";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { VietnameseEInvoiceRecordsPort } from "./application/ports/vietnamese-einvoice-records.port";
import { CancelInvoiceUseCase } from "./application/use-cases/cancel-invoice/cancel-invoice.usecase";
import { InvoiceAccountingAdapter } from "./infrastructure/adapters/invoice-accounting.adapter";
import { InvoiceSalesLedgerAdapter } from "./infrastructure/adapters/invoice-sales-ledger.adapter";
import { PrismaInvoiceRepoAdapter } from "./infrastructure/adapters/prisma-invoice-repository.adapter";

export const invoiceCancellationProvider: FactoryProvider<CancelInvoiceUseCase> = {
  provide: CancelInvoiceUseCase,
  useFactory: (
    invoiceRepo: PrismaInvoiceRepoAdapter,
    clock: ClockPort,
    unitOfWork: UnitOfWorkPort,
    audit: AuditPort,
    accounting: InvoiceAccountingAdapter,
    eInvoices: VietnameseEInvoiceRecordsPort,
    salesLedger: InvoiceSalesLedgerAdapter
  ) =>
    new CancelInvoiceUseCase({
      logger: new NestLoggerAdapter(),
      invoiceRepo,
      clock,
      unitOfWork,
      audit,
      accounting,
      eInvoices,
      salesLedger,
    }),
  inject: [
    PrismaInvoiceRepoAdapter,
    CLOCK_PORT_TOKEN,
    UNIT_OF_WORK,
    AUDIT_PORT,
    InvoiceAccountingAdapter,
    VietnameseEInvoiceRecordsPort,
    InvoiceSalesLedgerAdapter,
  ],
};
