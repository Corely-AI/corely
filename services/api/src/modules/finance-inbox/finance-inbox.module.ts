import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { TimeService, type ClockPort } from "@corely/kernel";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { PrismaTenantTimeZoneAdapter } from "../../shared/infrastructure/time/prisma-tenant-timezone.adapter";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { WorkspacesModule } from "../workspaces";
import { PurchasingModule } from "../purchasing";
import { ExpensesModule } from "../expenses";
import { ExpenseClaimsModule } from "../expenses/expense-claims.module";
import { ExpenseReceiptEmailModule } from "../expenses/expense-receipt-email.module";
import { ListFinanceInbox } from "./application/list-finance-inbox";
import { FinanceInboxController } from "./http/finance-inbox.controller";

import { DocumentsModule } from "../documents";
import { RouteFinanceDocument } from "./application/route-finance-document";
import {
  CliFinanceDocumentRoutingController,
  FinanceDocumentRoutingController,
} from "./http/finance-document-routing.controller";

@Module({
  imports: [
    DataModule,
    DocumentsModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    PurchasingModule,
    ExpensesModule,
    ExpenseClaimsModule,
    ExpenseReceiptEmailModule,
  ],
  controllers: [
    FinanceInboxController,
    FinanceDocumentRoutingController,
    CliFinanceDocumentRoutingController,
  ],
  providers: [
    ListFinanceInbox,
    RouteFinanceDocument,
    PrismaTenantTimeZoneAdapter,
    {
      provide: TimeService,
      useFactory: (clock: ClockPort, timeZones: PrismaTenantTimeZoneAdapter) =>
        new TimeService(clock, timeZones),
      inject: [CLOCK_PORT_TOKEN, PrismaTenantTimeZoneAdapter],
    },
  ],
})
export class FinanceInboxModule {}
