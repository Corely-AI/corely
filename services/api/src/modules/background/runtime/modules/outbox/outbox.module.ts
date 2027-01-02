import {
  CUSTOMER_SUPPORT_REVIEW_CHANGED,
  CustomerSupportReviewChangedSchema,
} from "@corely/contracts";
import { CrmFollowUpTriggerService } from "../../../../crm";
import { createCrmOperationalHandlers } from "../crm/crm-operational.handlers";
import { CrmMeetingChangedHandler } from "../crm/crm-meeting.handlers";
import { CrmMailDeliveryRecordedHandler } from "../crm/crm-mail-delivery.handlers";
import { CrmMailboxPolicyRecordedHandler } from "../crm/crm-mailbox-policy.handlers";
import { CrmFieldsChangedRecordedHandler } from "../crm/crm-fields.handlers";
import { createCrmFavoriteRecordedHandlers } from "../crm/crm-favorite.handlers";
import {
  CrmExportRequestedHandler,
  CrmExportExpirationHandler,
  CrmExportCleanupHandler,
  createCrmExportRecordedHandlers,
} from "../crm/crm-export.handlers";
import { CrmModule } from "../../../../crm/crm.module";
import { CrmNoReplyReminderHandler } from "./crm-no-reply-reminder.handler";
import { CrmNoReplyReminderService } from "../../../../crm";
import { PublishNotificationUseCase } from "../../../../notifications/public";
import { CrmMailModule, MailBatchService, SyncCrmMailboxUseCase } from "../../../../crm-mail";
import {
  CrmMailBatchDispatchHandler,
  createCrmAudienceRecordedHandlers,
} from "../crm/crm-mail-batch.handlers";
import { CrmImportBatchHandler, CrmImportExpirationHandler } from "../crm/crm-import.handlers";
import { createCrmImportRecordedHandlers } from "../crm/crm-import-recorded.handlers";
import { PaymentBatchModule } from "../../../../payment-batches/public";
import { PaymentBatchHandoffHandler } from "./payment-batch-handoff.handler";
import { RecurringPurchaseOrderHandler } from "./recurring-purchase-order.handler";
import {
  RecurringPurchaseOrdersModule,
  SupplierInvoiceRequestModule,
} from "../../../../purchasing";
import { SupplierInvoiceRequestedHandler } from "./supplier-invoice-requested.handler";
import { IssuesModule, SupportEmailModule } from "../../../../issues";
import { IssueClientUpdateHandler } from "../issues/issue-client-update.handler";
import { IdentityModule } from "../../../../identity";
import {
  SsoEmailCodeRequestedHandler,
  createSsoRecordedEventHandlers,
} from "../identity/sso-email-code-requested.handler";
import { createStaffLifecycleEventHandlers } from "../tasks/staff-lifecycle-recorded.handler";
import { hiringRecordedHandlers } from "./hiring-recorded.handlers";
import { createChecklistEventHandlers } from "../tasks/recurring-checklist-recorded.handler";
import { createIdentityMergeHandlers } from "../crm/identity-merged.handler";
import { createExpenseClaimEventHandlers } from "../expenses/expense-claim-recorded.handler";
import { createEmployeeTaskEventHandlers } from "../tasks/employee-task-recorded.handler";
import { createTimeEventHandlers } from "../time/time-recorded.handler";
import { createProcedurePublicationHandlers } from "../knowledge/procedure-publication.handler";
import { SignModule } from "../../../../sign/public";
import {
  SignVerifiedHandler,
  SignCollectedHandler,
  SignInvitationHandler,
} from "../sign/sign-invitation.handler";
import { signRecordedHandlers } from "../sign/sign-recorded.handler";
import { Module } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  OutboxRepository,
  PrismaDocumentRepoAdapter,
  PrismaFileRepoAdapter,
  PrismaInvoiceEmailDeliveryAdapter,
} from "@corely/data";
import { EnvService } from "@corely/config";
import {
  InvoicePdfStorage,
  InvoicePdfStorageModule,
} from "@/shared/infrastructure/invoice-pdf-storage.module";
import { KernelModule } from "../../../../../shared/kernel/kernel.module";
import { InvoiceEmailRequestedHandler } from "../invoices/invoice-email-requested.handler";
import { InvoicePdfRenderRequestedHandler } from "../invoices/handlers/invoice-pdf-render-requested.handler";
import { PrismaInvoiceEmailRepository } from "../invoices/infrastructure/prisma-invoice-email-repository.adapter";
import {
  EMAIL_SENDER_PORT,
  ID_GENERATOR_TOKEN,
  type EmailSenderPort,
  type IdGeneratorPort,
} from "@corely/kernel";
import { NotificationsModule } from "../notifications/notifications.module";
import { NotificationsModule as NotificationApplicationModule } from "../../../../notifications/public/appointment-delivery";
import { AppointmentDeliveryHandler } from "../booking/appointment-delivery.handler";
import {
  CoachingMeetingReadyHandler,
  createBookingMeetingScheduleHandlers,
} from "../booking/booking-meeting.handler";
import { BookingMeetings } from "../../../../booking/public";
import { OpenBukBookingCreatedHandler } from "../booking/openbuk-booking-created.handler";
import { OperationalRequestsModule } from "../../../../requests/requests.module";
import { OperationalRequestReminderHandler } from "./operational-request-reminder.handler";
import { FinanceFollowUpHandler } from "./finance-follow-up.handler";
import { AssetsFollowUpModule } from "../../../../assets/assets-follow-up.module";
import { EquipmentReminderHandler } from "./equipment-reminder.handler";
import { LearningAssignmentsModule } from "../../../../learning/learning-assignments.module";
import { TrainingAssignmentDueHandler } from "./training-assignment-due.handler";
import { CustomerSupportResponseDueHandler } from "../issues/customer-support-response-due.handler";
import {
  CustomerSupportEmailReceivedHandler,
  SupportEmailIntakeHandler,
  SupportEmailReplyHandler,
} from "../issues/support-email-intake.handler";
import { SupportResponseDueHandler } from "../issues/support-response-due.handler";
import { SupportAttachmentCleanupHandler } from "../issues/support-attachment-cleanup.handler";
import { OutboxPollerService } from "./outbox-poller.service";
import { ShiftsModule } from "../../../../shifts/shifts.module";
import { ShiftsRosterPublishedHandler } from "../shifts/shifts-roster-published.handler";

