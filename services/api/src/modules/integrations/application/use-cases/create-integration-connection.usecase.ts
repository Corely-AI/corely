import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  NoopLogger,
  ForbiddenError,
  RequireTenant,
  ValidationError,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ok,
} from "@corely/kernel";
import {
  withServerMailOAuthConfig,
  type CreateIntegrationConnectionInput,
  type CreateIntegrationConnectionOutput,
} from "@corely/contracts";
import { IntegrationConnectionEntity } from "../../domain/integration-connection.entity";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";
import { IntegrationSecretsService } from "../../infrastructure/secrets/integration-secrets.service";
import { PlatformMailCredentialsService } from "../../infrastructure/providers/platform-mail-credentials.service";

/**
 * Kinds written only through their owning module's use case (with that module's permissions and
 * audit). Clockify connections belong to Time sources.
 */
export const OWNED_KINDS: ReadonlySet<string> = new Set(["clockify", "google_sheets"]);

@RequireTenant()
@Injectable()
export class CreateIntegrationConnectionUseCase extends BaseUseCase<
  CreateIntegrationConnectionInput,
  CreateIntegrationConnectionOutput
> {
  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    private readonly secrets: IntegrationSecretsService,
    private readonly platformMail: PlatformMailCredentialsService
  ) {
    super({ logger: new NoopLogger() });
  }

  protected validate(input: CreateIntegrationConnectionInput): CreateIntegrationConnectionInput {
    if (!input.workspaceId) {
      throw new ValidationError("workspaceId is required");
    }
    if (OWNED_KINDS.has(input.kind)) {
      throw new ValidationError("This connection is managed by its owning app");
    }
    return input;
  }

  protected async handle(
    input: CreateIntegrationConnectionInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateIntegrationConnectionOutput, UseCaseError>> {
    if (!ctx.workspaceId || input.workspaceId !== ctx.workspaceId) {
      throw new ForbiddenError("Select the current workspace before configuring a connection");
    }
    // Sign-in keys (account address, credential ID) are written only by the sign-in flow.
    const config = withServerMailOAuthConfig(input.config, {});
    this.platformMail.assertConnection({
      tenantId: ctx.tenantId!,
      kind: input.kind,
      config,
      secret: input.secret,
    });
    const connection = new IntegrationConnectionEntity({
      id: randomUUID(),
      tenantId: ctx.tenantId!,
      workspaceId: input.workspaceId,
      kind: input.kind,
      authMethod: input.authMethod,
      status: "active",
      displayName: input.displayName ?? null,
      config,
      secretEncrypted: input.secret ? this.secrets.encrypt(input.secret) : null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await this.repository.create(connection);

    return ok({
      connection: connection.toDto(),
    });
  }
}
