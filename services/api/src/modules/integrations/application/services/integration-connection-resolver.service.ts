import { Inject, Injectable } from "@nestjs/common";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { ConflictError, NotFoundError } from "@corely/kernel";
import type { IntegrationKind } from "@corely/contracts";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";
import { IntegrationSecretsService } from "../../infrastructure/secrets/integration-secrets.service";
import { PlatformMailCredentialsService } from "../../infrastructure/providers/platform-mail-credentials.service";
import { mailOAuthCredentialId, usesPlatformMailCredentials } from "@corely/contracts";
import { mailConnectionReadsInbox } from "../../domain/mail-oauth-credentials";
import type { IntegrationConnectionEntity } from "../../domain/integration-connection.entity";

export interface ResolvedIntegrationConnection {
  connection: IntegrationConnectionEntity;
  secret: string | null;
}

@Injectable()
export class IntegrationConnectionResolverService {
  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    private readonly secrets: IntegrationSecretsService,
    private readonly platformMail: PlatformMailCredentialsService
  ) {}

  async resolveResendWebhookTenant(recipients: readonly string[]): Promise<string | null> {
    if (!recipients.length || recipients.length > 100) {
      return null;
    }
    const matches = await this.repository.findResendRecipientTenants([
      ...new Set(recipients.map((value) => value.trim().toLowerCase())),
    ]);
    return matches.length === 1 ? matches[0] : null;
  }
  /**
   * Version of a connection that CRM mailbox approval is bound to. Any change to status, config
   * or stored secret changes it, so owners review access again.
   *
   * Exception: a Gmail / Microsoft 365 connection made by signing in stores a credential ID in
   * its config. Its secret holds access tokens that are refreshed automatically, so the secret is
   * left out and the credential ID stands for it: a refresh keeps the fingerprint, while signing
   * in again, disconnecting, or the provider revoking consent (status `invalid`) changes it.
   */
  fingerprint(entity: IntegrationConnectionEntity) {
    const value = entity.toObject();
    const oauthCredential = mailOAuthCredentialId(value.config);
    return stableDigest({
      id: value.id,
      workspaceId: value.workspaceId,
      kind: value.kind,
      status: value.status,
      ...(oauthCredential ? { hasSecret: !!value.secretEncrypted } : {}),
      ...(oauthCredential ? {} : { secretEncrypted: value.secretEncrypted }),
      config: value.config,
    });
  }
  /**
   * Whether the connection can authenticate: it stores its own secret, or it is a Resend
   * connection of the Corely tenant that uses Corely's email configuration.
   */
  hasUsableCredentials(entity: IntegrationConnectionEntity): boolean {
    const value = entity.toObject();
    if (usesPlatformMailCredentials(value.config)) {
      return value.kind === "resend" && this.platformMail.allows(value.tenantId);
    }
    return !!value.secretEncrypted;
  }
  /** Whether Corely may read received mail through this connection; false means it only sends. */
  readsInbox(entity: IntegrationConnectionEntity): boolean {
    const { kind, config } = entity.toObject();
    return mailConnectionReadsInbox(kind, config);
  }
  async describeById(tenantId: string, connectionId: string): Promise<IntegrationConnectionEntity> {
    const connection = await this.repository.findById(tenantId, connectionId);
    if (!connection) {
      throw new NotFoundError("Integration connection not found", { connectionId });
    }
    return connection;
  }

  async resolveById(
    tenantId: string,
    connectionId: string
  ): Promise<ResolvedIntegrationConnection> {
    const connection = await this.describeById(tenantId, connectionId);

    return {
      connection,
      secret: this.decrypt(connection),
    };
  }

  async resolveActiveByKind(
    tenantId: string,
    workspaceId: string,
    kind: IntegrationKind
  ): Promise<ResolvedIntegrationConnection> {
    const connection = await this.repository.findActiveByKind(tenantId, workspaceId, kind);
    if (!connection) {
      throw new NotFoundError("Active integration connection not found", {
        workspaceId,
        kind,
      });
    }

    const secret = this.decrypt(connection);
    if (!secret) {
      throw new ConflictError("Integration connection is missing secret", {
        connectionId: connection.toObject().id,
      });
    }

    return {
      connection,
      secret,
    };
  }

  private decrypt(connection: IntegrationConnectionEntity): string | null {
    const encrypted = connection.toObject().secretEncrypted;
    if (!encrypted) {
      return null;
    }
    return this.secrets.decrypt(encrypted);
  }
}
