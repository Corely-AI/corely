import { CrmNoReplyReminderService } from "./application/services/crm-no-reply-reminder.service";
import { CRM_NO_REPLY_REMINDER_PORT } from "./application/ports/crm-no-reply-reminder.port";
import { PrismaCrmNoReplyReminderAdapter } from "./infrastructure/prisma/prisma-crm-no-reply-reminder.adapter";
import { CrmMailboxOutreachService } from "./application/services/crm-mailbox-outreach.service";
import { LeadStatusService } from "./application/services/lead-status.service";
import { CrmFollowUpTriggerService } from "./application/services/crm-follow-up-trigger.service";
import { CRM_FOLLOW_UP_RULE_PORT } from "./application/ports/crm-follow-up-rule.port";
import { ExtKvCrmFollowUpRuleAdapter } from "./infrastructure/prisma/ext-kv-crm-follow-up-rule.adapter";
import { CrmOperationalReportService } from "./application/services/crm-operational-report.service";
import { DealBoardGuidanceService } from "./application/services/deal-board-guidance.service";
import { CrmReviewedFollowUpService } from "./application/services/crm-reviewed-follow-up.service";
import { CRM_REPORT_QUERY_PORT } from "./application/ports/crm-report-query.port";
import { PrismaCrmReportQueryAdapter } from "./infrastructure/prisma/prisma-crm-report-query.adapter";
import { CrmCalendarService } from "./application/services/crm-calendar.service";
import { CRM_CALENDAR_PORT } from "./application/ports/crm-calendar.port";
import { ExtKvCrmCalendarAdapter } from "./infrastructure/prisma/ext-kv-crm-calendar.adapter";
import { CrmSharedCommunicationService } from "./application/services/crm-shared-communication.service";
import { CrmCustomFieldsService } from "./application/services/crm-custom-fields.service";
import { CRM_SEARCH_PROVIDERS } from "./crm-search.providers";
import { CrmJobAccessService } from "./application/services/crm-job-access.service";
import { CRM_EXPORT_PROVIDERS } from "./crm-export.providers";
import { CrmExportService } from "./application/services/crm-export.service";
import { CrmExportRunnerService } from "./application/services/crm-export-runner.service";
import { CRM_IMPORT_PROVIDERS } from "./crm-import.providers";
import { CrmImportService } from "./application/services/crm-import.service";
import { CrmImportRunnerService } from "./application/services/crm-import-runner.service";
import { CustomizationModule } from "../customization/customization.module";
import { LEAD_BOARD_SIGNALS_PORT } from "./application/ports/lead-board-signals.port";
import { PrismaLeadBoardSignalsAdapter } from "./infrastructure/prisma/prisma-lead-board-signals.adapter";
import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { DocumentsModule } from "../documents";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { PromptModule } from "../../shared/prompts/prompt.module";
import { IdentityModule } from "../identity";
import { PartyModule } from "../party";
import { PlatformModule } from "../platform";
import { PlatformCustomAttributesModule } from "../platform-custom-attributes/platform-custom-attributes.module";
import { IntegrationsModule } from "../integrations";
import { CrmApplication } from "./application/crm.application";
import { CRM_APPLICATION_PROVIDER } from "./crm-application.provider";
import { CRM_AI_PROVIDERS } from "./crm-ai.providers";
import { CRM_HTTP_CONTROLLERS } from "./crm.controllers";
import { CRM_CORE_PROVIDERS } from "./crm-core.providers";
import { CrmAudienceService } from "./application/services/crm-audience.service";
import { CrmContactFilterService } from "./application/services/crm-contact-filter.service";
import {
  PrismaCrmAudienceRepository,
  PrismaCrmSegmentRepository,
} from "./infrastructure/prisma/prisma-crm-audience.repository";
import {
  CRM_EMAIL_PERMISSION_REPOSITORY,
  CRM_SEGMENT_REPOSITORY,
  CRM_SUPPRESSION_REPOSITORY,
} from "./application/ports/crm-audience.port";

@Module({
  imports: [
    CustomizationModule,
    DocumentsModule,
    DataModule,
    IdentityModule,
    KernelModule,
    PlatformModule,
    PartyModule,
    IntegrationsModule,
    PlatformCustomAttributesModule,
    PromptModule,
  ],
  controllers: CRM_HTTP_CONTROLLERS,
  providers: [
    { provide: LEAD_BOARD_SIGNALS_PORT, useClass: PrismaLeadBoardSignalsAdapter },
    CrmNoReplyReminderService,
    PrismaCrmNoReplyReminderAdapter,
    { provide: CRM_NO_REPLY_REMINDER_PORT, useExisting: PrismaCrmNoReplyReminderAdapter },
    CrmMailboxOutreachService,
    LeadStatusService,
    CrmJobAccessService,
    CrmCustomFieldsService,
    CrmOperationalReportService,
    CrmReviewedFollowUpService,
    DealBoardGuidanceService,
    PrismaCrmReportQueryAdapter,
    CrmFollowUpTriggerService,
    ExtKvCrmFollowUpRuleAdapter,
    { provide: CRM_FOLLOW_UP_RULE_PORT, useExisting: ExtKvCrmFollowUpRuleAdapter },
    { provide: CRM_REPORT_QUERY_PORT, useExisting: PrismaCrmReportQueryAdapter },
    CrmCalendarService,
    ExtKvCrmCalendarAdapter,
    { provide: CRM_CALENDAR_PORT, useExisting: ExtKvCrmCalendarAdapter },
    CrmSharedCommunicationService,
    PrismaCrmAudienceRepository,
    PrismaCrmSegmentRepository,
    { provide: CRM_EMAIL_PERMISSION_REPOSITORY, useExisting: PrismaCrmAudienceRepository },
    { provide: CRM_SUPPRESSION_REPOSITORY, useExisting: PrismaCrmAudienceRepository },
    { provide: CRM_SEGMENT_REPOSITORY, useExisting: PrismaCrmSegmentRepository },
    CrmContactFilterService,
    CrmAudienceService,
    ...CRM_CORE_PROVIDERS,
    ...CRM_AI_PROVIDERS,
    ...CRM_IMPORT_PROVIDERS,
    ...CRM_EXPORT_PROVIDERS,
    ...CRM_SEARCH_PROVIDERS,
    CRM_APPLICATION_PROVIDER,
  ],
  exports: [
    LEAD_BOARD_SIGNALS_PORT,
    CrmNoReplyReminderService,
    CrmMailboxOutreachService,
    CrmAudienceService,
    CrmFollowUpTriggerService,
    CrmOperationalReportService,
    CrmReviewedFollowUpService,
    CrmSharedCommunicationService,
    CrmJobAccessService,
    CrmApplication,
    CrmImportService,
    CrmImportRunnerService,
    CrmExportService,
    CrmExportRunnerService,
  ],
})
export class CrmModule {}
