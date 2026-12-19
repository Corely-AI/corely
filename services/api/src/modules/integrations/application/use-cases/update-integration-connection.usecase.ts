import { Inject, Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  ConflictError,
  NoopLogger,
  NotFoundError,
  RequireTenant,
  ValidationError,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ok,
} from "@corely/kernel";
import type {
  UpdateIntegrationConnectionInput,
  UpdateIntegrationConnectionOutput,
} from "@corely/contracts";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";
import { IntegrationSecretsService } from "../../infrastructure/secrets/integration-secrets.service";
import { OWNED_KINDS } from "./create-integration-connection.usecase";
import { PlatformMailCredentialsService } from "../../infrastructure/providers/platform-mail-credentials.service";
import {
  mailOAuthCredentialId,
  usesPlatformMailCredentials,
  withServerMailOAuthConfig,
  withoutMailOAuthCredential,
} from "@corely/contracts";

@RequireTenant()
@Injectable()
export class UpdateIntegrationConnectionUseCase extends BaseUseCase<
  UpdateIntegrationConnectionInput,
  UpdateIntegrationConnectionOutput
> {
  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    private readonly secrets: IntegrationSecretsService,
    private readonly platformMail: PlatformMailCredentialsService
  ) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(
    input: UpdateIntegrationConnectionInput,
    ctx: UseCaseContext
  ): Promise<Result<UpdateIntegrationConnectionOutput, UseCaseError>> {
    const connection = await this.repository.findById(ctx.tenantId!, input.id);
    if (!connection || !ctx.workspaceId || connection.toObject().workspaceId !== ctx.workspaceId) {
      throw new NotFoundError("Integration connection not found", { id: input.id });
    }
    if (OWNED_KINDS.has(connection.toObject().kind)) {
      throw new ValidationError("This connection is managed by its owning app");
    }

    const current = connection.toObject();
    // The signed-in account and its credential ID belong to the sign-in flow, not to this route.
    let config = input.config
      ? withServerMailOAuthConfig(input.config, current.config)
      : current.config;
    if (input.secret && mailOAuthCredentialId(config)) {
      // A secret entered by hand is no longer the signed-in credential: drop its ID so the
      // connection fingerprint changes and CRM mailbox owners review access again.
      config = withoutMailOAuthCredential(config);
    }
    this.platformMail.assertConnection({
      tenantId: ctx.tenantId!,
      kind: current.kind,
      config,
      secret: input.secret,
    });
    // Switching to Corely's email configuration drops the tenant's own stored key.
    const platform = usesPlatformMailCredentials(config);
    connection.update({
      displayName: input.displayName,
      status: input.status,
      config: config !== current.config ? config : undefined,
      secretEncrypted: platform
        ? null
        : input.secret
          ? this.secrets.encrypt(input.secret)
          : undefined,
    });

    // Writes only the version read above: never undoes a concurrent token refresh, disconnect or
    // sign-in with this older snapshot.
    if (!(await this.repository.updateIfUnchanged(connection, current.updatedAt))) {
      throw new ConflictError("The connection changed meanwhile; reload it and try again", {
        id: input.id,
      });
    }

    return ok({
      connection: connection.toDto(),
    });
  }
}
