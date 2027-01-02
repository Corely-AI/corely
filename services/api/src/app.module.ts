import { publicWorkspaceLookupProvider } from "@/modules/workspaces/public";
import { Module, NestModule, MiddlewareConsumer, RequestMethod } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { EnvModule } from "@corely/config";
import { DataModule } from "@corely/data";
import { AppController } from "./app.controller";
import { IdentityModule } from "./modules/identity";
import { ExpensesModule } from "./modules/expenses";
import { ExpenseReceiptEmailModule } from "./modules/expenses/expense-receipt-email.module";
import { ExpenseClaimsModule } from "./modules/expenses/expense-claims.module";
import { InvoicesModule } from "./modules/invoices";
import { VietnameseEInvoiceModule } from "./modules/invoices/vietnamese-einvoice.module";
import { WorkflowModule } from "./modules/workflow";
import { AutomationModule } from "./modules/automation";
import { ReportingModule } from "./modules/reporting";
import { TestHarnessModule } from "./modules/test-harness";
import { PartyModule } from "./modules/party";
import { CrmModule } from "./modules/crm";
import { FinanceDocumentsModule } from "./modules/documents/finance-documents.module";
import { DocumentsModule } from "./modules/documents";
import { VendorBillVatReviewModule } from "./modules/purchasing/vendor-bill-vat-review.module";
import { TaxModule } from "./modules/tax/tax.module";
import { WorkspacesModule } from "./modules/workspaces";
import { AccountingModule } from "./modules/accounting";
import { SalesModule } from "./modules/sales";
import { PaymentMethodsModule } from "./modules/payment-methods/payment-methods.module";
import {
  PurchasingModule,
  InvoiceEmailModule,
  SupplierInvoiceRequestModule,
} from "./modules/purchasing";
import { InventoryModule } from "./modules/inventory";
import { ImportModule } from "./modules/import";
import { CatalogModule } from "./modules/catalog";
import { ApprovalsModule } from "./modules/approvals";
import { EngagementModule } from "./modules/engagement/engagement.module";
import { PlatformModule } from "./modules/platform";
import { PlatformEntitlementsModule } from "./modules/platform-entitlements/platform-entitlements.module";
import { PlatformCustomAttributesModule } from "./modules/platform-custom-attributes";
import { AiCopilotModule } from "./modules/ai-copilot/ai-copilot.module";
import { CmsModule } from "./modules/cms";
import { FormsModule } from "./modules/forms";
import { RentalsModule } from "./modules/rentals";
import { PortfolioModule } from "./modules/portfolio";
import { IssuesModule, SupportEmailModule, WebsiteSupportChatModule } from "./modules/issues";
import { AiRichTextModule } from "./modules/ai-richtext";
import { WebsiteModule } from "./modules/website";
import { ClassesModule } from "./modules/classes";
import { BookingModule } from "./modules/booking";
import { OperationsTodayModule } from "./modules/operations-today/operations-today.module";
import { HiringModule } from "./modules/hiring/hiring.module";
import { TasksModule } from "./modules/tasks/tasks.module";
import { RemoteMcpModule } from "./modules/remote-mcp/remote-mcp.module";
import { KnowledgeModule } from "./modules/knowledge/knowledge.module";
import { PeopleModule } from "./modules/people/people.module";
import { OperationalRequestsModule } from "./modules/requests/requests.module";
import { ShiftsModule } from "./modules/shifts/shifts.module";
import { AssetsFollowUpModule } from "./modules/assets/assets-follow-up.module";
import { TeamMeetingsActionsModule } from "./modules/team-meetings/team-meetings-actions.module";
import { LearningAssignmentsModule } from "./modules/learning/learning-assignments.module";
import { InitiativesWorkModule } from "./modules/initiatives/initiatives-work.module";
import { BudgetsModule } from "./modules/budgets/budgets.module";
import { TimeModule } from "./modules/time/time.module";
import { PortalModule } from "./modules/portal/portal.module";
import { CashManagementModule } from "./modules/cash-management/cash-management.module";
import { BillingModule } from "./modules/billing/billing.module";
import { CustomizationModule } from "./modules/customization/customization.module";
import { DirectoryModule } from "./modules/directory";
import { PosModule } from "./modules/pos";
import { IntegrationsModule } from "./modules/integrations";
import { CrmMailModule } from "./modules/crm-mail";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { BackgroundModule } from "./modules/background/background.module";
import { OnboardingModule } from "./modules/onboarding";
import { CoachingEngagementsModule } from "./modules/coaching-engagements";
import { RestaurantModule } from "./modules/restaurant";
import { TraceIdService } from "./shared/trace/trace-id.service";
import { RequestContextInterceptor } from "./shared/request-context";
import { PublicWorkspacePathMiddleware, PublicWorkspaceResolver } from "./shared/public";
import { SurfaceGuard } from "./shared/surface";

