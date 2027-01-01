import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { EnvService } from "@corely/config";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { DocumentsModule } from "../documents";
import { VENDOR_BILL_DOCUMENTS, type VendorBillDocumentsPort } from "../documents/public";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { WorkspacesModule } from "../workspaces";
import { TenantEntitlementService } from "../platform/public";
import { PromptModule } from "../../shared/prompts/prompt.module";
import { WORKSPACE_REPOSITORY_PORT, type WorkspaceRepositoryPort } from "../workspaces/public";
import { CliBillUploadController } from "./adapters/http/cli-bill-upload.controller";
import { InvoiceEmailController } from "./adapters/http/invoice-email.controller";
import { InvoiceEmailWebhookController } from "./adapters/http/invoice-email-webhook.controller";
import { InvoiceEmailIntake } from "./application/invoice-email-intake";
import { VendorBillSuggestionsService } from "./application/vendor-bill-suggestions";
import { InvoiceEmailSettingsAdapter } from "./infrastructure/adapters/invoice-email-settings.adapter";
import { PrismaVendorBillRepository } from "./infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PrismaPurchaseOrderRepository } from "./infrastructure/adapters/prisma-purchase-order-repository.adapter";
import { VendorBillAiReader } from "./infrastructure/adapters/vendor-bill-ai-reader";
import { ResendAttachmentAdapter } from "../../shared/inbound-email/resend-attachment.adapter";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    DocumentsModule,
    WorkspacesModule,
    PromptModule,
  ],
  controllers: [InvoiceEmailController, InvoiceEmailWebhookController, CliBillUploadController],
  providers: [
    PrismaVendorBillRepository,
    PrismaPurchaseOrderRepository,
    VendorBillAiReader,
    InvoiceEmailSettingsAdapter,
    ResendAttachmentAdapter,
    {
      provide: VendorBillSuggestionsService,
      useFactory: (
        bills: PrismaVendorBillRepository,
        orders: PrismaPurchaseOrderRepository,
        documents: VendorBillDocumentsPort,
        reader: VendorBillAiReader,
        entitlements: TenantEntitlementService,
        audit: AuditPort
      ) =>
        new VendorBillSuggestionsService({
          bills,
          orders,
          documents,
          reader,
          audit,
          assistantEnabled: async (id) =>
            (await entitlements.getTenantEntitlement(id)).isAppEnabled("ai-copilot"),
        }),
      inject: [
        PrismaVendorBillRepository,
        PrismaPurchaseOrderRepository,
        VENDOR_BILL_DOCUMENTS,
        VendorBillAiReader,
        TenantEntitlementService,
        AUDIT_PORT,
      ],
    },
    {
      provide: InvoiceEmailIntake,
      useFactory: (
        bills: PrismaVendorBillRepository,
        documents: VendorBillDocumentsPort,
        settings: InvoiceEmailSettingsAdapter,
        workspaces: Pick<WorkspaceRepositoryPort, "findActiveTenantForWorkspace">,
        provider: ResendAttachmentAdapter,
        unitOfWork: UnitOfWorkPort,
        audit: AuditPort,
        clock: ClockPort,
        env: EnvService
      ) =>
        new InvoiceEmailIntake({
          bills,
          documents,
          settings,
          findActiveTenant: (id) => workspaces.findActiveTenantForWorkspace(id),
          download: (emailId, attachmentId) => provider.download(emailId, attachmentId),
          unitOfWork,
          audit,
          clock,
          logger: new NestLoggerAdapter(),
          domain:
            env.INVOICE_EMAIL_RESEND_WEBHOOK_SECRET && env.RESEND_API_KEY
              ? env.INVOICE_EMAIL_DOMAIN
              : undefined,
        }),
      inject: [
        PrismaVendorBillRepository,
        VENDOR_BILL_DOCUMENTS,
        InvoiceEmailSettingsAdapter,
        WORKSPACE_REPOSITORY_PORT,
        ResendAttachmentAdapter,
        UNIT_OF_WORK,
        AUDIT_PORT,
        CLOCK_PORT_TOKEN,
        EnvService,
      ],
    },
  ],
})
export class InvoiceEmailModule {}
