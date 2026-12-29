import { CrmMailboxReplyService } from "./application/services/crm-mailbox-reply.service";
import { ResendOutreachRepliesService } from "./application/services/resend-outreach-replies.service";
import { OutreachDeliveryEventsService } from "./application/services/outreach-delivery-events.service";
import { OutreachEngagementService } from "./application/services/outreach-engagement.service";
import { MailboxSharingService } from "./application/services/mailbox-sharing.service";
import { MailboxQueriesService } from "./application/services/mailbox-queries.service";
import { LeadReplyPreviewService } from "./application/services/lead-reply-preview.service";
import { LeadBoardSignalsService } from "./application/services/lead-board-signals.service";
import { Module } from "@nestjs/common";
import { EnvModule } from "@corely/config";
import { MailBatchService } from "./application/services/mail-batch.service";
import { MailAudienceEventsService } from "./application/services/mail-audience-events.service";
import { UnsubscribeLinkService } from "./application/services/unsubscribe-link.service";
import { MAIL_BATCH_REPOSITORY } from "./application/ports/mail-batch-repository.port";
import { PrismaMailBatchRepository } from "./infrastructure/prisma/prisma-mail-batch.repository";
import { CrmMailBatchesController } from "./adapters/http/crm-mail-batches.controller";
import { CrmMailPublicController } from "./adapters/http/crm-mail-public.controller";
import { MailDeliveryService } from "./application/services/mail-delivery.service";
import { ExtKvMailDeliveryReceiptAdapter } from "./infrastructure/prisma/ext-kv-mail-delivery-receipt.adapter";
import { MAIL_DELIVERY_RECEIPT_PORT } from "./application/ports/mail-delivery-receipt.port";
import { CrmModule } from "../crm";
import { MailboxPolicyService } from "./application/services/mailbox-policy.service";
import { ExtKvMailboxPolicyAdapter } from "./infrastructure/prisma/ext-kv-mailbox-policy.adapter";
import { MAILBOX_POLICY_PORT } from "./application/ports/mailbox-policy.port";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { IntegrationsModule } from "../integrations";
import { PlatformModule } from "../platform";
import { CrmMailboxesController } from "./adapters/http/crm-mailboxes.controller";
import { CrmMailApplication } from "./application/crm-mail.application";
import { CreateCrmMailboxUseCase } from "./application/use-cases/create-crm-mailbox.usecase";
import { SendCrmMailboxMessageUseCase } from "./application/use-cases/send-crm-mailbox-message.usecase";
import { SyncCrmMailboxUseCase } from "./application/use-cases/sync-crm-mailbox.usecase";
import { CRM_MAILBOX_REPOSITORY_PORT } from "./application/ports/crm-mailbox-repository.port";
import { CRM_EMAIL_INBOX_PORT } from "./application/ports/email-inbox.port";
import { CRM_EMAIL_SEND_PORT } from "./application/ports/email-send.port";
import { PrismaCrmMailboxRepositoryAdapter } from "./infrastructure/prisma/prisma-crm-mailbox-repository.adapter";
import { IntegrationsEmailAdapter } from "./infrastructure/adapters/integrations-email.adapter";

@Module({
  imports: [
    DataModule,
    EnvModule,
    KernelModule,
    IdentityModule,
    IntegrationsModule,
    PlatformModule,
    CrmModule,
  ],
  controllers: [CrmMailboxesController, CrmMailBatchesController, CrmMailPublicController],
  providers: [
    LeadBoardSignalsService,
    LeadReplyPreviewService,
    OutreachDeliveryEventsService,
    OutreachEngagementService,
    ResendOutreachRepliesService,
    CrmMailboxReplyService,
    MailboxPolicyService,
    MailboxQueriesService,
    MailboxSharingService,
    MailDeliveryService,
    UnsubscribeLinkService,
    MailBatchService,
    MailAudienceEventsService,
    PrismaMailBatchRepository,
    { provide: MAIL_BATCH_REPOSITORY, useExisting: PrismaMailBatchRepository },
    ExtKvMailDeliveryReceiptAdapter,
    { provide: MAIL_DELIVERY_RECEIPT_PORT, useExisting: ExtKvMailDeliveryReceiptAdapter },
    ExtKvMailboxPolicyAdapter,
    { provide: MAILBOX_POLICY_PORT, useExisting: ExtKvMailboxPolicyAdapter },
    PrismaCrmMailboxRepositoryAdapter,
    IntegrationsEmailAdapter,
    {
      provide: CRM_MAILBOX_REPOSITORY_PORT,
      useExisting: PrismaCrmMailboxRepositoryAdapter,
    },
    {
      provide: CRM_EMAIL_SEND_PORT,
      useExisting: IntegrationsEmailAdapter,
    },
    {
      provide: CRM_EMAIL_INBOX_PORT,
      useExisting: IntegrationsEmailAdapter,
    },
    CreateCrmMailboxUseCase,
    SendCrmMailboxMessageUseCase,
    SyncCrmMailboxUseCase,
    {
      provide: CrmMailApplication,
      useFactory: (
        createMailbox: CreateCrmMailboxUseCase,
        sendMessage: SendCrmMailboxMessageUseCase,
        syncMailbox: SyncCrmMailboxUseCase
      ) => new CrmMailApplication(createMailbox, sendMessage, syncMailbox),
      inject: [CreateCrmMailboxUseCase, SendCrmMailboxMessageUseCase, SyncCrmMailboxUseCase],
    },
  ],
  exports: [CrmMailApplication, MailBatchService, SyncCrmMailboxUseCase],
})
export class CrmMailModule {}
