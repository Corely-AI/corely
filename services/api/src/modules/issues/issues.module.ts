import { Module } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { OUTBOX_PORT, AUDIT_PORT } from "@corely/kernel";
import { DataModule } from "@corely/data";
import { KernelModule } from "@/shared/kernel/kernel.module";
import { ID_GENERATOR_TOKEN, type IdGeneratorPort } from "@/shared/ports/id-generator.port";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@/shared/ports/clock.port";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "@/shared/ports/idempotency-storage.port";
import { WorkspacesModule } from "../workspaces";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { NotificationsModule, PublishNotificationUseCase } from "../notifications/public";
import {
  CUSTOMER_NOTICE_STATE,
  CustomerSupportNoticeSchedule,
} from "./application/support/customer-support-notice-schedule";
import { PrismaCustomerNoticeState } from "./infrastructure/support-email/prisma-customer-notice-state";
import { OperationalRequestsModule } from "../requests/requests.module";
import { OperationalRequestsUseCase } from "../requests/public";
import { TasksModule } from "../tasks/tasks.module";
import { EmployeeTasksUseCase } from "../tasks/public";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { CustomerSupportController } from "./http/customer-support.controller";
import { CustomerSupportChannelController } from "./http/customer-support-channel.controller";
import { MobileSupportController } from "./http/mobile-support.controller";
import { MobileSupportSessions } from "./application/support/mobile-support-sessions";
import { CustomerSupportAccessService } from "./application/support/customer-support-access.service";
import { CustomerSupportUseCase } from "./application/support/customer-support.usecase";
import {
  CUSTOMER_CHANNEL_LOCK,
  CustomerChannelConversations,
} from "./application/support/customer-channel-conversations";
import { PrismaCustomerChannelLock } from "./infrastructure/support-channel/prisma-customer-channel-lock";
import { SupportTicketsController } from "./http/support-tickets.controller";
import { PrismaSupportTicketRepositoryAdapter } from "./infrastructure/prisma/prisma-support-ticket-repository.adapter";
import {
  SUPPORT_LINK_READERS,
  SUPPORT_NOTIFIER,
  SUPPORT_TICKET_REPOSITORY,
  type SupportLinkReaders,
  type SupportNotifierPort,
} from "./application/ports/support-ticket-repository.port";
import { SupportAccessService } from "./application/support/support-access.service";
import { SUPPORT_FILES } from "./application/ports/support-files.port";
import { SupportAttachmentsUseCase } from "./application/support/support-attachments.usecase";
import { SupportTicketDocuments } from "../documents/public";
import { SupportDeskUseCase } from "./application/support/support-desk.usecase";
import { SupportLinksService } from "./application/support/support-links.service";
import { SupportMessagesUseCase } from "./application/support/support-messages.usecase";
import { SupportSettingsStore } from "./application/support/support-settings.store";
import { SupportTicketsUseCase } from "./application/support/support-tickets.usecase";
import { ServiceRequestsUseCase } from "./application/use-cases/service-requests.usecase";
import { DeliverClientUpdateUseCase } from "./application/use-cases/deliver-client-update.usecase";
import { IssuesController } from "./http/issues.controller";
import { DocumentsModule } from "../documents/documents.module";
import { IdentityModule } from "../identity/identity.module";
import { PlatformModule } from "../platform";
import { DocumentsApplication } from "../documents/application/documents.application";
import { PrismaIssueRepositoryAdapter } from "./infrastructure/prisma/prisma-issue-repository.adapter";
import { PrismaIssueCommentRepositoryAdapter } from "./infrastructure/prisma/prisma-issue-comment-repository.adapter";
import { PrismaIssueAttachmentRepositoryAdapter } from "./infrastructure/prisma/prisma-issue-attachment-repository.adapter";
import { PrismaIssueActivityRepositoryAdapter } from "./infrastructure/prisma/prisma-issue-activity-repository.adapter";
import { DocumentsPortAdapter } from "./infrastructure/documents/documents-port.adapter";
import { GoogleSpeechToTextAdapter } from "./infrastructure/speech-to-text/google-speech-to-text.adapter";
import { OpenAiSpeechToTextAdapter } from "./infrastructure/speech-to-text/openai-speech-to-text.adapter";
import { NullSpeechToTextAdapter } from "./infrastructure/speech-to-text/null-speech-to-text.adapter";
import { CreateIssueUseCase } from "./application/use-cases/create-issue.usecase";
import { ListIssuesUseCase } from "./application/use-cases/list-issues.usecase";
import { GetIssueUseCase } from "./application/use-cases/get-issue.usecase";
import { AddIssueCommentUseCase } from "./application/use-cases/add-issue-comment.usecase";
import { ChangeIssueStatusUseCase } from "./application/use-cases/change-issue-status.usecase";
import { ResolveIssueUseCase } from "./application/use-cases/resolve-issue.usecase";
import { ReopenIssueUseCase } from "./application/use-cases/reopen-issue.usecase";
import { AssignIssueUseCase } from "./application/use-cases/assign-issue.usecase";
import {
  ISSUE_REPOSITORY_PORT,
  type IssueRepositoryPort,
} from "./application/ports/issue-repository.port";
import {
  ISSUE_COMMENT_REPOSITORY_PORT,
  type IssueCommentRepositoryPort,
} from "./application/ports/issue-comment-repository.port";
import {
  ISSUE_ATTACHMENT_REPOSITORY_PORT,
  type IssueAttachmentRepositoryPort,
} from "./application/ports/issue-attachment-repository.port";
import {
  ISSUE_ACTIVITY_REPOSITORY_PORT,
  type IssueActivityRepositoryPort,
} from "./application/ports/issue-activity-repository.port";
import { DOCUMENTS_PORT, type DocumentsPort } from "./application/ports/documents.port";
import {
  SPEECH_TO_TEXT_PORT,
  type SpeechToTextPort,
} from "./application/ports/speech-to-text.port";

