import type { Provider } from "@nestjs/common";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  ID_GENERATOR_TOKEN,
  OUTBOX_PORT,
  type OutboxPort,
  UNIT_OF_WORK,
  type UnitOfWorkPort,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
} from "@corely/kernel";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { PartyApplication } from "../party/application/party.application";
import {
  CUSTOMER_QUERY_PORT,
  type CustomerQueryPort,
} from "../party/application/ports/customer-query.port";
import { InvoicesApplication } from "../invoices/application/invoices.application";
import { CoachingBookingCheckoutStore } from "./infrastructure/persist/coaching-booking-checkout.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "./infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { CoachingPaymentProviderRegistryService } from "./infrastructure/payments/coaching-payment-provider-registry.service";
import { BookCoachingEngagementUseCase } from "./application/use-cases/book-coaching-engagement.usecase";
import { CreateCoachingCheckoutSessionUseCase } from "./application/use-cases/create-coaching-checkout-session.usecase";
import { ProcessCoachingPaymentWebhookUseCase } from "./application/use-cases/process-coaching-payment-webhook.usecase";
import { StartCoachingPublicBookingUseCase } from "./application/use-cases/start-coaching-public-booking.usecase";
import { RefundCoachingPaymentUseCase } from "./application/use-cases/refund-coaching-payment.usecase";
import { ResendCoachingInvoiceUseCase } from "./application/use-cases/resend-coaching-invoice.usecase";

export const paymentProviders: Provider[] = [
  {
    provide: CreateCoachingCheckoutSessionUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      checkouts: CoachingBookingCheckoutStore,
      paymentProviders: CoachingPaymentProviderRegistryService,
      customerQuery: CustomerQueryPort,
      idGenerator: IdGeneratorPort,
      clock: ClockPort,
      audit: AuditPort,
      logger: NestLoggerAdapter
    ) =>
      new CreateCoachingCheckoutSessionUseCase({
        logger,
        repo,
        checkouts,
        paymentProviders,
        customerQuery,
        idGenerator,
        clock,
        audit,
      }),
    inject: [
      PrismaCoachingEngagementRepositoryAdapter,
      CoachingBookingCheckoutStore,
      CoachingPaymentProviderRegistryService,
      CUSTOMER_QUERY_PORT,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      NestLoggerAdapter,
    ],
  },
  {
    provide: StartCoachingPublicBookingUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      party: PartyApplication,
      bookEngagement: BookCoachingEngagementUseCase,
      paymentProviders: CoachingPaymentProviderRegistryService,
      idGenerator: IdGeneratorPort,
      clock: ClockPort,
      audit: AuditPort,
      logger: NestLoggerAdapter
    ) =>
      new StartCoachingPublicBookingUseCase({
        logger,
        repo,
        party,
        bookEngagement,
        paymentProviders,
        idGenerator,
        clock,
        audit,
      }),
    inject: [
      PrismaCoachingEngagementRepositoryAdapter,
      PartyApplication,
      BookCoachingEngagementUseCase,
      CoachingPaymentProviderRegistryService,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      NestLoggerAdapter,
    ],
  },
  ProcessCoachingPaymentWebhookUseCase,
  {
    provide: RefundCoachingPaymentUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      paymentProviders: CoachingPaymentProviderRegistryService,
      idGenerator: IdGeneratorPort,
      clock: ClockPort,
      audit: AuditPort,
      logger: NestLoggerAdapter,
      checkouts: CoachingBookingCheckoutStore,
      uow: UnitOfWorkPort,
      outbox: OutboxPort
    ) =>
      new RefundCoachingPaymentUseCase({
        logger,
        repo,
        paymentProviders,
        idGenerator,
        clock,
        audit,
        checkouts,
        uow,
        outbox,
      }),
    inject: [
      PrismaCoachingEngagementRepositoryAdapter,
      CoachingPaymentProviderRegistryService,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      NestLoggerAdapter,
      CoachingBookingCheckoutStore,
      UNIT_OF_WORK,
      OUTBOX_PORT,
    ],
  },
  {
    provide: ResendCoachingInvoiceUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      invoices: InvoicesApplication,
      clock: ClockPort,
      audit: AuditPort,
      logger: NestLoggerAdapter
    ) =>
      new ResendCoachingInvoiceUseCase({
        logger,
        repo,
        invoices,
        clock,
        audit,
      }),
    inject: [
      PrismaCoachingEngagementRepositoryAdapter,
      InvoicesApplication,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      NestLoggerAdapter,
    ],
  },
];
