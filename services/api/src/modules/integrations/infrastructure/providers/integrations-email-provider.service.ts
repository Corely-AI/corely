import { Injectable } from "@nestjs/common";
import { ValidationError, ForbiddenError } from "@corely/kernel";
import { GoogleGmailClient } from "@corely/integrations-google-gmail";
import { MicrosoftGraphMailClient } from "@corely/integrations-microsoft-graph-mail";
import { ResendMailClient } from "@corely/integrations-resend";
import { IntegrationConnectionResolverService } from "../../application/services/integration-connection-resolver.service";
import { IntegrationProviderRegistryService } from "../../application/services/integration-provider-registry.service";
import { usesPlatformMailCredentials } from "@corely/contracts";
import { PlatformMailCredentialsService } from "./platform-mail-credentials.service";
import { MailOAuthTokenService } from "../../application/services/mail-oauth-token.service";
import { mailConnectionReadsInbox } from "../../domain/mail-oauth-credentials";
import type { IntegrationConnectionEntity } from "../../domain/integration-connection.entity";

export interface MailSendHooks {
  /**
   * Called right before the message is handed to the provider. A failure before this call means
   * nothing was submitted, so the caller may retry under the same idempotency key.
   */
  onSubmit?: () => void;
}

@Injectable()
export class IntegrationsEmailProviderService {
  constructor(
    private readonly resolver: IntegrationConnectionResolverService,
    private readonly providers: IntegrationProviderRegistryService,
    private readonly platformMail: PlatformMailCredentialsService,
    private readonly oauthTokens: MailOAuthTokenService
  ) {}

  async send(
    input: {
      tenantId: string;
      connectionId: string;
      to: string[];
      cc?: string[];
      bcc?: string[];
      subject: string;
      html?: string;
      text?: string;
      from?: string;
      replyTo?: string;
      replyMessageId?: string;
      replyThreadId?: string;
      idempotencyKey?: string;
      expectedConnectionFingerprint?: string;
      headers?: Record<string, string>;
      tags?: Array<{ name: string; value: string }>;
    },
    hooks: MailSendHooks = {}
  ): Promise<{ providerMessageId?: string; providerThreadId?: string }> {
    const resolved = await this.resolver.resolveById(input.tenantId, input.connectionId);
    const kind = resolved.connection.toObject().kind;
    if (!["resend", "google_gmail", "microsoft_graph_mail"].includes(kind)) {
      throw new ValidationError("A mail connection is required");
    }
    this.assertUsable(resolved.connection, input.expectedConnectionFingerprint);

    if (kind === "resend") {
      const client = this.providers.getMailClient(resolved.connection) as ResendMailClient;
      const config = resolved.connection.toObject().config;
      // The Corely tenant may send with Corely's own Resend key; re-checked on every send.
      const platform = usesPlatformMailCredentials(config);
      const apiKey = platform
        ? this.platformMail.apiKey(input.tenantId)
        : this.providers.getApiKey(resolved.secret ?? "");
      const fromAddress =
        input.from ??
        this.readOptionalString(config, "fromAddress") ??
        this.readOptionalString(config, "from") ??
        (platform ? this.platformMail.defaultFromAddress() : undefined);

      if (!fromAddress) {
        throw new ValidationError("Resend requires a from email address");
      }

      const replyTo =
        input.replyTo ??
        this.readOptionalString(config, "replyTo") ??
        this.readOptionalString(config, "reply_to") ??
        (platform ? this.platformMail.defaultReplyTo() : undefined);

      hooks.onSubmit?.();
      return client.sendMail({
        apiKey,
        from: fromAddress,
        to: input.to,
        cc: input.cc,
        bcc: input.bcc,
        subject: input.subject,
        html: input.html,
        text: input.text,
        replyTo,
        idempotencyKey: input.idempotencyKey,
        headers: input.headers,
        tags: input.tags,
      });
    }

    const accessToken = await this.freshAccessToken(
      input.tenantId,
      input.connectionId,
      resolved,
      input.expectedConnectionFingerprint
    );
    // Everything above happens before the provider sees the message: a failure there is safe to
    // retry under the same idempotency key.
    hooks.onSubmit?.();

    if (kind === "microsoft_graph_mail") {
      const client = this.providers.getMailClient(resolved.connection) as MicrosoftGraphMailClient;
      return client.sendMail({
        accessToken,
        to: input.to,
        cc: input.cc,
        bcc: input.bcc,
        subject: input.subject,
        html: input.html,
        text: input.text,
        headers: input.headers,
        replyToId: input.replyMessageId,
      });
    }

    const client = this.providers.getMailClient(resolved.connection) as GoogleGmailClient;
    return client.sendMail({
      accessToken,
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject: input.subject,
      html: input.html,
      text: input.text,
      headers: input.headers,
      threadId: input.replyThreadId,
    });
  }

