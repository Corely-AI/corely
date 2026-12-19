import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { AUDIT_PORT, UNIT_OF_WORK, type AuditPort, type UnitOfWorkPort } from "@corely/kernel";
import {
  MAIL_OAUTH_CONFIG,
  mailOAuthAccountAddress,
  type MailOAuthProvider,
  type MailOAuthResult,
} from "@corely/contracts";
import { GetEffectivePermissionsUseCase } from "../../../identity/public";
import {
  computeEffectivePermissionSet,
  hasPermission,
} from "../../../../shared/permissions/effective-permissions";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { IntegrationConnectionEntity } from "../../domain/integration-connection.entity";
import {
  missingMailScopes,
  serializeMailOAuthTokens,
  tokensFromGrant,
  type MailOAuthTokenGrant,
} from "../../domain/mail-oauth-credentials";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";
import {
  MAIL_OAUTH_PROVIDER_PORT,
  MAIL_OAUTH_STATE_PORT,
  MailOAuthStateError,
  type MailOAuthProviderPort,
  type MailOAuthStatePayload,
  type MailOAuthStatePort,
} from "../ports/mail-oauth.port";
import { IntegrationSecretsService } from "../../infrastructure/secrets/integration-secrets.service";

export interface CompleteMailOAuthInput {
  kind: MailOAuthProvider;
  state?: string;
  code?: string;
  /** `error` query parameter the provider sends when consent was not given. */
  error?: string;
}

export interface CompleteMailOAuthOutput {
  result: MailOAuthResult;
  connectionId?: string;
}

const MANAGE_PERMISSION = "settings.integrations.manage";

/**
 * Handles the provider redirect. The request carries no session: tenant, workspace and user come
 * only from the sealed state, and the user's permission to manage connections is checked again
 * before anything is stored. Expected failures return a result code; nothing here throws them.
 */
@Injectable()
export class CompleteMailOAuthUseCase {
  private readonly logger = new Logger(CompleteMailOAuthUseCase.name);

  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    @Inject(MAIL_OAUTH_PROVIDER_PORT) private readonly provider: MailOAuthProviderPort,
    @Inject(MAIL_OAUTH_STATE_PORT) private readonly state: MailOAuthStatePort,
    private readonly secrets: IntegrationSecretsService,
    private readonly permissions: GetEffectivePermissionsUseCase,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async execute(input: CompleteMailOAuthInput): Promise<CompleteMailOAuthOutput> {
    let flow: MailOAuthStatePayload;
    try {
      flow = this.state.open(input.state ?? "", input.kind, this.clock.now());
    } catch (error) {
      if (error instanceof MailOAuthStateError) {
        return { result: "expired" };
      }
      throw error;
    }
    if (input.error) {
      return { result: input.error === "access_denied" ? "denied" : "failed" };
    }
    if (!input.code || input.code.length > 4096) {
      return { result: "failed" };
    }
    if (!(await this.mayManage(flow))) {
      return { result: "forbidden" };
    }

    let grant: MailOAuthTokenGrant;
    let address: string;
    try {
      grant = await this.provider.exchangeCode(input.kind, {
        code: input.code,
        codeVerifier: flow.codeVerifier,
      });
      if (missingMailScopes(input.kind, grant.scopes).length > 0) {
        return { result: "missing_scope" };
      }
      if (!grant.refreshToken) {
        this.logger.warn(`${input.kind} returned no refresh token; offline access was not granted`);
        return { result: "failed" };
      }
      address = await this.provider.accountAddress(input.kind, grant.accessToken);
    } catch (error) {
      this.logger.warn(
        `${input.kind} sign-in could not be completed: ${error instanceof Error ? error.name : "error"}`
      );
      return { result: "failed" };
    }

    const target = await this.target(flow, address);
    if (target === "not_found") {
      return { result: "forbidden" };
    }
    if (target === "mismatch") {
      return { result: "account_mismatch" };
    }

    const now = this.clock.now();
    const secretEncrypted = this.secrets.encrypt(
      serializeMailOAuthTokens(tokensFromGrant(grant, now))
    );
    const config: Record<string, unknown> = {
      ...(target?.toObject().config ?? {}),
      [MAIL_OAUTH_CONFIG.accountAddress]: address,
      // A new sign-in is a new credential: mailbox owners review access again.
      [MAIL_OAUTH_CONFIG.credentialId]: randomUUID(),
      [MAIL_OAUTH_CONFIG.connectedAt]: now.toISOString(),
      [MAIL_OAUTH_CONFIG.scopes]: grant.scopes,
    };
    const connection =
      target ??
      new IntegrationConnectionEntity({
        id: randomUUID(),
        tenantId: flow.tenantId,
        workspaceId: flow.workspaceId,
        kind: input.kind,
        authMethod: "oauth2",
        status: "active",
        displayName: address.slice(0, 120),
        config,
        secretEncrypted,
        createdAt: now,
        updatedAt: now,
      });
    if (target) {
      connection.update({ status: "active", config, secretEncrypted });
    }

    await this.uow.withinTransaction(async (tx) => {
      if (target) {
        await this.repository.update(connection, tx);
      } else {
        await this.repository.create(connection, tx);
      }
      await this.audit.log(
        {
          tenantId: flow.tenantId,
          userId: flow.userId,
          action: "integrations.mail_oauth.connected",
          entityType: "integration.connection",
          entityId: connection.toObject().id,
          metadata: {
            workspaceId: flow.workspaceId,
            kind: input.kind,
            accountAddress: address,
            reconnected: !!target,
          },
        },
        tx
      );
    });
    return { result: "connected", connectionId: connection.toObject().id };
  }

  private async mayManage(flow: MailOAuthStatePayload): Promise<boolean> {
    try {
      const { permissions } = await this.permissions.execute({
        tenantId: flow.tenantId,
        workspaceId: flow.workspaceId,
        userId: flow.userId,
      });
      const effective = computeEffectivePermissionSet([
        ...(permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
        ...permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
        ...permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
      ]);
      return hasPermission(effective, MANAGE_PERMISSION);
    } catch {
      // Workspace membership or account no longer current.
      return false;
    }
  }

  /** The connection to update: the one being reconnected, else one for the same account. */
  private async target(
    flow: MailOAuthStatePayload,
    address: string
  ): Promise<IntegrationConnectionEntity | null | "not_found" | "mismatch"> {
    if (flow.connectionId) {
      const connection = await this.repository.findById(flow.tenantId, flow.connectionId);
      const value = connection?.toObject();
      if (!connection || value?.workspaceId !== flow.workspaceId || value.kind !== flow.kind) {
        return "not_found";
      }
      const previous = mailOAuthAccountAddress(value.config);
      return previous && previous.toLowerCase() !== address ? "mismatch" : connection;
    }
    const rows = await this.repository.list(flow.tenantId, {
      workspaceId: flow.workspaceId,
      kind: flow.kind,
    });
    return (
      rows.find(
        (row) => mailOAuthAccountAddress(row.toObject().config)?.toLowerCase() === address
      ) ?? null
    );
  }
}
