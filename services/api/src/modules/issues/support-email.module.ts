import { Module } from "@nestjs/common";
import { HELPDESK_APP_ID } from "@corely/contracts";
import { EnvService } from "@corely/config";
import { DataModule } from "@corely/data";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { ResendAttachmentAdapter } from "../../shared/inbound-email/resend-attachment.adapter";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { TenantEntitlementService } from "../platform/public";
import { WorkspacesModule } from "../workspaces";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import {
  AuthorizeWorkspaceUseCase,
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../workspaces/public";
import { SupportEmailRouting } from "./application/support-email/support-email-routing";
import { SupportEmailInbox } from "./application/support-email/support-email-inbox";
import {
  SUPPORT_EMAIL_INBOX_STORE,
  SUPPORT_EMAIL_PROVIDER,
} from "./application/support-email/support-email-inbox.port";
import {
  SUPPORT_EMAIL_STORE,
  type SupportEmailStore,
} from "./application/support-email/support-email-store.port";
import { SupportEmailSettingsController } from "./http/support-email-settings.controller";
import { SupportEmailReviewController } from "./http/support-email-review.controller";
import { SupportEmailWebhookController } from "./http/support-email-webhook.controller";
import { PrismaSupportEmailStore } from "./infrastructure/support-email/prisma-support-email-store";
import { PrismaSupportEmailInbox } from "./infrastructure/support-email/prisma-support-email-inbox";
import { ResendSupportEmailProvider } from "./infrastructure/support-email/resend-support-email-provider";
import { IssuesModule } from "./issues.module";
import { NotificationsModule } from "../notifications/public";
import { CustomerSupportNotifications } from "./application/support-email/customer-support-notifications";
import { CustomerSupportNoticeController } from "./http/customer-support-notice.controller";
import { CustomerSupportReviews } from "./application/support-email/customer-support-reviews";
import { CustomerSupportAgent } from "./application/support-email/customer-support-agent";
import { CustomerSupportReviewController } from "./http/customer-support-review.controller";
import { CustomerSupportInsightsController } from "./http/customer-support-insights.controller";
import { CustomerSupportInsightsService } from "./application/support-email/customer-support-insights";
import { SupportEmailReplies } from "./application/support-email/support-email-replies";
import {
  SUPPORT_EMAIL_REPLY_PROVIDER,
  SUPPORT_EMAIL_REPLY_STORE,
} from "./application/support-email/support-email-reply.port";
import {
  SupportEmailDeliveryController,
  SupportEmailReplyController,
} from "./http/support-email-reply.controller";
import { PrismaSupportEmailReplyStore } from "./infrastructure/support-email/prisma-support-email-reply-store";
import { ResendSupportEmailReplyProvider } from "./infrastructure/support-email/resend-support-email-reply-provider";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    IssuesModule,
    NotificationsModule,
    KnowledgeModule,
  ],
  controllers: [
    CustomerSupportNoticeController,
    CustomerSupportInsightsController,
    SupportEmailSettingsController,
    SupportEmailWebhookController,
    SupportEmailReviewController,
    CustomerSupportReviewController,
    SupportEmailReplyController,
    SupportEmailDeliveryController,
  ],
  providers: [
    CustomerSupportNotifications,
    CustomerSupportInsightsService,
    { provide: SUPPORT_EMAIL_REPLY_STORE, useClass: PrismaSupportEmailReplyStore },
    { provide: SUPPORT_EMAIL_REPLY_PROVIDER, useClass: ResendSupportEmailReplyProvider },
    SupportEmailReplies,
    CustomerSupportReviews,
    CustomerSupportAgent,
    { provide: SUPPORT_EMAIL_STORE, useClass: PrismaSupportEmailStore },
    { provide: SUPPORT_EMAIL_INBOX_STORE, useClass: PrismaSupportEmailInbox },
    { provide: SUPPORT_EMAIL_PROVIDER, useClass: ResendSupportEmailProvider },
    ResendAttachmentAdapter,
    SupportEmailInbox,
    {
      provide: SupportEmailRouting,
      useFactory: (
        store: SupportEmailStore,
        unitOfWork: UnitOfWorkPort,
        audit: AuditPort,
        clock: ClockPort,
        env: EnvService,
        authorizeWorkspace: AuthorizeWorkspaceUseCase,
        entitlements: TenantEntitlementService,
        workspaces: Pick<WorkspaceRepositoryPort, "getWorkspaceById">
      ) =>
        new SupportEmailRouting({
          store,
          unitOfWork,
          audit,
          clock,
          available: Boolean(env.getValue("SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET")),
          excludedReplyAddresses: ({ tenantId, workspaceId }) =>
            tenantId === env.getValue("SUPPORT_EMAIL_OUTBOUND_TENANT_ID") &&
            workspaceId === env.getValue("SUPPORT_EMAIL_OUTBOUND_WORKSPACE_ID")
              ? [
                  env.getValue("SUPPORT_EMAIL_OUTBOUND_FROM"),
                  env.getValue("SUPPORT_EMAIL_OUTBOUND_REPLY_TO"),
                ].filter((address): address is string => Boolean(address))
              : [],
          authorizeAdmin: async (actor, tx) => {
            await authorizeWorkspace.execute({ ...actor, manage: true }, tx);
          },
          appEnabled: async (tenantId, tx) =>
            (await entitlements.getTenantEntitlement(tenantId, tx)).isAppEnabled(HELPDESK_APP_ID),
          activeWorkspace: async ({ tenantId, workspaceId }, tx) =>
            Boolean(await workspaces.getWorkspaceById(tenantId, workspaceId, tx)),
        }),
      inject: [
        SUPPORT_EMAIL_STORE,
        UNIT_OF_WORK,
        AUDIT_PORT,
        CLOCK_PORT_TOKEN,
        EnvService,
        AuthorizeWorkspaceUseCase,
        TenantEntitlementService,
        WORKSPACE_REPOSITORY_PORT,
      ],
    },
  ],
  exports: [
    SupportEmailRouting,
    SupportEmailInbox,
    SupportEmailReplies,
    CustomerSupportReviews,
    CustomerSupportNotifications,
  ],
})
export class SupportEmailModule {}