import { CashEntryCreatedHandler } from "../accounting/handlers/cash-entry-created.handler";
import { AccountingWorkerModule } from "../accounting/accounting-worker.module";
import { IssuesWorkerModule } from "../issues/issues-worker.module";
import { IssueTranscriptionRequestedHandler } from "../issues/issue-transcription-requested.handler";
import { InvoicesWorkerModule } from "../invoices/invoices-worker.module";
import { TaxWorkerModule } from "../tax/tax-worker.module";
import { TaxReportPdfRequestedHandler } from "../tax/handlers/tax-report-pdf-requested.handler";
import { TaxReportEricJobRequestedHandler } from "../tax/handlers/tax-report-eric-job-requested.handler";
import { FormsEventHandler } from "../forms/forms-event.handler";
import { FormsWorkerModule } from "../forms/forms-worker.module";
import { ClassesInvoiceReadyToSendHandler } from "../classes/handlers/classes-invoice-ready-to-send.handler";
import { ClassesWorkerModule } from "../classes/classes-worker.module";
import { PlatformEntityDeletedHandler } from "../platform-custom-attributes/adapters/platform-entity-deleted.handler";
import { DirectoryWorkerModule } from "../directory/directory-worker.module";
import { DirectoryLeadCreatedHandler } from "../directory/handlers/directory-lead-created.handler";
import { NotificationIntentHandler } from "../notifications/handlers/notification-intent.handler";
import { CoachingEngagementsModule } from "../../../../coaching-engagements";
import { CoachingBookingCheckoutStore } from "../../../../coaching-engagements/public";
import { BookingModule } from "../../../../booking";
import { PartyModule } from "../../../../party";
import { DocumentsModule } from "../../../../documents";
import { InvoicesModule } from "../../../../invoices/invoices.module";
import { VietnameseEInvoiceModule } from "../../../../invoices/vietnamese-einvoice.module";
import { VietnameseEInvoiceJobHandler } from "../../../../invoices/adapters/vietnamese-einvoice-job.handler";
import { CoachingBookingRequestedHandler } from "../coaching/handlers/coaching-booking-requested.handler";
import {
  PaidCoachingConfirmedHandler,
  PaidCoachingExpiryRunner,
  PaidCoachingDeadlineHandler,
  PaidCoachingReleasedHandler,
} from "../coaching/handlers/paid-coaching-booking.handler";
import { HiringModule } from "../../../../hiring/hiring.module";
import { HiringRetention } from "../../../../hiring/public";
import { HiringRetentionHandler } from "./hiring-retention.handler";
import { CoachingProgrammeScheduleHandler } from "../coaching/handlers/coaching-programme.handler";
import { CoachingPaymentCapturedHandler } from "../coaching/handlers/coaching-payment-captured.handler";
import { CoachingContractSignedHandler } from "../coaching/handlers/coaching-contract-signed.handler";
import {
  CoachingPrepFormRequestedHandler,
  PaidCoachingPreparationConfirmedHandler,
  PaidCoachingPreparationRescheduledHandler,
} from "../coaching/handlers/coaching-prep-form-requested.handler";
import { CoachingPrepFormSubmittedHandler } from "../coaching/handlers/coaching-prep-form-submitted.handler";
import { CoachingSessionCompletedHandler } from "../coaching/handlers/coaching-session-completed.handler";
import { CoachingDebriefRequestedHandler } from "../coaching/handlers/coaching-debrief-requested.handler";
import { CoachingExportBundleRequestedHandler } from "../coaching/handlers/coaching-export-bundle-requested.handler";
import { CoachingWorkerModule } from "../coaching/coaching-worker.module";
import { WorkspacesModule } from "../../../../workspaces/workspaces.module";
import {
  PaymentBatchHandoffDeliveredHandler,
  PaymentReconciliationStore,
} from "../../../../payment-batches/public/handoff-delivered";
import { FinanceInboxModule } from "../../../../finance-inbox/public";
import {
  FinanceWorkspaceRuleHandler,
  acknowledgeFinanceDraftCreation,
} from "./finance-workspace-rule.handler";

