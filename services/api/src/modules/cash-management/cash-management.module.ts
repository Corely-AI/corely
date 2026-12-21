import { CopilotConversationStore, PrismaCopilotConversationStore } from "../ai-copilot/public";
import { CashMovementResolutionStore } from "./application/ports/cash-movement-resolution.store";
import { PrismaCashMovementResolutionStore } from "./infrastructure/adapters/prisma-cash-movement-resolution.store";
import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { IdentityModule } from "../identity";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { DocumentsModule } from "../documents/documents.module";
import { BillingModule } from "../billing";
import { AccountingModule } from "../accounting";
import { TaxModule } from "../tax/tax.module";
import { DocumentsApplication } from "../documents/application/documents.application";
import { CashManagementController } from "./http/cash-management.controller";
import {
  CASH_ATTACHMENT_REPO,
  CASH_DAY_CLOSE_REPO,
  CASH_DOCUMENTS_PORT,
  CASH_ENTRY_REPO,
  CASH_EXPORT_PORT,
  CASH_EXPORT_REPO,
  CASH_REGISTER_REPO,
  CASH_CONFIRMATION_REPO,
  CASH_WORKSPACE_REPO,
  CASH_ENTRY_CONFIRMATION_REPO,
  CASH_WORKSPACE_HANDOFF_REPO,
} from "./application/ports/cash-management.ports";
import { PrismaCashRepository } from "./infrastructure/adapters/prisma-cash-repository.adapter";
import { PrismaCashWorkspaceRepository } from "./infrastructure/adapters/prisma-cash-workspace.adapter";
import { CashDocumentsPortAdapter } from "./infrastructure/documents/documents-port.adapter";
import { CashExportAdapter } from "./infrastructure/exports/cash-export.adapter";
import { ListCashRegistersQueryUseCase } from "./application/use-cases/list-cash-registers.query";
import { GetCashRegisterQueryUseCase } from "./application/use-cases/get-cash-register.query";
import { CreateCashRegisterUseCase } from "./application/use-cases/create-cash-register.usecase";
import { UpdateCashRegisterUseCase } from "./application/use-cases/update-cash-register.usecase";
import { ListCashEntriesQueryUseCase } from "./application/use-cases/list-cash-entries.query";
import { GetCashEntryQueryUseCase } from "./application/use-cases/get-cash-entry.query";
import { CreateCashEntryUseCase } from "./application/use-cases/create-cash-entry.usecase";
import { CreateClosedDayCorrectionUseCase } from "./application/use-cases/create-closed-day-correction.usecase";
import { ReverseCashEntryUseCase } from "./application/use-cases/reverse-cash-entry.usecase";
import { GetCashDayCloseQueryUseCase } from "./application/use-cases/get-cash-day-close.query";
import { SaveCashDayCountUseCase } from "./application/use-cases/save-cash-day-count.usecase";
import { SubmitCashDayCloseUseCase } from "./application/use-cases/submit-cash-day-close.usecase";
import { ListCashDayClosesQueryUseCase } from "./application/use-cases/list-cash-day-closes.query";
import { AttachBelegToCashEntryUseCase } from "./application/use-cases/attach-beleg-to-cash-entry.usecase";
import { ListCashEntryAttachmentsQueryUseCase } from "./application/use-cases/list-cash-entry-attachments.query";
import { ExportCashBookUseCase } from "./application/use-cases/export-cash-book.usecase";
import { GetCashExportArtifactQueryUseCase } from "./application/use-cases/get-cash-export-artifact.query";
import { GetCashDashboardQueryUseCase } from "./application/use-cases/get-cash-dashboard.query";
import { GetCashReportPreviewQueryUseCase } from "./application/use-cases/get-cash-report-preview.query";
import { PrepareCashDayConfirmationUseCase } from "./application/use-cases/prepare-cash-day-confirmation.usecase";
import { ConfirmCashDayDraftUseCase } from "./application/use-cases/confirm-cash-day-draft.usecase";
import { PrepareCashEntryConfirmationUseCase } from "./application/use-cases/prepare-cash-entry-confirmation.usecase";
import { ConfirmCashEntryUseCase } from "./application/use-cases/confirm-cash-entry.usecase";
import { AddEntryUseCase } from "./application/use-cases/add-entry.usecase";
import { GetMonthlyCashReportQueryUseCase } from "./application/use-cases/get-monthly-cash-report.query";
import { GetCashReconciliationReportQueryUseCase } from "./application/use-cases/get-cash-reconciliation-report.query";
import { CashDescriptionTranslationService } from "./application/services/cash-description-translation.service";
import { ResolveCashWorkspaceUseCase } from "./application/use-cases/copilot/resolve-cash-workspace.usecase";
import { OpenCashDayWorkspaceUseCase } from "./application/use-cases/copilot/open-cash-day-workspace.usecase";
import { ResolveCashMovementNextActionUseCase } from "./application/use-cases/copilot/resolve-cash-movement-next-action.usecase";
import { AnswerCashMovementResolutionUseCase } from "./application/use-cases/copilot/answer-cash-movement-resolution.usecase";
import { CashAssistantWorkspaceController } from "./adapters/http/copilot/cash-assistant-workspace.controller";

