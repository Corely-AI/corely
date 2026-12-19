import { Inject, Injectable } from "@nestjs/common";
import {
  AUDIT_PORT,
  BaseUseCase,
  ForbiddenError,
  NoopLogger,
  NotFoundError,
  RequireTenant,
  UNIT_OF_WORK,
  ok,
  type AuditPort,
  type Result,
  type UnitOfWorkPort,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import {
  MAIL_OAUTH_CONFIG,
  MailOAuthProviderSchema,
  withoutMailOAuthCredential,
  type DisconnectMailOAuthOutput,
} from "@corely/contracts";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";

/**
 * Disconnects a Gmail / Microsoft 365 account: deletes the stored tokens, disables the connection
 * and drops its credential ID, so CRM mailboxes on it stop sending and syncing until the account
 * is connected again and their owners review access. The account address stays for display.
 * The write is unconditional on purpose: erasure wins over any concurrent refresh or edit, and
 * those writers compare versions, so they cannot bring the tokens back afterwards.
 */
@RequireTenant()
@Injectable()
export class DisconnectMailOAuthUseCase extends BaseUseCase<
  { connectionId: string },
  DisconnectMailOAuthOutput
> {
  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort
  ) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(
    input: { connectionId: string },
    ctx: UseCaseContext
  ): Promise<Result<DisconnectMailOAuthOutput, UseCaseError>> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("Select the current workspace before disconnecting an account");
    }
    const connection = await this.repository.findById(tenantId, input.connectionId);
    const value = connection?.toObject();
    if (
      !connection ||
      !value ||
      value.workspaceId !== workspaceId ||
      !MailOAuthProviderSchema.safeParse(value.kind).success
    ) {
      throw new NotFoundError("Integration connection not found", {
        connectionId: input.connectionId,
      });
    }
    connection.update({
      status: "disabled",
      config: {
        ...withoutMailOAuthCredential(value.config),
        // Sign-ins started before now (for example a reconnect already in progress) are refused.
        [MAIL_OAUTH_CONFIG.disconnectedAt]: new Date().toISOString(),
      },
      secretEncrypted: null,
    });
    await this.unitOfWork.withinTransaction(async (tx) => {
      await this.repository.update(connection, tx);
      await this.audit.log(
        {
          tenantId,
          userId,
          action: "integrations.mail_oauth.disconnected",
          entityType: "integration.connection",
          entityId: value.id,
          metadata: { workspaceId: value.workspaceId, kind: value.kind },
        },
        tx
      );
    });
    return ok({ connection: connection.toDto() });
  }
}
