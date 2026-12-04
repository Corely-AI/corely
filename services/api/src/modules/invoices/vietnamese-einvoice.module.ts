import { Module } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { DocumentsModule } from "../documents/documents.module";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform/platform.module";
import { TaxModule } from "../tax/tax.module";
import { WorkspacesModule } from "../workspaces/workspaces.module";
import {
  MisaVietnameseEInvoiceCallbackController,
  VietnameseEInvoiceController,
} from "./adapters/http/vietnamese-einvoice.controller";
import { VietnameseEInvoiceJobHandler } from "./adapters/vietnamese-einvoice-job.handler";
import { VietnameseEInvoiceProviderPort } from "./application/ports/vietnamese-einvoice-provider.port";
import { VietnameseEInvoiceRecordsPort } from "./application/ports/vietnamese-einvoice-records.port";
import { VietnameseEInvoiceSettingsService } from "./application/services/vietnamese-einvoice-settings.service";
import { VietnameseEInvoiceWorkerService } from "./application/services/vietnamese-einvoice-worker.service";
import { VietnameseEInvoiceWorkflowService } from "./application/services/vietnamese-einvoice-workflow.service";
import { MisaVietnameseEInvoiceProviderAdapter } from "./infrastructure/adapters/misa-vietnamese-einvoice-provider.adapter";
import { PrismaVietnameseEInvoiceRecordsAdapter } from "./infrastructure/adapters/prisma-vietnamese-einvoice-records.adapter";
import { InvoicesModule } from "./invoices.module";

@Module({
  imports: [
    DataModule,
    KernelModule,
    InvoicesModule,
    DocumentsModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    TaxModule,
  ],
  controllers: [VietnameseEInvoiceController, MisaVietnameseEInvoiceCallbackController],
  providers: [
    VietnameseEInvoiceSettingsService,
    VietnameseEInvoiceWorkflowService,
    VietnameseEInvoiceWorkerService,
    VietnameseEInvoiceJobHandler,
    { provide: VietnameseEInvoiceRecordsPort, useClass: PrismaVietnameseEInvoiceRecordsAdapter },
    {
      provide: VietnameseEInvoiceProviderPort,
      useFactory: (env: EnvService) =>
        new MisaVietnameseEInvoiceProviderAdapter(env.getValue("MISA_EINVOICE_SANDBOX_TOKEN")),
      inject: [EnvService],
    },
  ],
  exports: [VietnameseEInvoiceJobHandler],
})
export class VietnameseEInvoiceModule {}
