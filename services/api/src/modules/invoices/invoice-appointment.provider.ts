import type { FactoryProvider } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { AUDIT_PORT, UNIT_OF_WORK, type AuditPort, type UnitOfWorkPort } from "@corely/kernel";
import { PromptRegistry } from "@corely/prompts";
import { AppointmentBillingSource } from "../booking/public";
import { TenantEntitlementService } from "../platform/public";
import { AI_TEXT_PORT, type AiTextPort } from "../../shared/ai/ai-text.port";
import { CreateInvoiceUseCase } from "./application/use-cases/create-invoice/create-invoice.usecase";
import { InvoiceAppointmentDraftUseCase } from "./application/use-cases/invoice-appointment-draft.usecase";
import { ExtInvoiceAppointmentRepository } from "./infrastructure/adapters/ext-invoice-appointment-repository.adapter";
import { PrismaInvoiceRepoAdapter } from "./infrastructure/adapters/prisma-invoice-repository.adapter";

export const invoiceAppointmentDraftProvider: FactoryProvider<InvoiceAppointmentDraftUseCase> = {
  provide: InvoiceAppointmentDraftUseCase,
  useFactory: (
    booking: AppointmentBillingSource,
    repository: ExtInvoiceAppointmentRepository,
    invoices: PrismaInvoiceRepoAdapter,
    createInvoice: CreateInvoiceUseCase,
    uow: UnitOfWorkPort,
    audit: AuditPort,
    aiText: AiTextPort,
    prompts: PromptRegistry,
    env: EnvService,
    entitlements: TenantEntitlementService
  ) =>
    new InvoiceAppointmentDraftUseCase({
      booking,
      repository,
      invoices,
      createInvoice,
      uow,
      audit,
      aiText,
      prompts,
      env,
      canUseAi: (tenantId) => entitlements.isAppEnabled(tenantId, "ai-copilot"),
      reserveSuggestion: (scope, userId) => repository.reserveSuggestion(scope, userId),
    }),
  inject: [
    AppointmentBillingSource,
    ExtInvoiceAppointmentRepository,
    PrismaInvoiceRepoAdapter,
    CreateInvoiceUseCase,
    UNIT_OF_WORK,
    AUDIT_PORT,
    AI_TEXT_PORT,
    PromptRegistry,
    EnvService,
    TenantEntitlementService,
  ],
};