// ... imports

@Module({
  imports: [
    HiringModule,
    CrmModule,
    CrmMailModule,
    IdentityModule,
    KernelModule,
    AccountingWorkerModule,
    IssuesWorkerModule,
    IssuesModule,
    SupportEmailModule,
    InvoicesWorkerModule,
    InvoicePdfStorageModule,
    TaxWorkerModule,
    FormsWorkerModule,
    ClassesWorkerModule,
    DirectoryWorkerModule,
    NotificationsModule,
    NotificationApplicationModule,
    OperationalRequestsModule,
    FinanceInboxModule,
    CoachingEngagementsModule,
    BookingModule,
    PartyModule,
    DocumentsModule,
    InvoicesModule,
    VietnameseEInvoiceModule,
    CoachingWorkerModule,
    WorkspacesModule,
    SignModule,
    SupplierInvoiceRequestModule,
    PaymentBatchModule,
    RecurringPurchaseOrdersModule,
    ShiftsModule,
    AssetsFollowUpModule,
    LearningAssignmentsModule,
  ],
  providers: [
    PaymentReconciliationStore,
    PaymentBatchHandoffDeliveredHandler,
    FinanceWorkspaceRuleHandler,
    CrmImportBatchHandler,
    CrmImportExpirationHandler,
    CrmExportRequestedHandler,
    CrmExportExpirationHandler,
    CrmExportCleanupHandler,
    OperationalRequestReminderHandler,
    FinanceFollowUpHandler,
    EquipmentReminderHandler,
    TrainingAssignmentDueHandler,
    IssueClientUpdateHandler,
    AppointmentDeliveryHandler,
    CoachingMeetingReadyHandler,
    CoachingProgrammeScheduleHandler,
    OpenBukBookingCreatedHandler,
    SsoEmailCodeRequestedHandler,
    SignVerifiedHandler,
    SignCollectedHandler,
    SignInvitationHandler,
    SupplierInvoiceRequestedHandler,
    PaymentBatchHandoffHandler,
    RecurringPurchaseOrderHandler,
    ShiftsRosterPublishedHandler,
    SupportResponseDueHandler,
    CustomerSupportResponseDueHandler,
    SupportEmailIntakeHandler,
    SupportEmailReplyHandler,
    CustomerSupportEmailReceivedHandler,
    SupportAttachmentCleanupHandler,
    {
      provide: ID_GENERATOR_TOKEN,
      useFactory: (): IdGeneratorPort => ({
        newId: () => randomUUID(),
      }),
    },
    ClassesInvoiceReadyToSendHandler,
    PlatformEntityDeletedHandler,
    CoachingBookingRequestedHandler,
    CoachingPaymentCapturedHandler,
    PaidCoachingExpiryRunner,
    PaidCoachingDeadlineHandler,
    PaidCoachingConfirmedHandler,
    PaidCoachingReleasedHandler,
    CoachingContractSignedHandler,
    CoachingPrepFormRequestedHandler,
    PaidCoachingPreparationConfirmedHandler,
    PaidCoachingPreparationRescheduledHandler,
    CoachingPrepFormSubmittedHandler,
    CoachingSessionCompletedHandler,
    CoachingDebriefRequestedHandler,
    CoachingExportBundleRequestedHandler,
    {
      provide: InvoiceEmailRequestedHandler,
      useFactory: (
        sender: EmailSenderPort,
        repo: PrismaInvoiceEmailRepository,
        deliveryRepo: PrismaInvoiceEmailDeliveryAdapter,
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        pdfStorage: InvoicePdfStorage,
        checkouts: CoachingBookingCheckoutStore,
        env: EnvService
      ) =>
        new InvoiceEmailRequestedHandler(
          sender,
          repo,
          deliveryRepo,
          documentRepo,
          fileRepo,
          pdfStorage,
          checkouts,
          env
        ),
      inject: [
        EMAIL_SENDER_PORT,
        PrismaInvoiceEmailRepository,
        PrismaInvoiceEmailDeliveryAdapter,
        PrismaDocumentRepoAdapter,
        PrismaFileRepoAdapter,
        InvoicePdfStorage,
        CoachingBookingCheckoutStore,
        EnvService,
      ],
    },
    PrismaInvoiceEmailRepository,
    {
      provide: OutboxPollerService,
      useFactory: (
        repo: OutboxRepository,
        env: EnvService,
        invoiceHandler: InvoiceEmailRequestedHandler,
        invoicePdfHandler: InvoicePdfRenderRequestedHandler,
        vietnameseEInvoiceHandler: VietnameseEInvoiceJobHandler,
        cashEntryHandler: CashEntryCreatedHandler,
        issueTranscriptionHandler: IssueTranscriptionRequestedHandler,
        taxReportPdfHandler: TaxReportPdfRequestedHandler,
        taxReportEricHandler: TaxReportEricJobRequestedHandler,
        formsHandler: FormsEventHandler,
        classesHandler: ClassesInvoiceReadyToSendHandler,
        platformEntityDeletedHandler: PlatformEntityDeletedHandler,
        directoryLeadCreatedHandler: DirectoryLeadCreatedHandler,
        notificationIntentHandler: NotificationIntentHandler,
        requestReminderHandler: OperationalRequestReminderHandler,
        financeFollowUpHandler: FinanceFollowUpHandler,
        equipmentReminderHandler: EquipmentReminderHandler,
        trainingAssignmentDueHandler: TrainingAssignmentDueHandler,
        coachingBookingRequestedHandler: CoachingBookingRequestedHandler,
        coachingPaymentCapturedHandler: CoachingPaymentCapturedHandler,
        paidCoachingConfirmedHandler: PaidCoachingConfirmedHandler,
        paidCoachingReleasedHandler: PaidCoachingReleasedHandler,
        paidCoachingDeadlineHandler: PaidCoachingDeadlineHandler,
        coachingContractSignedHandler: CoachingContractSignedHandler,
        coachingPrepFormRequestedHandler: CoachingPrepFormRequestedHandler,
        paidCoachingPreparationConfirmedHandler: PaidCoachingPreparationConfirmedHandler,
        paidCoachingPreparationRescheduledHandler: PaidCoachingPreparationRescheduledHandler,
        coachingPrepFormSubmittedHandler: CoachingPrepFormSubmittedHandler,
        coachingSessionCompletedHandler: CoachingSessionCompletedHandler,
        coachingDebriefRequestedHandler: CoachingDebriefRequestedHandler,
        verified: SignVerifiedHandler,
        collected: SignCollectedHandler,
        invite: SignInvitationHandler,
        coachingExportBundleRequestedHandler: CoachingExportBundleRequestedHandler,
        clientUpdateHandler: IssueClientUpdateHandler,
        ssoEmailHandler: SsoEmailCodeRequestedHandler,
        appointmentDeliveryHandler: AppointmentDeliveryHandler,
        openBukBookingCreatedHandler: OpenBukBookingCreatedHandler,
        supplierInvoiceRequestedHandler: SupplierInvoiceRequestedHandler,
        paymentBatchHandoffHandler: PaymentBatchHandoffHandler,
        recurringPurchaseOrderHandler: RecurringPurchaseOrderHandler,
        crmImportBatch: CrmImportBatchHandler,
        crmImportExpiration: CrmImportExpirationHandler,
        crmExportRequested: CrmExportRequestedHandler,
        crmExportExpiration: CrmExportExpirationHandler,
        crmExportCleanup: CrmExportCleanupHandler,
        crmFollowUps: CrmFollowUpTriggerService,
        shiftsRosterPublished: ShiftsRosterPublishedHandler,
        supportResponseDue: SupportResponseDueHandler,
        customerSupportResponseDue: CustomerSupportResponseDueHandler,
        supportEmailIntake: SupportEmailIntakeHandler,
        supportEmailReply: SupportEmailReplyHandler,
        customerSupportEmailReceived: CustomerSupportEmailReceivedHandler,
        supportAttachmentCleanup: SupportAttachmentCleanupHandler,
        crmMailBatches: MailBatchService,
        crmNoReplyReminders: CrmNoReplyReminderService,
        publishNotification: PublishNotificationUseCase,
        crmMailboxSync: SyncCrmMailboxUseCase,
        bookingMeetings: BookingMeetings,
        coachingMeetingReady: CoachingMeetingReadyHandler,
        paymentHandoffDelivered: PaymentBatchHandoffDeliveredHandler,
        financeWorkspaceRule: FinanceWorkspaceRuleHandler,
        retention: HiringRetention,
        coachingProgrammeSchedule: CoachingProgrammeScheduleHandler
      ) => {
        return new OutboxPollerService(repo, env, [
          ssoEmailHandler,
          clientUpdateHandler,
          appointmentDeliveryHandler,
          openBukBookingCreatedHandler,
          supplierInvoiceRequestedHandler,
          paymentBatchHandoffHandler,
          recurringPurchaseOrderHandler,
          recurringPurchaseOrderHandler.reminderHandler(),
          recurringPurchaseOrderHandler.invitationHandler(),
          supplierInvoiceRequestedHandler.composedHandler(),
          supplierInvoiceRequestedHandler.uploadCleanupHandler(),
          supplierInvoiceRequestedHandler.receiptHandler(),
          ...createSsoRecordedEventHandlers(),
          {
            eventType: CUSTOMER_SUPPORT_REVIEW_CHANGED,
            handle: async (event) => {
              CustomerSupportReviewChangedSchema.parse(event.payload);
            },
          },
          ...createEmployeeTaskEventHandlers(),
          ...createExpenseClaimEventHandlers(),
          ...createIdentityMergeHandlers(),
          ...createCrmImportRecordedHandlers(),
          crmImportBatch,
          crmImportExpiration,
          crmExportRequested,
          crmExportExpiration,
          crmExportCleanup,
          ...createCrmExportRecordedHandlers(),
          ...createCrmOperationalHandlers(crmFollowUps),
          ...createCrmFavoriteRecordedHandlers(),
          new CrmFieldsChangedRecordedHandler(),
          new CrmMailboxPolicyRecordedHandler(),
          new CrmMailDeliveryRecordedHandler(),
          new CrmMeetingChangedHandler(),
          ...createTimeEventHandlers(),
          ...createProcedurePublicationHandlers(),
          ...hiringRecordedHandlers,
          ...createChecklistEventHandlers(),
          ...createStaffLifecycleEventHandlers(),
          verified,
          collected,
          invite,
          ...signRecordedHandlers,
          invoiceHandler,
          invoicePdfHandler,
          vietnameseEInvoiceHandler,
          cashEntryHandler,
          issueTranscriptionHandler,
          taxReportPdfHandler,
          taxReportEricHandler,
          formsHandler,
          classesHandler,
          platformEntityDeletedHandler,
          directoryLeadCreatedHandler,
          notificationIntentHandler,
          requestReminderHandler,
          financeFollowUpHandler,
          equipmentReminderHandler,
          trainingAssignmentDueHandler,
          coachingBookingRequestedHandler,
          coachingPaymentCapturedHandler,
          paidCoachingConfirmedHandler,
          paidCoachingReleasedHandler,
          paidCoachingDeadlineHandler,
          coachingContractSignedHandler,
          coachingPrepFormRequestedHandler,
          paidCoachingPreparationConfirmedHandler,
          paidCoachingPreparationRescheduledHandler,
          coachingPrepFormSubmittedHandler,
          coachingMeetingReady,
          new HiringRetentionHandler(retention),
          coachingProgrammeSchedule,
          paymentHandoffDelivered,
          financeWorkspaceRule,
          acknowledgeFinanceDraftCreation,
          ...createBookingMeetingScheduleHandlers(bookingMeetings),
          coachingSessionCompletedHandler,
          coachingDebriefRequestedHandler,
          coachingExportBundleRequestedHandler,
          shiftsRosterPublished,
          supportResponseDue,
          customerSupportResponseDue,
          ...customerSupportResponseDue.related(),
          supportEmailIntake,
          supportEmailReply,
          customerSupportEmailReceived,
          supportAttachmentCleanup,
          new CrmMailBatchDispatchHandler(crmMailBatches),
          new CrmNoReplyReminderHandler(crmNoReplyReminders, publishNotification, crmMailboxSync),
          ...createCrmAudienceRecordedHandlers(),
        ]);
      },
      inject: [
        OutboxRepository,
        EnvService,
        InvoiceEmailRequestedHandler,
        InvoicePdfRenderRequestedHandler,
        VietnameseEInvoiceJobHandler,
        CashEntryCreatedHandler,
        IssueTranscriptionRequestedHandler,
        TaxReportPdfRequestedHandler,
        TaxReportEricJobRequestedHandler,
        FormsEventHandler,
        ClassesInvoiceReadyToSendHandler,
        PlatformEntityDeletedHandler,
        DirectoryLeadCreatedHandler,
        NotificationIntentHandler,
        OperationalRequestReminderHandler,
        FinanceFollowUpHandler,
        EquipmentReminderHandler,
        TrainingAssignmentDueHandler,
        CoachingBookingRequestedHandler,
        CoachingPaymentCapturedHandler,
        PaidCoachingConfirmedHandler,
        PaidCoachingReleasedHandler,
        PaidCoachingDeadlineHandler,
        CoachingContractSignedHandler,
        CoachingPrepFormRequestedHandler,
        PaidCoachingPreparationConfirmedHandler,
        PaidCoachingPreparationRescheduledHandler,
        CoachingPrepFormSubmittedHandler,
        CoachingSessionCompletedHandler,
        CoachingDebriefRequestedHandler,
        SignVerifiedHandler,
        SignCollectedHandler,
        SignInvitationHandler,
        CoachingExportBundleRequestedHandler,
        IssueClientUpdateHandler,
        SsoEmailCodeRequestedHandler,
        AppointmentDeliveryHandler,
        OpenBukBookingCreatedHandler,
        SupplierInvoiceRequestedHandler,
        PaymentBatchHandoffHandler,
        RecurringPurchaseOrderHandler,
        CrmImportBatchHandler,
        CrmImportExpirationHandler,
        CrmExportRequestedHandler,
        CrmExportExpirationHandler,
        CrmExportCleanupHandler,
        CrmFollowUpTriggerService,
        ShiftsRosterPublishedHandler,
        SupportResponseDueHandler,
        CustomerSupportResponseDueHandler,
        SupportEmailIntakeHandler,
        SupportEmailReplyHandler,
        CustomerSupportEmailReceivedHandler,
        SupportAttachmentCleanupHandler,
        MailBatchService,
        CrmNoReplyReminderService,
        PublishNotificationUseCase,
        SyncCrmMailboxUseCase,
        BookingMeetings,
        CoachingMeetingReadyHandler,
        PaymentBatchHandoffDeliveredHandler,
        FinanceWorkspaceRuleHandler,
        HiringRetention,
        CoachingProgrammeScheduleHandler,
      ],
    },
  ],
  exports: [OutboxPollerService, PaidCoachingExpiryRunner],
})
export class OutboxModule {}
