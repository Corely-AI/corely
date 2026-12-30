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
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { TenantEntitlementService } from "../platform/public";
import { WorkspacesModule } from "../workspaces";
import {
  AuthorizeWorkspaceUseCase,
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../workspaces/public";
import { SupportEmailRouting } from "./application/support-email/support-email-routing";
import {
  SUPPORT_EMAIL_STORE,
  type SupportEmailStore,
} from "./application/support-email/support-email-store.port";
import { SupportEmailSettingsController } from "./http/support-email-settings.controller";
import { SupportEmailWebhookController } from "./http/support-email-webhook.controller";
import { PrismaSupportEmailStore } from "./infrastructure/support-email/prisma-support-email-store";

@Module({
  imports: [DataModule, KernelModule, IdentityModule, PlatformModule, WorkspacesModule],
  controllers: [SupportEmailSettingsController, SupportEmailWebhookController],
  providers: [
    { provide: SUPPORT_EMAIL_STORE, useClass: PrismaSupportEmailStore },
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
  exports: [SupportEmailRouting],
})
export class SupportEmailModule {}
