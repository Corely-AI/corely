import { FilingExpenseQuery } from "../expenses/public";
import { FilingInvoiceQuery } from "../invoices/public";
import { SourceTaxSnapshotWriter } from "./application/ports/source-tax-snapshot-writer.port";
import { PrismaSourceTaxSnapshotWriter } from "./infrastructure/prisma/prisma-source-tax-snapshot-writer.adapter";
import { Inject, Module, forwardRef } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { IdentityModule } from "../identity";
import { WorkspacesModule } from "../workspaces/workspaces.module";
import { AccountingModule } from "../accounting";
import { PlatformModule } from "../platform/platform.module";
import { TaxController } from "./tax.controller";
import { VietnameseVatController } from "./vietnamese-vat.controller";
import {
  VIETNAMESE_VAT_PROFILE_READ_PORT,
  VietnameseVatProfilePort,
} from "./application/ports/vietnamese-vat-profile.port";
import { VietnameseVatProfilesService } from "./application/services/vietnamese-vat-profiles.service";
import { VietnameseVatPilotPack } from "./application/services/jurisdictions/vietnamese-vat-pilot.pack";
import { PrismaVietnameseVatProfileAdapter } from "./infrastructure/prisma/prisma-vietnamese-vat-profile.adapter";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { TaxFilingsController } from "./tax-filings.controller";
import { TaxFilingReportsController } from "./tax-filing-reports.controller";

