import { CrmNoReplyReminderService } from "./application/services/crm-no-reply-reminder.service";
import { LeadEditingService } from "./application/services/lead-editing.service";
import { CHANNEL_REGISTRY_QUERY } from "./application/ports/channel-registry-query.port";
import { PrismaChannelRegistryQuery } from "./infrastructure/prisma/prisma-channel-registry-query.adapter";
import { CRM_ACTIVITY_COMMAND_PROVIDERS } from "./crm-activity-command.providers";
import { CrmRecordLinksService } from "./application/services/crm-record-links.service";
import { CrmIdentityQueryService } from "./application/services/crm-identity-query.service";
import { dealLossPolicies } from "./crm-extensions";
import { type Provider } from "@nestjs/common";
import { CrmNotesService } from "./application/services/crm-notes.service";
import {
  DEAL_LOSS_POLICIES,
  DealTransitionService,
} from "./application/services/deal-transition.service";
import { DealBoardService } from "./application/services/deal-board.service";
import { DealBoardSignalsService } from "./application/services/deal-board-signals.service";
import { DealViewsService } from "./application/services/deal-views.service";
import { DealCellEditService } from "./application/services/deal-cell-edit.service";
import { DEAL_VIEW_REPO } from "./application/ports/deal-view-repository.port";
import { PrismaDealViewRepoAdapter } from "./infrastructure/prisma/prisma-deal-view-repo.adapter";
import {
  AUDIT_PORT,
  IDEMPOTENCY_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  type TransactionalIdempotencyPort,
  type AuditPort,
  type IdempotencyPort,
  type OutboxPort,
} from "@corely/kernel";
import type { ClockPort } from "../../shared/ports/clock.port";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import type { IdGeneratorPort } from "../../shared/ports/id-generator.port";
import { ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { COPILOT_TOOLS } from "../ai-copilot/application/ports/tool-registry.port";
import { GetEffectivePermissionsUseCase } from "../identity/public";
import { PartyApplication, PARTY_QUERY_PORT, type PartyQueryPort } from "../party/public";
import { PrismaPartyRepoAdapter } from "../party/infrastructure/prisma/prisma-party-repo.adapter";
import { ChannelCatalogService } from "./application/channel-catalog.service";
import { DealPipelineService } from "./application/deal-pipeline.service";
import { ACCOUNT_REPO_PORT } from "./application/ports/account-repository.port";
import { ACTIVITY_REPO_PORT } from "./application/ports/activity-repository.port";
import { DEAL_REPO_PORT } from "./application/ports/deal-repository.port";
import { ENROLLMENT_REPO_PORT } from "./application/ports/enrollment-repository.port";
import { LEAD_REPO_PORT } from "./application/ports/lead-repository.port";
import { SEQUENCE_REPO_PORT } from "./application/ports/sequence-repository.port";
import { CHANNEL_TEMPLATE_REPOSITORY_PORT } from "./application/ports/channel-template-repository.port";
import { CreateAccountUseCase } from "./application/use-cases/create-account/create-account.usecase";
import { CreateActivityUseCase } from "./application/use-cases/create-activity/create-activity.usecase";
import { CreateCommunicationDraftUseCase } from "./application/use-cases/create-communication-draft/create-communication-draft.usecase";
import { CreateChannelTemplateUseCase } from "./application/use-cases/create-channel-template/create-channel-template.usecase";
import { CreateDealUseCase } from "./application/use-cases/create-deal/create-deal.usecase";
import { CreateLeadUseCase } from "./application/use-cases/create-lead/create-lead.usecase";
import { CreateSequenceUseCase } from "./application/use-cases/create-sequence/create-sequence.usecase";
import { ConvertLeadUseCase } from "./application/use-cases/convert-lead/convert-lead.usecase";
import { DeleteChannelTemplateUseCase } from "./application/use-cases/delete-channel-template/delete-channel-template.usecase";
import { EnrollEntityUseCase } from "./application/use-cases/enroll-entity/enroll-entity.usecase";
import { GetAccountUseCase } from "./application/use-cases/get-account/get-account.usecase";
import { GetAccountCustomAttributesUseCase } from "./application/use-cases/get-account-custom-attributes/get-account-custom-attributes.usecase";
import { GetDealByIdUseCase } from "./application/use-cases/get-deal-by-id/get-deal-by-id.usecase";
import { GetLeadUseCase } from "./application/use-cases/get-lead/get-lead.usecase";
import { GetSequenceByIdUseCase } from "./application/use-cases/get-sequence-by-id/get-sequence-by-id.usecase";
import { GetTimelineUseCase } from "./application/use-cases/get-timeline/get-timeline.usecase";
import { ListAccountsUseCase } from "./application/use-cases/list-accounts/list-accounts.usecase";
import { ListActivitiesUseCase } from "./application/use-cases/list-activities/list-activities.usecase";
import { ListChannelTemplatesUseCase } from "./application/use-cases/list-channel-templates/list-channel-templates.usecase";
import { ListDealsUseCase } from "./application/use-cases/list-deals/list-deals.usecase";
import { ListLeadsUseCase } from "./application/use-cases/list-leads/list-leads.usecase";
import { ListSequencesUseCase } from "./application/use-cases/list-sequences/list-sequences.usecase";
import { LogCommunicationUseCase } from "./application/use-cases/log-communication/log-communication.usecase";
import { LogMessageUseCase } from "./application/use-cases/log-message/log-message.usecase";
import { MarkDealLostUseCase } from "./application/use-cases/mark-deal-lost/mark-deal-lost.usecase";
import { MarkDealWonUseCase } from "./application/use-cases/mark-deal-won/mark-deal-won.usecase";
import { MoveDealStageUseCase } from "./application/use-cases/move-deal-stage/move-deal-stage.usecase";
import { ProcessCommunicationWebhookUseCase } from "./application/use-cases/process-communication-webhook/process-communication-webhook.usecase";
import { ProcessResendInboundEmailUseCase } from "./application/use-cases/process-resend-inbound-email/process-resend-inbound-email.usecase";
import { ExecuteSequenceStepUseCase } from "./application/use-cases/execute-sequence-step/execute-sequence-step.usecase";
import { RunSequenceStepsUseCase } from "./application/use-cases/run-sequence-steps/run-sequence-steps.usecase";
import { SendCommunicationUseCase } from "./application/use-cases/send-communication/send-communication.usecase";
import { SetAccountCustomAttributesUseCase } from "./application/use-cases/set-account-custom-attributes/set-account-custom-attributes.usecase";
import { UpdateAccountUseCase } from "./application/use-cases/update-account/update-account.usecase";
import { UpdateActivityUseCase } from "./application/use-cases/update-activity/update-activity.usecase";
import { UpdateChannelTemplateUseCase } from "./application/use-cases/update-channel-template/update-channel-template.usecase";
import { UpdateDealUseCase } from "./application/use-cases/update-deal/update-deal.usecase";
import { UpdateSequenceUseCase } from "./application/use-cases/update-sequence/update-sequence.usecase";
import { PrismaAccountRepoAdapter } from "./infrastructure/prisma/prisma-account-repo.adapter";
import { PrismaActivityRepoAdapter } from "./infrastructure/prisma/prisma-activity-repo.adapter";
import { PrismaChannelTemplateRepoAdapter } from "./infrastructure/prisma/prisma-channel-template-repo.adapter";
import { PrismaDealRepoAdapter } from "./infrastructure/prisma/prisma-deal-repo.adapter";
import { PrismaEnrollmentRepoAdapter } from "./infrastructure/prisma/prisma-enrollment-repo.adapter";
import { PrismaLeadRepoAdapter } from "./infrastructure/prisma/prisma-lead-repo.adapter";
import { PrismaSequenceRepoAdapter } from "./infrastructure/prisma/prisma-sequence-repo.adapter";
import { CreateEmailDraftTool } from "./copilot/tools/create-email-draft.tool";
import { GetDealSummaryTool } from "./copilot/tools/get-deal-summary.tool";
import { RecommendNextStepTool } from "./copilot/tools/recommend-next-step.tool";

export const CRM_CORE_PROVIDERS: Provider[] = [
  ...CRM_ACTIVITY_COMMAND_PROVIDERS,
  CrmNotesService,
  CrmRecordLinksService,
  DealViewsService,
  DealCellEditService,
  { provide: DEAL_VIEW_REPO, useClass: PrismaDealViewRepoAdapter },
  DealBoardService,
  DealBoardSignalsService,
  CrmIdentityQueryService,
  { provide: CHANNEL_REGISTRY_QUERY, useClass: PrismaChannelRegistryQuery },
  ChannelCatalogService,
  DealPipelineService,
  DealTransitionService,
  { provide: DEAL_LOSS_POLICIES, useValue: dealLossPolicies },
  {
    provide: COPILOT_TOOLS,
    useClass: GetDealSummaryTool,
    multi: true,
  } as any,
  {
    provide: COPILOT_TOOLS,
    useClass: CreateEmailDraftTool,
    multi: true,
  } as any,
  {
    provide: COPILOT_TOOLS,
    useClass: RecommendNextStepTool,
    multi: true,
  } as any,
  EnrollEntityUseCase,
  ExecuteSequenceStepUseCase,
  RunSequenceStepsUseCase,
  CreateSequenceUseCase,
  ListSequencesUseCase,
  GetSequenceByIdUseCase,
  UpdateSequenceUseCase,
  PrismaDealRepoAdapter,
  PrismaActivityRepoAdapter,
  { provide: DEAL_REPO_PORT, useExisting: PrismaDealRepoAdapter },
  { provide: ACTIVITY_REPO_PORT, useExisting: PrismaActivityRepoAdapter },
  PrismaLeadRepoAdapter,
  { provide: LEAD_REPO_PORT, useExisting: PrismaLeadRepoAdapter },
  PrismaSequenceRepoAdapter,
  PrismaEnrollmentRepoAdapter,
  { provide: SEQUENCE_REPO_PORT, useExisting: PrismaSequenceRepoAdapter },
  { provide: ENROLLMENT_REPO_PORT, useExisting: PrismaEnrollmentRepoAdapter },
  PrismaChannelTemplateRepoAdapter,
  { provide: CHANNEL_TEMPLATE_REPOSITORY_PORT, useExisting: PrismaChannelTemplateRepoAdapter },
  PrismaAccountRepoAdapter,
  { provide: ACCOUNT_REPO_PORT, useExisting: PrismaAccountRepoAdapter },
  {
    provide: CreateAccountUseCase,
    useFactory: (
      accountRepo: PrismaAccountRepoAdapter,
      partyApp: PartyApplication,
      clock: ClockPort,
      idGen: IdGeneratorPort,
      idempotency: IdempotencyPort,
      audit: AuditPort,
      outbox: OutboxPort
    ) =>
      new CreateAccountUseCase({
        accountRepo,
        partyApp,
        clock,
        idGenerator: idGen,
        logger: new NestLoggerAdapter(),
        idempotency,
        audit,
        outbox,
      }),
    inject: [
      ACCOUNT_REPO_PORT,
      PartyApplication,
      CLOCK_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      IDEMPOTENCY_PORT,
      AUDIT_PORT,
      OUTBOX_PORT,
    ],
  },
  {
    provide: UpdateAccountUseCase,
    useFactory: (
      accountRepo: PrismaAccountRepoAdapter,
      partyApp: PartyApplication,
      clock: ClockPort,
      idempotency: IdempotencyPort,
      audit: AuditPort,
      outbox: OutboxPort
    ) =>
      new UpdateAccountUseCase({
        accountRepo,
        partyApp,
        clock,
        logger: new NestLoggerAdapter(),
        idempotency,
        audit,
        outbox,
      }),
    inject: [
      ACCOUNT_REPO_PORT,
      PartyApplication,
      CLOCK_PORT_TOKEN,
      IDEMPOTENCY_PORT,
      AUDIT_PORT,
      OUTBOX_PORT,
    ],
  },
  {
    provide: GetAccountUseCase,
    useFactory: (accountRepo: PrismaAccountRepoAdapter) =>
      new GetAccountUseCase({ accountRepo, logger: new NestLoggerAdapter() }),
    inject: [ACCOUNT_REPO_PORT],
  },
  {
    provide: ListAccountsUseCase,
    useFactory: (accountRepo: PrismaAccountRepoAdapter) =>
      new ListAccountsUseCase({ accountRepo, logger: new NestLoggerAdapter() }),
    inject: [ACCOUNT_REPO_PORT],
  },
  SetAccountCustomAttributesUseCase,
  GetAccountCustomAttributesUseCase,
  {
    provide: CreateLeadUseCase,
    useFactory: (
      editing: LeadEditingService,
      leadRepo: PrismaLeadRepoAdapter,
      clock: ClockPort,
      idGen: IdGeneratorPort,
      audit: AuditPort,
      outbox: OutboxPort
    ) =>
      new CreateLeadUseCase({
        editing,
        leadRepo,
        clock,
        idGenerator: idGen,
        logger: new NestLoggerAdapter(),
        audit,
        outbox,
      }),
    inject: [
      LeadEditingService,
      LEAD_REPO_PORT,
      CLOCK_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      AUDIT_PORT,
      OUTBOX_PORT,
    ],
  },
  {
    provide: ConvertLeadUseCase,
    useFactory: (
      leadRepo: PrismaLeadRepoAdapter,
      partyApp: PartyApplication,
      parties: PartyQueryPort,
      createDeal: CreateDealUseCase,
      clock: ClockPort,
      commands: TransactionalIdempotencyPort,
      audit: AuditPort,
      outbox: OutboxPort,
      reminders: CrmNoReplyReminderService
    ) =>
      new ConvertLeadUseCase({
        leadRepo,
        partyApp,
        parties,
        createDeal,
        clock,
        logger: new NestLoggerAdapter(),
        commands,
        audit,
        outbox,
        reminders,
      }),
    inject: [
      LEAD_REPO_PORT,
      PartyApplication,
      PARTY_QUERY_PORT,
      CreateDealUseCase,
      CLOCK_PORT_TOKEN,
      TRANSACTIONAL_IDEMPOTENCY_PORT,
      AUDIT_PORT,
      OUTBOX_PORT,
      CrmNoReplyReminderService,
    ],
  },
  LeadEditingService,
  ListLeadsUseCase,
  GetLeadUseCase,
  {
    provide: CreateDealUseCase,
    useFactory: (
      dealRepo: PrismaDealRepoAdapter,
      clock: ClockPort,
      idGen: IdGeneratorPort,
      parties: PartyQueryPort,
      commands: TransactionalIdempotencyPort,
      pipeline: DealPipelineService
    ) =>
      new CreateDealUseCase(
        dealRepo,
        clock,
        idGen,
        new NestLoggerAdapter(),
        parties,
        commands,
        pipeline
      ),
    inject: [
      DEAL_REPO_PORT,
      CLOCK_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      PARTY_QUERY_PORT,
      TRANSACTIONAL_IDEMPOTENCY_PORT,
      DealPipelineService,
    ],
  },
  {
    provide: UpdateDealUseCase,
    useFactory: (dealRepo: PrismaDealRepoAdapter, clock: ClockPort, parties: PartyQueryPort) =>
      new UpdateDealUseCase(dealRepo, clock, new NestLoggerAdapter(), parties),
    inject: [DEAL_REPO_PORT, CLOCK_PORT_TOKEN, PARTY_QUERY_PORT],
  },
  MoveDealStageUseCase,
  MarkDealWonUseCase,
  MarkDealLostUseCase,
  {
    provide: ListDealsUseCase,
    useFactory: (dealRepo: PrismaDealRepoAdapter, links: CrmRecordLinksService) =>
      new ListDealsUseCase(dealRepo, new NestLoggerAdapter(), links),
    inject: [DEAL_REPO_PORT, CrmRecordLinksService],
  },
  {
    provide: GetDealByIdUseCase,
    useFactory: (dealRepo: PrismaDealRepoAdapter) =>
      new GetDealByIdUseCase(dealRepo, new NestLoggerAdapter()),
    inject: [DEAL_REPO_PORT],
  },
  {
    provide: LogMessageUseCase,
    useFactory: (
      activityRepo: PrismaActivityRepoAdapter,
      clock: ClockPort,
      idGen: IdGeneratorPort,
      links: CrmRecordLinksService
    ) => new LogMessageUseCase(activityRepo, clock, idGen, new NestLoggerAdapter(), links),
    inject: [ACTIVITY_REPO_PORT, CLOCK_PORT_TOKEN, ID_GENERATOR_TOKEN, CrmRecordLinksService],
  },
  {
    provide: CreateCommunicationDraftUseCase,
    useFactory: (
      activityRepo: PrismaActivityRepoAdapter,
      clock: ClockPort,
      idGen: IdGeneratorPort,
      links: CrmRecordLinksService
    ) =>
      new CreateCommunicationDraftUseCase(
        activityRepo,
        clock,
        idGen,
        new NestLoggerAdapter(),
        links
      ),
    inject: [ACTIVITY_REPO_PORT, CLOCK_PORT_TOKEN, ID_GENERATOR_TOKEN, CrmRecordLinksService],
  },
  {
    provide: SendCommunicationUseCase,
    useFactory: (
      activityRepo: PrismaActivityRepoAdapter,
      clock: ClockPort,
      idGen: IdGeneratorPort
    ) => new SendCommunicationUseCase(activityRepo, clock, idGen, new NestLoggerAdapter()),
    inject: [ACTIVITY_REPO_PORT, CLOCK_PORT_TOKEN, ID_GENERATOR_TOKEN],
  },
  {
    provide: LogCommunicationUseCase,
    useFactory: (
      activityRepo: PrismaActivityRepoAdapter,
      clock: ClockPort,
      idGen: IdGeneratorPort,
      links: CrmRecordLinksService
    ) => new LogCommunicationUseCase(activityRepo, clock, idGen, new NestLoggerAdapter(), links),
    inject: [ACTIVITY_REPO_PORT, CLOCK_PORT_TOKEN, ID_GENERATOR_TOKEN, CrmRecordLinksService],
  },
  {
    provide: ProcessCommunicationWebhookUseCase,
    useFactory: (
      activityRepo: PrismaActivityRepoAdapter,
      clock: ClockPort,
      commands: TransactionalIdempotencyPort,
      audit: AuditPort,
      outbox: OutboxPort
    ) =>
      new ProcessCommunicationWebhookUseCase(
        activityRepo,
        clock,
        new NestLoggerAdapter(),
        commands,
        audit,
        outbox
      ),
    inject: [
      ACTIVITY_REPO_PORT,
      CLOCK_PORT_TOKEN,
      TRANSACTIONAL_IDEMPOTENCY_PORT,
      AUDIT_PORT,
      OUTBOX_PORT,
    ],
  },
  {
    provide: ProcessResendInboundEmailUseCase,
    useFactory: (
      activityRepo: PrismaActivityRepoAdapter,
      dealRepo: PrismaDealRepoAdapter,
      leadRepo: PrismaLeadRepoAdapter,
      transitions: DealTransitionService,
      commands: TransactionalIdempotencyPort,
      partyRepo: PrismaPartyRepoAdapter,
      clock: ClockPort,
      idGen: IdGeneratorPort
    ) =>
      new ProcessResendInboundEmailUseCase(
        activityRepo,
        dealRepo,
        leadRepo,
        transitions,
        commands,
        partyRepo,
        clock,
        idGen,
        new NestLoggerAdapter()
      ),
    inject: [
      ACTIVITY_REPO_PORT,
      DEAL_REPO_PORT,
      LEAD_REPO_PORT,
      DealTransitionService,
      TRANSACTIONAL_IDEMPOTENCY_PORT,
      PrismaPartyRepoAdapter,
      CLOCK_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
    ],
  },
  {
    provide: UpdateActivityUseCase,
    useFactory: (activityRepo: PrismaActivityRepoAdapter, clock: ClockPort) =>
      new UpdateActivityUseCase(activityRepo, clock, new NestLoggerAdapter()),
    inject: [ACTIVITY_REPO_PORT, CLOCK_PORT_TOKEN],
  },
  {
    provide: ListActivitiesUseCase,
    useFactory: (
      activityRepo: PrismaActivityRepoAdapter,
      links: CrmRecordLinksService,
      access: GetEffectivePermissionsUseCase
    ) => new ListActivitiesUseCase(activityRepo, new NestLoggerAdapter(), links, access),
    inject: [ACTIVITY_REPO_PORT, CrmRecordLinksService, GetEffectivePermissionsUseCase],
  },
  {
    provide: GetTimelineUseCase,
    useFactory: (activityRepo: PrismaActivityRepoAdapter, links: CrmRecordLinksService) =>
      new GetTimelineUseCase(activityRepo, new NestLoggerAdapter(), links),
    inject: [ACTIVITY_REPO_PORT, CrmRecordLinksService],
  },
  ListChannelTemplatesUseCase,
  CreateChannelTemplateUseCase,
  UpdateChannelTemplateUseCase,
  DeleteChannelTemplateUseCase,
];
