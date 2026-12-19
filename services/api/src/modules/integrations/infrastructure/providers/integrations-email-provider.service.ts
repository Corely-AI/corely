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

@Injectable()
export class IntegrationsEmailProviderService {
  constructor(
    private readonly resolver: IntegrationConnectionResolverService,
    private readonly providers: IntegrationProviderRegistryService,
    private readonly platformMail: PlatformMailCredentialsService,
    private readonly oauthTokens: MailOAuthTokenService
  ) {}

  async send(input: {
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
    idempotencyKey?: string;
    expectedConnectionFingerprint?: string;
  }): Promise<{ providerMessageId?: string }> {
    const resolved = await this.resolver.resolveById(input.tenantId, input.connectionId);
    const kind = resolved.connection.toObject().kind;
    if (!["resend", "google_gmail", "microsoft_graph_mail"].includes(kind)) {
      throw new ValidationError("A mail connection is required");
    }
    if (resolved.connection.toObject().status !== "active") {
      throw new ForbiddenError("The mail connection is inactive");
    }
    if (
      input.expectedConnectionFingerprint &&
      this.resolver.fingerprint(resolved.connection) !== input.expectedConnectionFingerprint
    ) {
      throw new ForbiddenError("The mail connection changed before the operation");
    }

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
      });
    }

    // Refreshes an expiring Gmail / Microsoft 365 token first; the fingerprint above stays valid.
    const accessToken = await this.oauthTokens.accessToken(resolved.connection, resolved.secret);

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
    });
  }

  async sync(input: {
    tenantId: string;
    connectionId: string;
    cursor?: string | null;
    limit?: number;
    expectedConnectionFingerprint?: string;
  }) {
    const resolved = await this.resolver.resolveById(input.tenantId, input.connectionId);
    const kind = resolved.connection.toObject().kind;
    if (!["resend", "google_gmail", "microsoft_graph_mail"].includes(kind)) {
      throw new ValidationError("A mail connection is required");
    }
    if (resolved.connection.toObject().status !== "active") {
      throw new ForbiddenError("The mail connection is inactive");
    }
    if (
      input.expectedConnectionFingerprint &&
      this.resolver.fingerprint(resolved.connection) !== input.expectedConnectionFingerprint
    ) {
      throw new ForbiddenError("The mail connection changed before the operation");
    }

    if (kind === "resend") {
      throw new ValidationError("Resend does not support mailbox sync in this integration");
    }

    // Refreshes an expiring Gmail / Microsoft 365 token first; the fingerprint above stays valid.
    const accessToken = await this.oauthTokens.accessToken(resolved.connection, resolved.secret);

    if (kind === "microsoft_graph_mail") {
      const client = this.providers.getMailClient(resolved.connection) as MicrosoftGraphMailClient;
      return client.syncMailbox({
        accessToken,
        deltaLink: input.cursor ?? undefined,
        top: input.limit,
      });
    }

    const client = this.providers.getMailClient(resolved.connection) as GoogleGmailClient;
    return client.syncMailbox({
      accessToken,
      pageToken: input.cursor ?? undefined,
      maxResults: input.limit,
    });
  }

  private readOptionalString(config: Record<string, unknown>, key: string): string | undefined {
    const value = config[key];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
}