// Use cases
import { GetTaxProfileUseCase } from "./application/use-cases/get-tax-profile.use-case";
import { UpsertTaxProfileUseCase } from "./application/use-cases/upsert-tax-profile.use-case";
import { ListTaxCodesUseCase } from "./application/use-cases/list-tax-codes.use-case";
import { CreateTaxCodeUseCase } from "./application/use-cases/create-tax-code.use-case";
import { CreateTaxRateUseCase } from "./application/use-cases/create-tax-rate.use-case";
import { CalculateTaxUseCase } from "./application/use-cases/calculate-tax.use-case";
import { LockTaxSnapshotUseCase } from "./application/use-cases/lock-tax-snapshot.use-case";
import { GetTaxSummaryUseCase } from "./application/use-cases/get-tax-summary.use-case";
import { ListTaxReportsUseCase } from "./application/use-cases/list-tax-reports.use-case";
import { GetTaxReportUseCase } from "./application/use-cases/get-tax-report.use-case";
import { MarkTaxReportSubmittedUseCase } from "./application/use-cases/mark-tax-report-submitted.use-case";
import { GetTaxConsultantUseCase } from "./application/use-cases/get-tax-consultant.use-case";
import { UpsertTaxConsultantUseCase } from "./application/use-cases/upsert-tax-consultant.use-case";
import { ListVatPeriodsUseCase } from "./application/use-cases/list-vat-periods.use-case";
import { ListTaxRatesUseCase } from "./application/use-cases/list-tax-rates.use-case";
import { GetVatPeriodSummaryUseCase } from "./application/use-cases/get-vat-period-summary.use-case";
import { GetVatPeriodDetailsUseCase } from "./application/use-cases/get-vat-period-details.use-case";
import { MarkVatPeriodSubmittedUseCase } from "./application/use-cases/mark-vat-period-submitted.use-case";
import { MarkVatPeriodNilUseCase } from "./application/use-cases/mark-vat-period-nil.use-case";
import { ArchiveVatPeriodUseCase } from "./application/use-cases/archive-vat-period.use-case";
import { RequestTaxReportPdfUseCase } from "./application/use-cases/request-tax-report-pdf.use-case";
import { GenerateTaxReportsUseCase } from "./application/services/generate-tax-reports.use-case";
import { GetTaxCenterUseCase } from "./application/use-cases/get-tax-center.use-case";
import { GetTaxCapabilitiesUseCase } from "./application/use-cases/get-tax-capabilities.use-case";
import { ListTaxFilingsUseCase } from "./application/use-cases/list-tax-filings.use-case";
import { ListTaxPaymentsUseCase } from "./application/use-cases/list-tax-payments.use-case";
import { ExportTaxPaymentsUseCase } from "./application/use-cases/export-tax-payments.use-case";
import { GetVatFilingPeriodsUseCase } from "./application/use-cases/get-vat-filing-periods.use-case";
import { CreateTaxFilingUseCase } from "./application/use-cases/create-tax-filing.use-case";
import { GetTaxFilingDetailUseCase } from "./application/use-cases/get-tax-filing-detail.use-case";
import { ListTaxFilingItemsUseCase } from "./application/use-cases/list-tax-filing-items.use-case";
import { ListTaxFilingAttachmentsUseCase } from "./application/use-cases/list-tax-filing-attachments.use-case";
import { AttachTaxFilingDocumentUseCase } from "./application/use-cases/attach-tax-filing-document.use-case";
import { AttachTaxFilingPaymentProofUseCase } from "./application/use-cases/attach-tax-filing-payment-proof.use-case";
import { RemoveTaxFilingAttachmentUseCase } from "./application/use-cases/remove-tax-filing-attachment.use-case";
import { ListTaxFilingActivityUseCase } from "./application/use-cases/list-tax-filing-activity.use-case";
import { RecalculateTaxFilingUseCase } from "./application/use-cases/recalculate-tax-filing.use-case";
import { SubmitTaxFilingUseCase } from "./application/use-cases/submit-tax-filing.use-case";
import { MarkTaxFilingPaidUseCase } from "./application/use-cases/mark-tax-filing-paid.use-case";
import { DeleteTaxFilingUseCase } from "./application/use-cases/delete-tax-filing.use-case";
import { ExportTaxFilingElsterXmlUseCase } from "./application/use-cases/export-tax-filing-elster-xml.use-case";
import { ExportTaxFilingKennzifferCsvUseCase } from "./application/use-cases/export-tax-filing-kennziffer-csv.use-case";
import { GenerateExciseReportUseCase } from "./application/use-cases/generate-excise-report.usecase";
import { GetEurStatementUseCase } from "./application/use-cases/get-eur-statement.use-case";
import { CreateIncomeTaxDraftUseCase } from "./application/use-cases/create-income-tax-draft.use-case";
import { GetIncomeTaxDraftUseCase } from "./application/use-cases/get-income-tax-draft.use-case";
import { GenerateIncomeTaxDraftEurUseCase } from "./application/use-cases/generate-income-tax-draft-eur.use-case";
import { RecomputeIncomeTaxDraftUseCase } from "./application/use-cases/recompute-income-tax-draft.use-case";
import { GetIncomeTaxDraftChecklistUseCase } from "./application/use-cases/get-income-tax-draft-checklist.use-case";
import { AnswerIncomeTaxDraftInterviewUseCase } from "./application/use-cases/answer-income-tax-draft-interview.use-case";
import { StartIncomeTaxDraftPdfExportUseCase } from "./application/use-cases/start-income-tax-draft-pdf-export.use-case";
import { PollIncomeTaxDraftPdfExportUseCase } from "./application/use-cases/poll-income-tax-draft-pdf-export.use-case";
import { ConfirmIncomeTaxDraftSubmissionUseCase } from "./application/use-cases/confirm-income-tax-draft-submission.use-case";
import { GetAnnualIncomeReportSectionUseCase } from "./application/use-cases/get-annual-income-report-section.use-case";
import { UpsertAnnualIncomeReportSectionUseCase } from "./application/use-cases/upsert-annual-income-report-section.use-case";
import { ListTaxReportSectionsUseCase } from "./application/use-cases/list-tax-report-sections.use-case";
import { GetTaxReportSectionUseCase } from "./application/use-cases/get-tax-report-section.use-case";
import { UpsertTaxReportSectionUseCase } from "./application/use-cases/upsert-tax-report-section.use-case";
import { RequestTaxEricJobUseCase } from "./application/use-cases/request-tax-eric-job.use-case";
import { GetTaxEricJobUseCase } from "./application/use-cases/get-tax-eric-job.use-case";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";

// Services
import { TaxEngineService } from "./application/services/tax-engine.service";
import { TaxStrategyResolverService } from "./application/services/tax-strategy-resolver.service";
import { PersonalTaxStrategy } from "./application/services/personal-tax-strategy";
import { CompanyTaxStrategy } from "./application/services/company-tax-strategy";
import { TaxCapabilitiesService } from "./application/services/tax-capabilities.service";
import { IncomeTaxDraftSupportService } from "./application/services/income-tax-draft-support.service";
import { VatPeriodResolver } from "./domain/services/vat-period.resolver";

// Jurisdiction Pack Registry + DE Pack Adapter (NEW)
import {
  JurisdictionPackRegistryPort,
  InMemoryJurisdictionPackRegistry,
} from "./domain/ports/jurisdiction-pack-registry.port";
import { DEPackV1Adapter } from "./infrastructure/packs/de/v1/de-pack-v1.adapter";

