import { Inject, Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  ForbiddenError,
  NoopLogger,
  NotFoundError,
  RequireTenant,
  ValidationError,
  ok,
  type Result,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import {
  mailOAuthAccountAddress,
  type MailOAuthProvider,
  type StartMailOAuthInput,
  type StartMailOAuthOutput,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";
import {
  MAIL_OAUTH_PROVIDER_PORT,
  MAIL_OAUTH_STATE_PORT,
  type MailOAuthProviderPort,
  type MailOAuthStatePort,
} from "../ports/mail-oauth.port";

export type StartMailOAuthCommand = StartMailOAuthInput & { kind: MailOAuthProvider };

/**
 * Builds the provider consent URL for connecting a Gmail / Microsoft 365 account. The sealed
 * state binds the flow to the caller's tenant, workspace, user and browser and carries the PKCE
 * verifier.
 */
@RequireTenant()
@Injectable()
export class StartMailOAuthUseCase extends BaseUseCase<
  StartMailOAuthCommand,
  StartMailOAuthOutput
> {
  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    @Inject(MAIL_OAUTH_PROVIDER_PORT) private readonly provider: MailOAuthProviderPort,
    @Inject(MAIL_OAUTH_STATE_PORT) private readonly state: MailOAuthStatePort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(
    input: StartMailOAuthCommand,
    ctx: UseCaseContext
  ): Promise<Result<StartMailOAuthOutput, UseCaseError>> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || input.workspaceId !== workspaceId || !userId) {
      throw new ForbiddenError("Select the current workspace before connecting an account");
    }
    if (!this.provider.isConfigured(input.kind)) {
      throw new ValidationError(
        "Signing in with this provider is not configured on this server",
        { kind: input.kind },
        "Integrations:ProviderUnsupported"
      );
    }
    let loginHint: string | undefined;
    if (input.connectionId) {
      const connection = await this.repository.findById(tenantId, input.connectionId);
      const value = connection?.toObject();
      if (!value || value.workspaceId !== workspaceId || value.kind !== input.kind) {
        throw new NotFoundError("Integration connection not found", {
          connectionId: input.connectionId,
        });
      }
      loginHint = mailOAuthAccountAddress(value.config) ?? undefined;
    }
    const issued = this.state.issue(
      {
        kind: input.kind,
        tenantId,
        workspaceId,
        userId,
        connectionId: input.connectionId ?? null,
        browserBinding: input.browserBinding,
      },
      this.clock.now()
    );
    return ok({
      authorizationUrl: this.provider.authorizationUrl(input.kind, {
        state: issued.state,
        codeChallenge: issued.codeChallenge,
        loginHint,
      }),
    });
  }
}