import { ConfirmHandoffUseCase } from "./application/use-cases/confirm-handoff.usecase";
import { RequestCashEntry } from "./application/services/request-cash-entry";
import { PlatformModule } from "../platform/platform.module";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    DocumentsModule,
    BillingModule,
    AccountingModule,
    TaxModule,
    PlatformModule,
  ],
  controllers: [CashManagementController, CashAssistantWorkspaceController],
  providers: [
    RequestCashEntry,
    { provide: CashMovementResolutionStore, useClass: PrismaCashMovementResolutionStore },
    { provide: CopilotConversationStore, useClass: PrismaCopilotConversationStore },
    PrismaCashRepository,
    PrismaCashWorkspaceRepository,
    { provide: CASH_REGISTER_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_ENTRY_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_DAY_CLOSE_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_ATTACHMENT_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_EXPORT_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_CONFIRMATION_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_ENTRY_CONFIRMATION_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_WORKSPACE_HANDOFF_REPO, useExisting: PrismaCashRepository },
    { provide: CASH_WORKSPACE_REPO, useExisting: PrismaCashWorkspaceRepository },
    {
      provide: CASH_DOCUMENTS_PORT,
      useFactory: (documentsApp: DocumentsApplication) =>
        new CashDocumentsPortAdapter(documentsApp),
      inject: [DocumentsApplication],
    },
    {
      provide: CASH_EXPORT_PORT,
      useClass: CashExportAdapter,
    },
    ListCashRegistersQueryUseCase,
    GetCashRegisterQueryUseCase,
    CreateCashRegisterUseCase,
    UpdateCashRegisterUseCase,
    ListCashEntriesQueryUseCase,
    GetCashEntryQueryUseCase,
    CreateCashEntryUseCase,
    CreateClosedDayCorrectionUseCase,
    ReverseCashEntryUseCase,
    GetCashDayCloseQueryUseCase,
    SaveCashDayCountUseCase,
    SubmitCashDayCloseUseCase,
    ListCashDayClosesQueryUseCase,
    AttachBelegToCashEntryUseCase,
    ListCashEntryAttachmentsQueryUseCase,
    ExportCashBookUseCase,
    GetCashExportArtifactQueryUseCase,
    GetCashDashboardQueryUseCase,
    GetCashReportPreviewQueryUseCase,
    PrepareCashDayConfirmationUseCase,
    ConfirmCashDayDraftUseCase,
    PrepareCashEntryConfirmationUseCase,
    ConfirmCashEntryUseCase,
    ConfirmHandoffUseCase,
    AddEntryUseCase,
    GetMonthlyCashReportQueryUseCase,
    GetCashReconciliationReportQueryUseCase,
    CashDescriptionTranslationService,
    ResolveCashWorkspaceUseCase,
    OpenCashDayWorkspaceUseCase,
    ResolveCashMovementNextActionUseCase,
    AnswerCashMovementResolutionUseCase,
  ],
  exports: [
    RequestCashEntry,
    ListCashRegistersQueryUseCase,
    GetCashRegisterQueryUseCase,
    ListCashEntriesQueryUseCase,
    GetCashEntryQueryUseCase,
    GetCashDayCloseQueryUseCase,
    ListCashDayClosesQueryUseCase,
    ListCashEntryAttachmentsQueryUseCase,
    CreateCashEntryUseCase,
    CreateClosedDayCorrectionUseCase,
    ReverseCashEntryUseCase,
    SaveCashDayCountUseCase,
    SubmitCashDayCloseUseCase,
    AttachBelegToCashEntryUseCase,
    ExportCashBookUseCase,
    CreateCashRegisterUseCase,
    GetCashDashboardQueryUseCase,
    GetCashReportPreviewQueryUseCase,
    PrepareCashDayConfirmationUseCase,
    ConfirmCashDayDraftUseCase,
    GetMonthlyCashReportQueryUseCase,
    GetCashReconciliationReportQueryUseCase,
    CASH_WORKSPACE_REPO,
    PrepareCashEntryConfirmationUseCase,
    ConfirmCashEntryUseCase,
    OpenCashDayWorkspaceUseCase,
    ResolveCashMovementNextActionUseCase,
    AnswerCashMovementResolutionUseCase,
  ],
})
export class CashManagementModule {}
