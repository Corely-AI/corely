import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { ExpenseClaimsModule } from "../expenses/expense-claims.module";
import { ExpensesModule } from "../expenses/expenses.module";
import { ClaimRegisterSource, ExpenseRegisterSource } from "../expenses/public";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { VendorBillRegisterSource } from "../purchasing/public";
import { VendorBillExportModule } from "../purchasing/vendor-bill-export.module";
import {
  GoogleSheetsCallbackController,
  GoogleSheetsRegisterController,
} from "./adapters/http/google-sheets-register.controller";
import {
  GoogleSheetsRegisterService,
  SHEET_SOURCES,
} from "./application/google-sheets-register.service";
import { SheetRegisterStore } from "./infrastructure/prisma/sheet-register-store";
import { GoogleSheetsClient } from "./infrastructure/providers/google-sheets-client";
import { IntegrationsModule } from "./integrations.module";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IntegrationsModule,
    IdentityModule,
    PlatformModule,
    ExpensesModule,
    ExpenseClaimsModule,
    VendorBillExportModule,
  ],
  controllers: [GoogleSheetsRegisterController, GoogleSheetsCallbackController],
  providers: [
    SheetRegisterStore,
    GoogleSheetsClient,
    GoogleSheetsRegisterService,
    {
      provide: SHEET_SOURCES,
      inject: [VendorBillRegisterSource, ExpenseRegisterSource, ClaimRegisterSource],
      useFactory: (
        bills: VendorBillRegisterSource,
        expenses: ExpenseRegisterSource,
        claims: ClaimRegisterSource
      ) => [bills, expenses, claims],
    },
  ],
  exports: [GoogleSheetsRegisterService],
})
export class GoogleSheetsRegisterModule {}
