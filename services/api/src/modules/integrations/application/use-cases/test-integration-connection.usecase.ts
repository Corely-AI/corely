import { Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  NoopLogger,
  RequireTenant,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ok,
  ValidationError,
  NotFoundError,
} from "@corely/kernel";
import type {
  TestIntegrationConnectionInput,
  TestIntegrationConnectionOutput,
} from "@corely/contracts";
import { IntegrationConnectionResolverService } from "../services/integration-connection-resolver.service";
import { IntegrationProviderRegistryService } from "../services/integration-provider-registry.service";
import { PlatformMailCredentialsService } from "../../infrastructure/providers/platform-mail-credentials.service";
import { usesPlatformMailCredentials } from "@corely/contracts";

@RequireTenant()
@Injectable()
export class TestIntegrationConnectionUseCase extends BaseUseCase<
  TestIntegrationConnectionInput,
  TestIntegrationConnectionOutput
> {
  constructor(
    private readonly resolver: IntegrationConnectionResolverService,
    private readonly providers: IntegrationProviderRegistryService,
    private readonly platformMail: PlatformMailCredentialsService
  ) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(
    input: TestIntegrationConnectionInput,
    ctx: UseCaseContext
  ): Promise<Result<TestIntegrationConnectionOutput, UseCaseError>> {
    const descriptor = await this.resolver.describeById(ctx.tenantId!, input.id);
    if (!ctx.workspaceId || descriptor.toObject().workspaceId !== ctx.workspaceId) {
      throw new NotFoundError("Integration connection not found");
    }
    const resolved = await this.resolver.resolveById(ctx.tenantId!, input.id);
    const { connection, secret } = resolved;
    const kind = connection.toObject().kind;

    if (kind === "sumup" || kind === "adyen") {
      if (!secret) {
        throw new ValidationError("Connection secret is required");
      }
      this.providers.getCashlessClient(connection, secret);
      return ok({ ok: true });
    }

    if (kind === "microsoft_graph_mail" || kind === "google_gmail") {
      if (!secret) {
        throw new ValidationError("Connection secret is required");
      }
      this.providers.getMailClient(connection);
      this.providers.getOauthAccessToken(secret);
      return ok({ ok: true });
    }

    if (kind === "resend" && usesPlatformMailCredentials(connection.toObject().config)) {
      this.providers.getMailClient(connection);
      this.platformMail.apiKey(ctx.tenantId!);
      return ok({ ok: true });
    }

    if (kind === "resend") {
      if (!secret) {
        throw new ValidationError("Connection secret is required");
      }
      this.providers.getMailClient(connection);
      this.providers.getApiKey(secret);
      return ok({ ok: true });
    }

    return ok({
      ok: false,
      code: "Integrations:ProviderUnsupported",
      detail: "Unsupported provider",
    });
  }
}
