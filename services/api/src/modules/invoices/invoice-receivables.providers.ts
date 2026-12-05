import { PrismaInvoiceEmailDeliveryAdapter } from "@corely/data";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import type { Provider } from "@nestjs/common";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import type { PrismaTenantTimeZoneAdapter } from "../../shared/infrastructure/time/prisma-tenant-timezone.adapter";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";
import { TENANT_TIMEZONE_PORT } from "../../shared/time/tenant-timezone.token";
import { GetInvoiceByIdUseCase } from "./application/use-cases/get-invoice-by-id/get-invoice-by-id.usecase";
import { RecordPaymentUseCase } from "./application/use-cases/record-payment/record-payment.usecase";
import { RecordInvoiceDeliveryCallbackUseCase } from "./application/use-cases/record-invoice-delivery-callback.usecase";
import { PrismaInvoiceRepoAdapter } from "./infrastructure/adapters/prisma-invoice-repository.adapter";
import { InvoiceSalesLedgerAdapter } from "./infrastructure/adapters/invoice-sales-ledger.adapter";
import { InvoiceAccountingAdapter } from "./infrastructure/adapters/invoice-accounting.adapter";
import { CancelInvoiceUseCase } from "./application/use-cases/cancel-invoice/cancel-invoice.usecase";

export const invoiceReceivablesProviders: Provider[] = [
  InvoiceSalesLedgerAdapter,
  {
    provide: RecordInvoiceDeliveryCallbackUseCase,
    useFactory: (deliveries: PrismaInvoiceEmailDeliveryAdapter) =>
      new RecordInvoiceDeliveryCallbackUseCase(deliveries),
    inject: [PrismaInvoiceEmailDeliveryAdapter],
  },
  {
    provide: RecordPaymentUseCase,
    useFactory: (
      repo: PrismaInvoiceRepoAdapter,
      idGen: IdGeneratorPort,
      clock: ClockPort,
      audit: AuditPort,
      unitOfWork: UnitOfWorkPort,
      salesLedger: InvoiceSalesLedgerAdapter
    ) =>
      new RecordPaymentUseCase({
        logger: new NestLoggerAdapter(),
        invoiceRepo: repo,
        idGenerator: idGen,
        clock,
        audit,
        unitOfWork,
        salesLedger,
      }),
    inject: [
      PrismaInvoiceRepoAdapter,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      UNIT_OF_WORK,
      InvoiceSalesLedgerAdapter,
    ],
  },
  {
    provide: GetInvoiceByIdUseCase,
    useFactory: (
      repo: PrismaInvoiceRepoAdapter,
      clock: ClockPort,
      tenantTimeZone: PrismaTenantTimeZoneAdapter,
      deliveries: PrismaInvoiceEmailDeliveryAdapter,
      salesLedger: InvoiceSalesLedgerAdapter
    ) =>
      new GetInvoiceByIdUseCase({
        logger: new NestLoggerAdapter(),
        invoiceRepo: repo,
        clock,
        tenantTimeZone,
        deliveries,
        salesLedger,
      }),
    inject: [
      PrismaInvoiceRepoAdapter,
      CLOCK_PORT_TOKEN,
      TENANT_TIMEZONE_PORT,
      PrismaInvoiceEmailDeliveryAdapter,
      InvoiceSalesLedgerAdapter,
    ],
  },
  {
    provide: CancelInvoiceUseCase,
    useFactory: (
      repo: PrismaInvoiceRepoAdapter,
      clock: ClockPort,
      unitOfWork: UnitOfWorkPort,
      audit: AuditPort,
      accounting: InvoiceAccountingAdapter,
      salesLedger: InvoiceSalesLedgerAdapter
    ) =>
      new CancelInvoiceUseCase({
        logger: new NestLoggerAdapter(),
        invoiceRepo: repo,
        clock,
        unitOfWork,
        audit,
        accounting,
        salesLedger,
      }),
    inject: [
      PrismaInvoiceRepoAdapter,
      CLOCK_PORT_TOKEN,
      UNIT_OF_WORK,
      AUDIT_PORT,
      InvoiceAccountingAdapter,
      InvoiceSalesLedgerAdapter,
    ],
  },
];
