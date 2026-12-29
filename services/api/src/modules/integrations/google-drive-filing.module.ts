import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { ExpenseClaimsModule } from "../expenses/expense-claims.module";
import { ClaimDriveSource, ExpenseDriveSource } from "../expenses/public";
import { ExpenseReceiptEmailModule } from "../expenses/expense-receipt-email.module";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { VendorBillDriveSource } from "../purchasing/public";
import { VendorBillExportModule } from "../purchasing/vendor-bill-export.module";
import {
  GoogleDriveCallbackController,
  GoogleDriveFilingController,
} from "./adapters/http/google-drive-filing.controller";
import {
  DRIVE_FILING_SOURCES,
  GoogleDriveFilingService,
} from "./application/google-drive-filing.service";
import { DriveFilingStore } from "./infrastructure/prisma/drive-filing-store";
import { GoogleDriveClient } from "./infrastructure/providers/google-drive-client";
import { IntegrationsModule } from "./integrations.module";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IntegrationsModule,
    IdentityModule,
    PlatformModule,
    VendorBillExportModule,
    ExpenseClaimsModule,
    ExpenseReceiptEmailModule,
  ],
  controllers: [GoogleDriveCallbackController, GoogleDriveFilingController],
  providers: [
    DriveFilingStore,
    GoogleDriveClient,
    {
      provide: DRIVE_FILING_SOURCES,
      inject: [VendorBillDriveSource, ExpenseDriveSource, ClaimDriveSource],
      useFactory: (
        bills: VendorBillDriveSource,
        receipts: ExpenseDriveSource,
        claims: ClaimDriveSource
      ) => [bills, receipts, claims],
    },
    GoogleDriveFilingService,
  ],
  exports: [GoogleDriveFilingService],
})
export class GoogleDriveFilingModule {}