// Payment provider
import { NoopPaymentProviderAdapter } from "./infrastructure/payments/noop-payment-provider.adapter";
import { PaymentProviderPort, PAYMENT_PROVIDER_PORT } from "./domain/ports/payment-provider.port";

// Reporting
import { ReportRegistry } from "./domain/reporting/report-registry";
import { VatAdvanceDeStrategy } from "./domain/reporting/strategies/de/vat-advance-de.strategy";
import { VatAnnualDeStrategy } from "./domain/reporting/strategies/de/vat-annual-de.strategy";
import { EuSalesListDeStrategy } from "./domain/reporting/strategies/de/eu-sales-list-de.strategy";
import { IncomeTaxDeStrategy } from "./domain/reporting/strategies/de/income-tax-de.strategy";

// Repository ports
import {
  TaxProfileRepoPort,
  TaxCodeRepoPort,
  TaxRateRepoPort,
  TaxSnapshotRepoPort,
  VatReportRepoPort,
  TaxConsultantRepoPort,
  TaxReportRepoPort,
  TaxReportSectionRepoPort,
  TaxEricJobRepoPort,
  TaxSummaryQueryPort,
  VatPeriodQueryPort,
} from "./domain/ports";

// Repository adapters
import { PrismaTaxProfileRepoAdapter } from "./infrastructure/prisma/prisma-tax-profile-repo.adapter";
import { PrismaTaxCodeRepoAdapter } from "./infrastructure/prisma/prisma-tax-code-repo.adapter";
import { PrismaTaxRateRepoAdapter } from "./infrastructure/prisma/prisma-tax-rate-repo.adapter";
import { PrismaTaxSnapshotRepoAdapter } from "./infrastructure/prisma/prisma-tax-snapshot-repo.adapter";
import { PrismaVatReportRepoAdapter } from "./infrastructure/prisma/prisma-vat-report-repo.adapter";
import { PrismaTaxConsultantRepoAdapter } from "./infrastructure/prisma/prisma-tax-consultant-repo.adapter";
import { PrismaTaxReportRepoAdapter } from "./infrastructure/prisma/prisma-tax-report-repo.adapter";
import { PrismaTaxReportSectionRepoAdapter } from "./infrastructure/prisma/prisma-tax-report-section-repo.adapter";
import { PrismaTaxEricJobRepoAdapter } from "./infrastructure/prisma/prisma-tax-eric-job-repo.adapter";
import { PrismaTaxSummaryQueryAdapter } from "./infrastructure/prisma/prisma-tax-summary-query.adapter";
import { PrismaVatPeriodQueryAdapter } from "./infrastructure/prisma/prisma-vat-period-query.adapter";
import { WORKSPACE_TAX_SETTINGS_PORT } from "./application/ports/workspace-tax-settings.port";
import { PrismaWorkspaceTaxSettingsAdapter } from "./infrastructure/prisma/prisma-workspace-tax-settings.adapter";
import { DocumentsModule } from "../documents/documents.module";
import { DeUstvaTaxFilingExportBuilder } from "./infrastructure/exports/de/ustva/de-ustva-tax-filing-export.builder";
import { TAX_FILING_EXPORT_BUILDER_PORT } from "./application/ports/tax-filing-export-builder.port";
import { TAX_EUR_SOURCE_PORT } from "./application/ports/tax-eur-source.port";
import { TaxSnapshotEurSourceAdapter } from "./infrastructure/reports/tax-snapshot-eur-source.adapter";
import {
  TAX_ELSTER_GATEWAY_PORT,
  type TaxElsterGatewayPort,
} from "./application/ports/tax-elster-gateway.port";
import {
  TAX_ELSTER_SUBMISSION_BUILDER_PORT,
  type TaxElsterSubmissionBuilderPort,
} from "./application/ports/tax-elster-submission-builder.port";
import { DeUstvaElsterSubmissionBuilder } from "./infrastructure/eric/de-ustva-elster-submission-builder";
import { HttpTaxElsterGatewayAdapter } from "./infrastructure/eric/http-tax-elster-gateway.adapter";