import { SignModule } from "./modules/sign/sign.module";
import { PaymentBatchModule } from "./modules/payment-batches/public";
import { PaymentReconciliationModule } from "./modules/payment-batches/public/reconciliation";
import { FinanceInboxModule } from "./modules/finance-inbox/finance-inbox.module";
@Module({
  controllers: [AppController],
  providers: [
    TraceIdService,
    publicWorkspaceLookupProvider,
    PublicWorkspaceResolver,
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestContextInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: SurfaceGuard,
    },
  ],
  imports: [
    SignModule,
    // Config must be first to validate env before other modules use it
    EnvModule.forRoot(),
    // DataModule must be imported for global providers (OUTBOX_PORT, AUDIT_PORT, etc.)
    DataModule,
    IdentityModule,
    PlatformModule,
    PlatformCustomAttributesModule,
    PlatformEntitlementsModule,
    PartyModule,
    CrmModule,
    WorkspacesModule,
    ExpensesModule,
    ExpenseReceiptEmailModule,
    ExpenseClaimsModule,
    PaymentBatchModule,
    PaymentReconciliationModule,
    InvoicesModule,
    VietnameseEInvoiceModule,
    DocumentsModule,
    FinanceDocumentsModule,
    TaxModule,
    AccountingModule,
    SalesModule,
    PaymentMethodsModule,
    PurchasingModule,
    VendorBillVatReviewModule,
    InvoiceEmailModule,
    SupplierInvoiceRequestModule,
    CatalogModule,
    InventoryModule,
    ImportModule,
    ApprovalsModule,
    EngagementModule,
    CmsModule,
    WebsiteModule,
    FormsModule,
    RentalsModule,
    DirectoryModule,
    CashManagementModule,
    BillingModule,
    PosModule,
    IntegrationsModule,
    CrmMailModule,
    ClassesModule,
    BookingModule,
    PeopleModule,
    HiringModule,
    TasksModule,
    RemoteMcpModule,
    OperationsTodayModule,
    OperationalRequestsModule,
    ShiftsModule,
    TimeModule,
    AssetsFollowUpModule,
    TeamMeetingsActionsModule,
    LearningAssignmentsModule,
    InitiativesWorkModule,
    BudgetsModule,
    KnowledgeModule,
    CoachingEngagementsModule,
    RestaurantModule,
    PortalModule,
    PortfolioModule,
    IssuesModule,
    SupportEmailModule,
    WebsiteSupportChatModule,
    WorkflowModule,
    AutomationModule,
    ReportingModule,
    CustomizationModule,
    AiCopilotModule,
    AiRichTextModule,
    NotificationsModule,
    BackgroundModule,
    OnboardingModule,
    FinanceInboxModule,
    // Conditional imports based on env
    ...(function () {
      // We need to access EnvService here, but it's not available yet
      // Fall back to process.env for now (this is the only allowed usage)
      const isNonProd = process.env.NODE_ENV !== "production";
      return isNonProd ? [TestHarnessModule] : [];
    })(),
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(PublicWorkspacePathMiddleware)
      .forRoutes({ path: "*", method: RequestMethod.ALL }); // <- important
  }
}