@Module({
  imports: [
    DataModule,
    KernelModule,
    DocumentsModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    NotificationsModule,
    TasksModule,
    OperationalRequestsModule,
    KnowledgeModule,
  ],
  controllers: [
    IssuesController,
    SupportTicketsController,
    CustomerSupportController,
    CustomerSupportChannelController,
    MobileSupportController,
  ],
  providers: [
    { provide: CUSTOMER_NOTICE_STATE, useClass: PrismaCustomerNoticeState },
    CustomerSupportNoticeSchedule,
    // Corely Helpdesk (#294): internal support tickets stored in the Issues tables.
    SupportAccessService,
    CustomerSupportAccessService,
    CustomerSupportUseCase,
    CustomerChannelConversations,
    MobileSupportSessions,
    { provide: CUSTOMER_CHANNEL_LOCK, useClass: PrismaCustomerChannelLock },
    SupportSettingsStore,
    SupportLinksService,
    SupportTicketsUseCase,
    SupportMessagesUseCase,
    SupportDeskUseCase,
    SupportAttachmentsUseCase,
    { provide: SUPPORT_FILES, useExisting: SupportTicketDocuments },
    PrismaSupportTicketRepositoryAdapter,
    { provide: SUPPORT_TICKET_REPOSITORY, useExisting: PrismaSupportTicketRepositoryAdapter },
    {
      provide: SUPPORT_NOTIFIER,
      useFactory: (notifications: PublishNotificationUseCase): SupportNotifierPort => ({
        publish: (intent, tx) => notifications.execute(intent, tx),
      }),
      inject: [PublishNotificationUseCase],
    },
    {
      // Links are shown only when the owning module lets this viewer read the target.
      provide: SUPPORT_LINK_READERS,
      useFactory: (
        tasks: EmployeeTasksUseCase,
        requests: OperationalRequestsUseCase
      ): SupportLinkReaders => ({
        task: {
          canRead: async (id, ctx) => {
            try {
              await tasks.authorizeVisibleTask(id, ctx);
              return true;
            } catch (error) {
              if (error instanceof ForbiddenException || error instanceof NotFoundException) {
                return false;
              }
              throw error;
            }
          },
        },
        request: { canRead: (id, ctx) => requests.canRead(id, ctx) },
      }),
      inject: [EmployeeTasksUseCase, OperationalRequestsUseCase],
    },
    ServiceRequestsUseCase,
    DeliverClientUpdateUseCase,
    PrismaIssueRepositoryAdapter,
    { provide: ISSUE_REPOSITORY_PORT, useExisting: PrismaIssueRepositoryAdapter },
    PrismaIssueCommentRepositoryAdapter,
    { provide: ISSUE_COMMENT_REPOSITORY_PORT, useExisting: PrismaIssueCommentRepositoryAdapter },
    PrismaIssueAttachmentRepositoryAdapter,
    {
      provide: ISSUE_ATTACHMENT_REPOSITORY_PORT,
      useExisting: PrismaIssueAttachmentRepositoryAdapter,
    },
    PrismaIssueActivityRepositoryAdapter,
    { provide: ISSUE_ACTIVITY_REPOSITORY_PORT, useExisting: PrismaIssueActivityRepositoryAdapter },
    {
      provide: DOCUMENTS_PORT,
      useFactory: (documents: DocumentsApplication) => new DocumentsPortAdapter(documents),
      inject: [DocumentsApplication],
    },
    {
      provide: SPEECH_TO_TEXT_PORT,
      useFactory: (env: EnvService) => {
        if (env.SPEECH_TO_TEXT_PROVIDER === "none") {
          return new NullSpeechToTextAdapter();
        }
        if (env.SPEECH_TO_TEXT_PROVIDER === "google") {
          return new GoogleSpeechToTextAdapter({
            projectId: env.GOOGLE_CLOUD_PROJECT,
            keyFilename: env.GOOGLE_APPLICATION_CREDENTIALS,
          });
        }
        if (env.SPEECH_TO_TEXT_PROVIDER === "openai") {
          return env.OPENAI_API_KEY
            ? new OpenAiSpeechToTextAdapter(env.OPENAI_API_KEY)
            : new NullSpeechToTextAdapter();
        }
        if (env.OPENAI_API_KEY) {
          return new OpenAiSpeechToTextAdapter(env.OPENAI_API_KEY);
        }
        if (env.GOOGLE_CLOUD_PROJECT || env.GOOGLE_APPLICATION_CREDENTIALS) {
          return new GoogleSpeechToTextAdapter({
            projectId: env.GOOGLE_CLOUD_PROJECT,
            keyFilename: env.GOOGLE_APPLICATION_CREDENTIALS,
          });
        }
        return new NullSpeechToTextAdapter();
      },
      inject: [EnvService],
    },
    {
      provide: CreateIssueUseCase,
      useFactory: (
        issueRepo: IssueRepositoryPort,
        attachmentRepo: IssueAttachmentRepositoryPort,
        activityRepo: IssueActivityRepositoryPort,
        commentRepo: IssueCommentRepositoryPort,
        outbox,
        audit,
        idempotency: IdempotencyStoragePort,
        idGenerator: IdGeneratorPort,
        clock: ClockPort,
        documents: DocumentsPort,
        speechToText: SpeechToTextPort
      ) =>
        new CreateIssueUseCase(
          issueRepo,
          attachmentRepo,
          activityRepo,
          commentRepo,
          outbox,
          audit,
          idempotency,
          idGenerator,
          clock,
          documents,
          speechToText
        ),
      inject: [
        ISSUE_REPOSITORY_PORT,
        ISSUE_ATTACHMENT_REPOSITORY_PORT,
        ISSUE_ACTIVITY_REPOSITORY_PORT,
        ISSUE_COMMENT_REPOSITORY_PORT,
        OUTBOX_PORT,
        AUDIT_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        DOCUMENTS_PORT,
        SPEECH_TO_TEXT_PORT,
      ],
    },
    {
      provide: ListIssuesUseCase,
      useFactory: (issueRepo: IssueRepositoryPort) => new ListIssuesUseCase(issueRepo),
      inject: [ISSUE_REPOSITORY_PORT],
    },
    {
      provide: GetIssueUseCase,
      useFactory: (
        issueRepo: IssueRepositoryPort,
        attachmentRepo: IssueAttachmentRepositoryPort,
        commentRepo: IssueCommentRepositoryPort,
        activityRepo: IssueActivityRepositoryPort
      ) => new GetIssueUseCase(issueRepo, attachmentRepo, commentRepo, activityRepo),
      inject: [
        ISSUE_REPOSITORY_PORT,
        ISSUE_ATTACHMENT_REPOSITORY_PORT,
        ISSUE_COMMENT_REPOSITORY_PORT,
        ISSUE_ACTIVITY_REPOSITORY_PORT,
      ],
    },
    {
      provide: AddIssueCommentUseCase,
      useFactory: (
        issueRepo: IssueRepositoryPort,
        commentRepo: IssueCommentRepositoryPort,
        attachmentRepo: IssueAttachmentRepositoryPort,
        activityRepo: IssueActivityRepositoryPort,
        outbox,
        audit,
        idempotency: IdempotencyStoragePort,
        idGenerator: IdGeneratorPort,
        clock: ClockPort
      ) =>
        new AddIssueCommentUseCase(
          issueRepo,
          commentRepo,
          attachmentRepo,
          activityRepo,
          outbox,
          audit,
          idempotency,
          idGenerator,
          clock
        ),
      inject: [
        ISSUE_REPOSITORY_PORT,
        ISSUE_COMMENT_REPOSITORY_PORT,
        ISSUE_ATTACHMENT_REPOSITORY_PORT,
        ISSUE_ACTIVITY_REPOSITORY_PORT,
        OUTBOX_PORT,
        AUDIT_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },
    {
      provide: ChangeIssueStatusUseCase,
      useFactory: (
        issueRepo: IssueRepositoryPort,
        activityRepo: IssueActivityRepositoryPort,
        outbox,
        audit,
        idempotency: IdempotencyStoragePort,
        clock: ClockPort,
        idGenerator: IdGeneratorPort
      ) =>
        new ChangeIssueStatusUseCase(
          issueRepo,
          activityRepo,
          outbox,
          audit,
          idempotency,
          clock,
          idGenerator
        ),
      inject: [
        ISSUE_REPOSITORY_PORT,
        ISSUE_ACTIVITY_REPOSITORY_PORT,
        OUTBOX_PORT,
        AUDIT_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        CLOCK_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
      ],
    },
    {
      provide: ResolveIssueUseCase,
      useFactory: (
        issueRepo: IssueRepositoryPort,
        activityRepo: IssueActivityRepositoryPort,
        outbox,
        audit,
        idempotency: IdempotencyStoragePort,
        clock: ClockPort,
        idGenerator: IdGeneratorPort
      ) =>
        new ResolveIssueUseCase(
          issueRepo,
          activityRepo,
          outbox,
          audit,
          idempotency,
          clock,
          idGenerator
        ),
      inject: [
        ISSUE_REPOSITORY_PORT,
        ISSUE_ACTIVITY_REPOSITORY_PORT,
        OUTBOX_PORT,
        AUDIT_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        CLOCK_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
      ],
    },
    {
      provide: ReopenIssueUseCase,
      useFactory: (
        issueRepo: IssueRepositoryPort,
        activityRepo: IssueActivityRepositoryPort,
        outbox,
        audit,
        idempotency: IdempotencyStoragePort,
        clock: ClockPort,
        idGenerator: IdGeneratorPort
      ) =>
        new ReopenIssueUseCase(
          issueRepo,
          activityRepo,
          outbox,
          audit,
          idempotency,
          clock,
          idGenerator
        ),
      inject: [
        ISSUE_REPOSITORY_PORT,
        ISSUE_ACTIVITY_REPOSITORY_PORT,
        OUTBOX_PORT,
        AUDIT_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        CLOCK_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
      ],
    },
    {
      provide: AssignIssueUseCase,
      useFactory: (
        issueRepo: IssueRepositoryPort,
        activityRepo: IssueActivityRepositoryPort,
        outbox,
        audit,
        idempotency: IdempotencyStoragePort,
        clock: ClockPort,
        idGenerator: IdGeneratorPort
      ) =>
        new AssignIssueUseCase(
          issueRepo,
          activityRepo,
          outbox,
          audit,
          idempotency,
          clock,
          idGenerator
        ),
      inject: [
        ISSUE_REPOSITORY_PORT,
        ISSUE_ACTIVITY_REPOSITORY_PORT,
        OUTBOX_PORT,
        AUDIT_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        CLOCK_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
      ],
    },
  ],
  exports: [
    CUSTOMER_NOTICE_STATE,
    CustomerSupportNoticeSchedule,
    SUPPORT_TICKET_REPOSITORY,
    CreateIssueUseCase,
    DeliverClientUpdateUseCase,
    CustomerSupportAccessService,
    CustomerSupportUseCase,
    CustomerChannelConversations,
    SupportTicketsUseCase,
    SupportAttachmentsUseCase,
  ],
})
export class IssuesModule {}