@Module({
  imports: [
    forwardRef(() => IdentityModule),
    WorkspacesModule,
    AccountingModule,
    PlatformModule,
    KernelModule,
    DataModule,
    forwardRef(() => DocumentsModule),
  ],
  controllers: [
    TaxController,
    VietnameseVatController,
    TaxFilingsController,
    TaxFilingReportsController,
  ],
  providers: [
    NestLoggerAdapter,

    // --------------------------------------------------------------------------
    // Use cases
    // --------------------------------------------------------------------------
    GetTaxProfileUseCase,
    UpsertTaxProfileUseCase,
    ListTaxCodesUseCase,
    CreateTaxCodeUseCase,
    ListTaxRatesUseCase,
    CreateTaxRateUseCase,
    CalculateTaxUseCase,
    LockTaxSnapshotUseCase,
    GetTaxSummaryUseCase,
    ListTaxReportsUseCase,
    GetTaxReportUseCase,
    MarkTaxReportSubmittedUseCase,
    GetTaxConsultantUseCase,
    UpsertTaxConsultantUseCase,
    ListVatPeriodsUseCase,
    GetVatPeriodSummaryUseCase,
    GetVatPeriodDetailsUseCase,
    MarkVatPeriodSubmittedUseCase,
    MarkVatPeriodNilUseCase,
    ArchiveVatPeriodUseCase,
    RequestTaxReportPdfUseCase,
    GenerateTaxReportsUseCase,
    GetTaxCenterUseCase,
    GetTaxCapabilitiesUseCase,
    ListTaxFilingsUseCase,
    ListTaxPaymentsUseCase,
    ExportTaxPaymentsUseCase,
    GetVatFilingPeriodsUseCase,
    CreateTaxFilingUseCase,
    GetTaxFilingDetailUseCase,
    ListTaxFilingItemsUseCase,
    ListTaxFilingAttachmentsUseCase,
    AttachTaxFilingDocumentUseCase,
    AttachTaxFilingPaymentProofUseCase,
    RemoveTaxFilingAttachmentUseCase,
    ListTaxFilingActivityUseCase,
    FilingExpenseQuery,
    FilingInvoiceQuery,
    { provide: SourceTaxSnapshotWriter, useClass: PrismaSourceTaxSnapshotWriter },
    RecalculateTaxFilingUseCase,
    SubmitTaxFilingUseCase,
    MarkTaxFilingPaidUseCase,
    DeleteTaxFilingUseCase,
    ExportTaxFilingElsterXmlUseCase,
    ExportTaxFilingKennzifferCsvUseCase,
    GetEurStatementUseCase,
    CreateIncomeTaxDraftUseCase,
    GetIncomeTaxDraftUseCase,
    GenerateIncomeTaxDraftEurUseCase,
    RecomputeIncomeTaxDraftUseCase,
    GetIncomeTaxDraftChecklistUseCase,
    AnswerIncomeTaxDraftInterviewUseCase,
    StartIncomeTaxDraftPdfExportUseCase,
    PollIncomeTaxDraftPdfExportUseCase,
    ConfirmIncomeTaxDraftSubmissionUseCase,
    GetAnnualIncomeReportSectionUseCase,
    UpsertAnnualIncomeReportSectionUseCase,
    ListTaxReportSectionsUseCase,
    GetTaxReportSectionUseCase,
    UpsertTaxReportSectionUseCase,
    RequestTaxEricJobUseCase,
    GetTaxEricJobUseCase,
    {
      provide: GenerateExciseReportUseCase,
      useFactory: (logger, snapshotRepo, reportRepo) =>
        new GenerateExciseReportUseCase({ logger, snapshotRepo, reportRepo }),
      inject: [NestLoggerAdapter, TaxSnapshotRepoPort, TaxReportRepoPort],
    },

    // --------------------------------------------------------------------------
    // Application services
    // --------------------------------------------------------------------------
    TaxStrategyResolverService,
    PersonalTaxStrategy,
    CompanyTaxStrategy,
    TaxCapabilitiesService,
    IncomeTaxDraftSupportService,
    VatPeriodResolver,

    // --------------------------------------------------------------------------
    // Jurisdiction Pack Registry
    // Registers DE v1 at startup. Add new packs here as they are implemented.
    // --------------------------------------------------------------------------
    DEPackV1Adapter,
    {
      provide: JurisdictionPackRegistryPort,
      useFactory: (dePack: DEPackV1Adapter) => {
        const registry = new InMemoryJurisdictionPackRegistry();
        registry.register(dePack);
        registry.register(new VietnameseVatPilotPack());
        return registry;
      },
      inject: [DEPackV1Adapter],
    },

    // --------------------------------------------------------------------------
    // Tax Engine (uses registry, no longer references DEPackV1 directly)
    // --------------------------------------------------------------------------
    TaxEngineService,
    VietnameseVatProfilesService,
    { provide: VIETNAMESE_VAT_PROFILE_READ_PORT, useExisting: VietnameseVatProfilesService },
    { provide: VietnameseVatProfilePort, useClass: PrismaVietnameseVatProfileAdapter },

    // --------------------------------------------------------------------------
    // Payment Provider (noop — manual proof upload)
    // --------------------------------------------------------------------------
    NoopPaymentProviderAdapter,
    {
      provide: PAYMENT_PROVIDER_PORT,
      useClass: NoopPaymentProviderAdapter,
    },

    // --------------------------------------------------------------------------
    // Reporting Registry
    // --------------------------------------------------------------------------
    ReportRegistry,
    VatAdvanceDeStrategy,
    VatAnnualDeStrategy,
    EuSalesListDeStrategy,
    IncomeTaxDeStrategy,

    // --------------------------------------------------------------------------
    // Repository adapters bound to ports
    // --------------------------------------------------------------------------
    { provide: TaxProfileRepoPort, useClass: PrismaTaxProfileRepoAdapter },
    { provide: TaxCodeRepoPort, useClass: PrismaTaxCodeRepoAdapter },
    { provide: TaxRateRepoPort, useClass: PrismaTaxRateRepoAdapter },
    { provide: TaxSnapshotRepoPort, useClass: PrismaTaxSnapshotRepoAdapter },
    { provide: VatReportRepoPort, useClass: PrismaVatReportRepoAdapter },
    { provide: TaxConsultantRepoPort, useClass: PrismaTaxConsultantRepoAdapter },
    { provide: TaxReportRepoPort, useClass: PrismaTaxReportRepoAdapter },
    { provide: TaxReportSectionRepoPort, useClass: PrismaTaxReportSectionRepoAdapter },
    { provide: TaxEricJobRepoPort, useClass: PrismaTaxEricJobRepoAdapter },
    { provide: TaxSummaryQueryPort, useClass: PrismaTaxSummaryQueryAdapter },
    { provide: VatPeriodQueryPort, useClass: PrismaVatPeriodQueryAdapter },
    { provide: WORKSPACE_TAX_SETTINGS_PORT, useClass: PrismaWorkspaceTaxSettingsAdapter },
    { provide: TAX_FILING_EXPORT_BUILDER_PORT, useClass: DeUstvaTaxFilingExportBuilder },
    { provide: TAX_EUR_SOURCE_PORT, useClass: TaxSnapshotEurSourceAdapter },
    DeUstvaElsterSubmissionBuilder,
    HttpTaxElsterGatewayAdapter,
    {
      provide: TAX_ELSTER_SUBMISSION_BUILDER_PORT,
      useFactory: (builder: DeUstvaElsterSubmissionBuilder): TaxElsterSubmissionBuilderPort =>
        builder,
      inject: [DeUstvaElsterSubmissionBuilder],
    },
    {
      provide: TAX_ELSTER_GATEWAY_PORT,
      useFactory: (gateway: HttpTaxElsterGatewayAdapter): TaxElsterGatewayPort => gateway,
      inject: [HttpTaxElsterGatewayAdapter],
    },
  ],
  exports: [
    VIETNAMESE_VAT_PROFILE_READ_PORT,
    CalculateTaxUseCase,
    LockTaxSnapshotUseCase,
    TaxEngineService,
    TaxProfileRepoPort,
    TaxCodeRepoPort,
    TaxRateRepoPort,
    GenerateTaxReportsUseCase,
    CreateIncomeTaxDraftUseCase,
    GetIncomeTaxDraftUseCase,
    GenerateIncomeTaxDraftEurUseCase,
    RecomputeIncomeTaxDraftUseCase,
    GetIncomeTaxDraftChecklistUseCase,
    AnswerIncomeTaxDraftInterviewUseCase,
    StartIncomeTaxDraftPdfExportUseCase,
    PollIncomeTaxDraftPdfExportUseCase,
    ConfirmIncomeTaxDraftSubmissionUseCase,
  ],
})
export class TaxModule {
  constructor(
    @Inject(ReportRegistry) private readonly registry: ReportRegistry,
    @Inject(VatAdvanceDeStrategy) private readonly vatAdvanceDe: VatAdvanceDeStrategy,
    @Inject(VatAnnualDeStrategy) private readonly vatAnnualDe: VatAnnualDeStrategy,
    @Inject(EuSalesListDeStrategy) private readonly euSalesDe: EuSalesListDeStrategy,
    @Inject(IncomeTaxDeStrategy) private readonly incomeTaxDe: IncomeTaxDeStrategy
  ) {
    this.registry.register(vatAdvanceDe);
    this.registry.register(vatAnnualDe);
    this.registry.register(euSalesDe);
    this.registry.register(incomeTaxDe);
  }
}
