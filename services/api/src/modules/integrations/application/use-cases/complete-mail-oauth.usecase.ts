import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { AUDIT_PORT, UNIT_OF_WORK, type AuditPort, type UnitOfWorkPort } from "@corely/kernel";
import {
  MAIL_OAUTH_CONFIG,
  mailOAuthAccountAddress,
  type CompleteMailOAuthInput,
  type MailOAuthProvider,
  type MailOAuthResult,
} from "@corely/contracts";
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

export interface MailOAuthCallbackInput {
  kind: MailOAuthProvider;
  state?: string;
  code?: string;
  /** `error` query parameter the provider sends when consent was not given. */
  error?: string;
}

/** Either a final result, or a sealed ticket the browser hands to the complete route. */
export type MailOAuthCallbackOutput = { result: MailOAuthResult } | { ticket: string };

export type CompleteMailOAuthCommand = CompleteMailOAuthInput & { kind: MailOAuthProvider };

/** The signed-in caller of the complete route (authenticated, with permission to manage). */
export interface CompleteMailOAuthCaller {
  tenantId?: string;
  workspaceId?: string | null;
  userId?: string;
}

export interface CompleteMailOAuthResult {
  result: MailOAuthResult;
  connectionId?: string;
}

class ConnectionChangedError extends Error {}

/**
 * Finishes connecting a Gmail / Microsoft 365 account in two steps:
 *
 * 1. `callback` handles the provider redirect. It carries no session, so it only checks the sealed
 *    state and seals the authorization code into a short-lived ticket for the browser.
 * 2. `complete` runs on the Backoffice's authenticated request. It exchanges the code only when the
 *    caller is the user who started the flow, in the same tenant and workspace, from the same
 *    browser (it presents the value whose hash the state carries). A consent link forwarded to
 *    someone else therefore cannot store their mailbox in the starter's workspace.
 *
 * Expected failures return a result code; nothing here throws them.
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
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  callback(input: MailOAuthCallbackInput): MailOAuthCallbackOutput {
    const now = this.clock.now();
    const state = input.state ?? "";
    try {
      this.state.open(state, input.kind, now);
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
    return { ticket: this.state.sealTicket({ state, code: input.code }, input.kind, now) };
  }

  async complete(
    input: CompleteMailOAuthCommand,
    caller: CompleteMailOAuthCaller
  ): Promise<CompleteMailOAuthResult> {
    let flow: MailOAuthStatePayload;
    let code: string;
    try {
      const now = this.clock.now();
      const ticket = this.state.openTicket(input.ticket, input.kind, now);
      flow = this.state.open(ticket.state, input.kind, now);
      code = ticket.code;
    } catch (error) {
      if (error instanceof MailOAuthStateError) {
        return { result: "expired" };
      }
      throw error;
    }
    if (!this.sameSession(flow, input, caller)) {
      return { result: "session_mismatch" };
    }

    let grant: MailOAuthTokenGrant;
    let address: string;
    try {
      grant = await this.provider.exchangeCode(input.kind, {
        code,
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
    if (target && this.retiredBy(target, flow)) {
      // The account was disconnected after this sign-in started: the disconnect stands.
      return { result: "expired" };
    }

    const now = this.clock.now();
    // A new sign-in is a new credential: mailbox owners review access again.
    const credentialId = randomUUID();
    const secretEncrypted = this.secrets.encrypt(
      serializeMailOAuthTokens(tokensFromGrant(grant, now, credentialId))
    );
    const previous = Object.fromEntries(
      Object.entries(target?.toObject().config ?? {}).filter(
        ([key]) => key !== MAIL_OAUTH_CONFIG.disconnectedAt
      )
    );
    const config: Record<string, unknown> = {
      ...previous,
      [MAIL_OAUTH_CONFIG.accountAddress]: address,
      [MAIL_OAUTH_CONFIG.credentialId]: credentialId,
      [MAIL_OAUTH_CONFIG.connectedAt]: now.toISOString(),
      [MAIL_OAUTH_CONFIG.scopes]: grant.scopes,
    };
    // The row as read, before this sign-in changes it: the write applies only over it.
    const read = target?.toObject();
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

    try {
      await this.uow.withinTransaction(async (tx) => {
        if (target && read) {
          // Only over the row read above: a disconnect or edit committed meanwhile wins.
          if (!(await this.repository.updateIfUnchanged(connection, read, tx))) {
            throw new ConnectionChangedError();
          }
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
    } catch (error) {
      if (error instanceof ConnectionChangedError) {
        return { result: "failed" };
      }
      throw error;
    }
    return { result: "connected", connectionId: connection.toObject().id };
  }

  private sameSession(
    flow: MailOAuthStatePayload,
    input: CompleteMailOAuthCommand,
    caller: CompleteMailOAuthCaller
  ): boolean {
    if (
      caller.tenantId !== flow.tenantId ||
      caller.userId !== flow.userId ||
      caller.workspaceId !== flow.workspaceId ||
      input.workspaceId !== flow.workspaceId
    ) {
      return false;
    }
    const presented = createHash("sha256").update(input.browserProof).digest();
    const expected = Buffer.from(flow.browserBinding, "base64url");
    return expected.length === presented.length && timingSafeEqual(presented, expected);
  }

  private retiredBy(target: IntegrationConnectionEntity, flow: MailOAuthStatePayload): boolean {
    const value = target.toObject().config[MAIL_OAUTH_CONFIG.disconnectedAt];
    const disconnectedAt = typeof value === "string" ? Date.parse(value) : Number.NaN;
    return Number.isFinite(disconnectedAt) && disconnectedAt >= flow.issuedAt;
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
