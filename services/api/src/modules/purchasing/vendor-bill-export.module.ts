import { VendorBillRegisterSource } from "./application/vendor-bill-register-source";
import { DataModule } from "@corely/data";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { Module } from "@nestjs/common";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../shared/ports/idempotency-storage.port";
import { DocumentsModule } from "../documents";
import { VENDOR_BILL_DOCUMENTS, type VendorBillDocumentsPort } from "../documents/public";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { WorkspacesModule } from "../workspaces";
import { VendorBillExportController } from "./adapters/http/vendor-bill-export.controller";
import { VendorBillExportService } from "./application/vendor-bill-export";
import { PrismaVendorBillRepository } from "./infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { VendorBillExportStoreAdapter } from "./infrastructure/adapters/vendor-bill-export-store.adapter";

@Module({
  imports: [
    DataModule,
    KernelModule,
    DocumentsModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
  ],
  exports: [VendorBillRegisterSource],
  controllers: [VendorBillExportController],
  providers: [
    PrismaVendorBillRepository,
    VendorBillRegisterSource,
    VendorBillExportStoreAdapter,
    {
      provide: VendorBillExportService,
      useFactory: (
        bills: PrismaVendorBillRepository,
        documents: VendorBillDocumentsPort,
        store: VendorBillExportStoreAdapter,
        idempotency: IdempotencyStoragePort,
        unitOfWork: UnitOfWorkPort,
        audit: AuditPort,
        outbox: OutboxPort,
        clock: ClockPort
      ) =>
        new VendorBillExportService({
          bills,
          documents,
          store,
          idempotency,
          unitOfWork,
          audit,
          outbox,
          clock,
        }),
      inject: [
        PrismaVendorBillRepository,
        VENDOR_BILL_DOCUMENTS,
        VendorBillExportStoreAdapter,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        UNIT_OF_WORK,
        AUDIT_PORT,
        OUTBOX_PORT,
        CLOCK_PORT_TOKEN,
      ],
    },
  ],
})
export class VendorBillExportModule {}