  async readResendReply(input: {
    tenantId: string;
    connectionId: string;
    expectedConnectionFingerprint?: string;
    messageId: string;
  }) {
    const resolved = await this.resolver.resolveById(input.tenantId, input.connectionId);
    if (resolved.connection.toObject().kind !== "resend") {
      throw new ValidationError("A Resend connection is required");
    }
    this.assertUsable(resolved.connection, input.expectedConnectionFingerprint);
    const client = this.providers.getMailClient(resolved.connection) as ResendMailClient;
    return client.getReceived({
      apiKey: this.providers.getApiKey(resolved.secret ?? ""),
      id: input.messageId,
    });
  }

  async sync(input: {
    tenantId: string;
    connectionId: string;
    cursor?: string | null;
    limit?: number;
    searchSince?: string;
    expectedConnectionFingerprint?: string;
  }) {
    const resolved = await this.resolver.resolveById(input.tenantId, input.connectionId);
    const kind = resolved.connection.toObject().kind;
    if (!["resend", "google_gmail", "microsoft_graph_mail"].includes(kind)) {
      throw new ValidationError("A mail connection is required");
    }
    this.assertUsable(resolved.connection, input.expectedConnectionFingerprint);

    if (kind === "resend") {
      throw new ValidationError("Resend does not support mailbox sync in this integration");
    }
    if (!mailConnectionReadsInbox(kind, resolved.connection.toObject().config)) {
      throw new ValidationError("This Gmail connection only sends mail");
    }

    const accessToken = await this.freshAccessToken(
      input.tenantId,
      input.connectionId,
      resolved,
      input.expectedConnectionFingerprint
    );

    if (kind === "microsoft_graph_mail") {
      const client = this.providers.getMailClient(resolved.connection) as MicrosoftGraphMailClient;
      return client.syncMailbox({
        accessToken,
        deltaLink: input.cursor ?? undefined,
        top: input.limit,
        searchSince: input.searchSince,
      });
    }

    const client = this.providers.getMailClient(resolved.connection) as GoogleGmailClient;
    return client.syncMailbox({
      accessToken,
      pageToken: input.cursor ?? undefined,
      maxResults: input.limit,
      ...(input.searchSince
        ? { query: `after:${Math.floor(Date.parse(input.searchSince) / 1000) - 1}` }
        : {}),
    });
  }

  /**
   * Refreshes an expiring Gmail / Microsoft 365 token first. A refresh waits on the provider, so
   * the connection is read and checked again afterwards: one disabled or changed meanwhile is not
   * used. The fingerprint survives an ordinary refresh (it omits signed-in tokens).
   */
  private async freshAccessToken(
    tenantId: string,
    connectionId: string,
    resolved: { connection: IntegrationConnectionEntity; secret: string | null },
    expectedFingerprint?: string
  ): Promise<string> {
    const accessToken = await this.oauthTokens.accessToken(resolved.connection, resolved.secret);
    const current = await this.resolver.resolveById(tenantId, connectionId);
    this.assertUsable(current.connection, expectedFingerprint);
    return accessToken;
  }

  private assertUsable(connection: IntegrationConnectionEntity, expectedFingerprint?: string) {
    if (connection.toObject().status !== "active") {
      throw new ForbiddenError("The mail connection is inactive");
    }
    if (expectedFingerprint && this.resolver.fingerprint(connection) !== expectedFingerprint) {
      throw new ForbiddenError("The mail connection changed before the operation");
    }
  }

  private readOptionalString(config: Record<string, unknown>, key: string): string | undefined {
    const value = config[key];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
}
