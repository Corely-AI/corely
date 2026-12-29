import { Module, forwardRef } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PosModule } from "../pos";
import { IntegrationsApplication } from "./application/integrations.application";
import { IntegrationsConnectionsController } from "./adapters/http/integrations-connections.controller";
import { IntegrationsOauthController } from "./adapters/http/integrations-oauth.controller";
import { IntegrationsWebhooksController } from "./adapters/http/integrations-webhooks.controller";
import { IntegrationsPlatformMailController } from "./adapters/http/integrations-platform-mail.controller";
import { CreateIntegrationConnectionUseCase } from "./application/use-cases/create-integration-connection.usecase";
import { ListIntegrationConnectionsUseCase } from "./application/use-cases/list-integration-connections.usecase";
import { UpdateIntegrationConnectionUseCase } from "./application/use-cases/update-integration-connection.usecase";
import { TestIntegrationConnectionUseCase } from "./application/use-cases/test-integration-connection.usecase";
import { PrismaIntegrationConnectionRepositoryAdapter } from "./infrastructure/prisma/prisma-integration-connection-repository.adapter";
import { INTEGRATION_CONNECTION_REPOSITORY_PORT } from "./application/ports/integration-connection-repository.port";
import { IntegrationSecretsService } from "./infrastructure/secrets/integration-secrets.service";
import { IntegrationConnectionResolverService } from "./application/services/integration-connection-resolver.service";
import { IntegrationProviderRegistryService } from "./application/services/integration-provider-registry.service";
import { IntegrationsCashlessGatewayService } from "./infrastructure/providers/integrations-cashless-gateway.service";
import { IntegrationsEmailProviderService } from "./infrastructure/providers/integrations-email-provider.service";
import { WorkspaceIntegrationConnections } from "./application/services/workspace-integration-connections.service";
import { PlatformMailCredentialsService } from "./infrastructure/providers/platform-mail-credentials.service";
import { MailOAuthTokenService } from "./application/services/mail-oauth-token.service";
import { StartMailOAuthUseCase } from "./application/use-cases/start-mail-oauth.usecase";
import { CompleteMailOAuthUseCase } from "./application/use-cases/complete-mail-oauth.usecase";
import { DisconnectMailOAuthUseCase } from "./application/use-cases/disconnect-mail-oauth.usecase";
import {
  MAIL_OAUTH_PROVIDER_PORT,
  MAIL_OAUTH_STATE_PORT,
} from "./application/ports/mail-oauth.port";
import { HttpMailOAuthProviderAdapter } from "./infrastructure/oauth/http-mail-oauth-provider.adapter";
import { MailOAuthStateCodec } from "./infrastructure/oauth/mail-oauth-state.codec";
import { GoogleSheetsConnection } from "./infrastructure/oauth/google-sheets-connection";
import { GoogleCalendarConnection } from "./infrastructure/oauth/google-calendar-connection";
import { GoogleCalendarMeetings } from "./infrastructure/providers/google-calendar-meetings";
import { GoogleCalendarCallbackController } from "./adapters/http/google-calendar-callback.controller";

@Module({
  imports: [DataModule, KernelModule, IdentityModule, forwardRef(() => PosModule)],
  controllers: [
    IntegrationsConnectionsController,
    IntegrationsOauthController,
    IntegrationsWebhooksController,
    IntegrationsPlatformMailController,
    GoogleCalendarCallbackController,
  ],
  providers: [
    PrismaIntegrationConnectionRepositoryAdapter,
    {
      provide: INTEGRATION_CONNECTION_REPOSITORY_PORT,
      useExisting: PrismaIntegrationConnectionRepositoryAdapter,
    },
    IntegrationSecretsService,
    GoogleSheetsConnection,
    GoogleCalendarConnection,
    GoogleCalendarMeetings,
    IntegrationConnectionResolverService,
    IntegrationProviderRegistryService,
    IntegrationsCashlessGatewayService,
    IntegrationsEmailProviderService,
    PlatformMailCredentialsService,
    HttpMailOAuthProviderAdapter,
    { provide: MAIL_OAUTH_PROVIDER_PORT, useExisting: HttpMailOAuthProviderAdapter },
    MailOAuthStateCodec,
    { provide: MAIL_OAUTH_STATE_PORT, useExisting: MailOAuthStateCodec },
    MailOAuthTokenService,
    StartMailOAuthUseCase,
    CompleteMailOAuthUseCase,
    DisconnectMailOAuthUseCase,
    WorkspaceIntegrationConnections,
    CreateIntegrationConnectionUseCase,
    ListIntegrationConnectionsUseCase,
    UpdateIntegrationConnectionUseCase,
    TestIntegrationConnectionUseCase,
    {
      provide: IntegrationsApplication,
      useFactory: (
        createConnection: CreateIntegrationConnectionUseCase,
        listConnections: ListIntegrationConnectionsUseCase,
        updateConnection: UpdateIntegrationConnectionUseCase,
        testConnection: TestIntegrationConnectionUseCase
      ) =>
        new IntegrationsApplication(
          createConnection,
          listConnections,
          updateConnection,
          testConnection
        ),
      inject: [
        CreateIntegrationConnectionUseCase,
        ListIntegrationConnectionsUseCase,
        UpdateIntegrationConnectionUseCase,
        TestIntegrationConnectionUseCase,
      ],
    },
  ],
  exports: [
    GoogleSheetsConnection,
    GoogleCalendarConnection,
    GoogleCalendarMeetings,
    IntegrationsCashlessGatewayService,
    IntegrationsEmailProviderService,
    IntegrationConnectionResolverService,
    IntegrationProviderRegistryService,
    INTEGRATION_CONNECTION_REPOSITORY_PORT,
    WorkspaceIntegrationConnections,
  ],
})
export class IntegrationsModule {}
