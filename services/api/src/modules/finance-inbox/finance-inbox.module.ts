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
import { FinanceWorkspaceRuleStore } from "./application/finance-workspace-rule-store";
import { ManageFinanceWorkspaceRules } from "./application/manage-finance-workspace-rules";
import { ExtFinanceWorkspaceRuleStore } from "./infrastructure/ext-finance-workspace-rule-store";
import { FinanceWorkspaceRulesController } from "./http/finance-workspace-rules.controller";
import { ExecuteFinanceWorkspaceRule } from "./application/execute-finance-workspace-rule";
import { PaymentBatchModule } from "../payment-batches/public";
import { ClaimPaymentSourceModule } from "../expenses/claim-payment-source.public";
import { VendorBillPaymentSourceModule } from "../purchasing/vendor-bill-payment-source.public";
import { FinanceFollowUpsController } from "./http/finance-follow-ups.controller";
import { FinanceFollowUps } from "./application/finance-follow-ups";
import { FinanceFollowUpFacts } from "./application/finance-follow-up-facts";
import { FinanceFollowUpStore } from "./application/finance-follow-up-store";
import { ExtFinanceFollowUpStore } from "./infrastructure/ext-finance-follow-up.store";
import { PaymentReconciliationModule } from "../payment-batches/public/reconciliation";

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
    PaymentBatchModule,
    ClaimPaymentSourceModule,
    VendorBillPaymentSourceModule,
    PaymentReconciliationModule,
  ],
  controllers: [
    FinanceInboxController,
    FinanceWorkspaceRulesController,
    FinanceDocumentRoutingController,
    CliFinanceDocumentRoutingController,
    FinanceFollowUpsController,
  ],
  providers: [
    ListFinanceInbox,
    FinanceFollowUps,
    FinanceFollowUpFacts,
    { provide: FinanceFollowUpStore, useClass: ExtFinanceFollowUpStore },
    RouteFinanceDocument,
    ManageFinanceWorkspaceRules,
    ExecuteFinanceWorkspaceRule,
    { provide: FinanceWorkspaceRuleStore, useClass: ExtFinanceWorkspaceRuleStore },
    PrismaTenantTimeZoneAdapter,
    {
      provide: TimeService,
      useFactory: (clock: ClockPort, timeZones: PrismaTenantTimeZoneAdapter) =>
        new TimeService(clock, timeZones),
      inject: [CLOCK_PORT_TOKEN, PrismaTenantTimeZoneAdapter],
    },
  ],
  exports: [ExecuteFinanceWorkspaceRule, FinanceFollowUps],
})
export class FinanceInboxModule {}
