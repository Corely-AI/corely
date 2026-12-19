import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  ConflictError,
  ExternalServiceError,
  ForbiddenError,
  ValidationError,
} from "@corely/kernel";
import {
  MailOAuthProviderSchema,
  mailOAuthCredentialId,
  type MailOAuthProvider,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import {
  accessTokenIsFresh,
  parseStoredMailOAuthTokens,
  serializeMailOAuthTokens,
  tokensFromGrant,
} from "../../domain/mail-oauth-credentials";
import type { IntegrationConnectionEntity } from "../../domain/integration-connection.entity";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";
import {
  MAIL_OAUTH_PROVIDER_PORT,
  MailOAuthGrantRevokedError,
  type MailOAuthProviderPort,
} from "../ports/mail-oauth.port";
import { IntegrationSecretsService } from "../../infrastructure/secrets/integration-secrets.service";
import { IntegrationProviderRegistryService } from "./integration-provider-registry.service";

export const MAIL_OAUTH_RECONNECT_REQUIRED = "Integrations:ReconnectRequired";

const LABEL: Record<MailOAuthProvider, string> = {
  google_gmail: "Gmail",
  microsoft_graph_mail: "Microsoft 365",
};

/**
 * Returns a usable access token for a Gmail / Microsoft 365 connection, refreshing it first when
 * it is about to expire. A refresh rewrites only the encrypted secret; the connection config (and
 * with it the mailbox policy's connection fingerprint) stays the same, so mailbox approval holds.
 * When the provider rejects the refresh token the connection is marked `invalid`.
 */
@Injectable()
export class MailOAuthTokenService {
  private readonly logger = new Logger(MailOAuthTokenService.name);

  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    @Inject(MAIL_OAUTH_PROVIDER_PORT) private readonly provider: MailOAuthProviderPort,
    private readonly secrets: IntegrationSecretsService,
    private readonly registry: IntegrationProviderRegistryService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async accessToken(connection: IntegrationConnectionEntity, secret: string | null) {
    const value = connection.toObject();
    const kind = MailOAuthProviderSchema.safeParse(value.kind);
    if (!kind.success) {
      throw new ValidationError("Connection does not use OAuth mail credentials", {
        kind: value.kind,
      });
    }
    const credentialId = mailOAuthCredentialId(value.config);
    const parsed = parseStoredMailOAuthTokens(secret);
    // Only tokens the sign-in flow stored for this connection's current credential are refreshed.
    // Generic routes can neither set the credential ID nor keep it when a secret is entered by
    // hand, so a hand-entered secret is never treated as a renewable grant, whatever its shape.
    const tokens = parsed && credentialId && parsed.credentialId === credentialId ? parsed : null;
    if (!tokens || !credentialId || !value.secretEncrypted) {
      // A token entered by hand: used as it is, never refreshed.
      return this.registry.getOauthAccessToken(secret ?? "");
    }
    if (accessTokenIsFresh(tokens, this.clock.now())) {
      return tokens.accessToken;
    }
    return this.refresh(
      kind.data,
      connection,
      value.secretEncrypted,
      credentialId,
      tokens.refreshToken
    );
  }

  private async refresh(
    kind: MailOAuthProvider,
    connection: IntegrationConnectionEntity,
    expectedSecretEncrypted: string,
    credentialId: string,
    refreshToken: string
  ): Promise<string> {
    const { id, tenantId } = connection.toObject();
    let grant;
    try {
      grant = await this.provider.refresh(kind, refreshToken);
    } catch (error) {
      if (error instanceof MailOAuthGrantRevokedError) {
        await this.repository.replaceCredentialsIfUnchanged({
          tenantId,
          id,
          expectedSecretEncrypted,
          status: "invalid",
        });
        this.logger.warn(`Mail OAuth consent rejected; connection ${id} marked invalid`);
        throw new ForbiddenError(
          `${LABEL[kind]} no longer accepts Corely's access. Reconnect the account in CRM Email Settings.`,
          { connectionId: id },
          MAIL_OAUTH_RECONNECT_REQUIRED
        );
      }
      throw new ExternalServiceError(
        `${LABEL[kind]} could not refresh access. Try again shortly.`,
        { connectionId: id },
        `ExternalService:${kind}`
      );
    }
    const now = this.clock.now();
    const next = tokensFromGrant(grant, now, credentialId, refreshToken);
    const swapped = await this.repository.replaceCredentialsIfUnchanged({
      tenantId,
      id,
      expectedSecretEncrypted,
      secretEncrypted: this.secrets.encrypt(serializeMailOAuthTokens(next)),
    });
    if (swapped) {
      return next.accessToken;
    }
    // Another request refreshed meanwhile: use what it stored, but only for the same sign-in.
    // A reconnect issues a new credential ID, which the caller's mailbox approval does not cover.
    const current = await this.repository.findById(tenantId, id);
    const stored = current?.toObject();
    const sameCredential = !!stored && mailOAuthCredentialId(stored.config) === credentialId;
    const currentTokens =
      sameCredential && stored?.status === "active" && stored.secretEncrypted
        ? parseStoredMailOAuthTokens(this.secrets.decrypt(stored.secretEncrypted))
        : null;
    if (
      currentTokens &&
      currentTokens.credentialId === credentialId &&
      accessTokenIsFresh(currentTokens, now)
    ) {
      return currentTokens.accessToken;
    }
    throw new ConflictError("The mail connection changed during the request; try again", {
      connectionId: id,
    });
  }
}
