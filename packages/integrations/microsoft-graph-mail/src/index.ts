import {
  type EmailSyncResult,
  IntegrationsHttpClient,
  humanReplyReference,
  isDeliveryReport,
  readDeliveryFailure,
  type NormalizedEmailAddress,
  type NormalizedEmailMessage,
} from "@corely/integrations-core";

interface GraphRecipient {
  emailAddress?: {
    name?: string;
    address?: string;
  };
}

interface GraphMessage {
  id: string;
  conversationId?: string;
  internetMessageId?: string;
  internetMessageHeaders?: Array<{ name: string; value: string }>;
  "@removed"?: unknown;
  subject?: string;
  bodyPreview?: string;
  sentDateTime?: string;
  receivedDateTime?: string;
  from?: GraphRecipient;
  replyTo?: GraphRecipient[];
  toRecipients?: GraphRecipient[];
  ccRecipients?: GraphRecipient[];
  bccRecipients?: GraphRecipient[];
}

interface GraphListResponse {
  value: GraphMessage[];
  "@odata.deltaLink"?: string;
  "@odata.nextLink"?: string;
}

function outreachExternalId(headers: ReadonlyMap<string, string>) {
  const receipt = headers.get("x-corely-outreach");
  return receipt && /^[a-f0-9]{64}$/.test(receipt) ? "accepted:" + receipt : undefined;
}

export interface GraphMailSendInput {
  accessToken: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  replyToId?: string;
}

export interface GraphMailSyncInput {
  accessToken: string;
  mailboxUserId?: string;
  deltaLink?: string;
  top?: number;
}

export class MicrosoftGraphMailClient {
  private readonly client: IntegrationsHttpClient;

  constructor(options?: { baseUrl?: string; timeoutMs?: number }) {
    this.client = new IntegrationsHttpClient({
      baseUrl: options?.baseUrl ?? "https://graph.microsoft.com",
      provider: "microsoft_graph_mail",
      ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    });
  }

  async sendMail(input: GraphMailSendInput): Promise<{ providerMessageId?: string }> {
    const customHeaders = Object.entries(input.headers ?? {})
      .filter(([name]) => name.toLowerCase().startsWith("x-"))
      .map(([name, value]) => ({ name, value }));
    await this.client.request<void>({
      path: input.replyToId
        ? "/v1.0/me/messages/" + encodeURIComponent(input.replyToId) + "/reply"
        : "/v1.0/me/sendMail",
      method: "POST",
      responseType: "none",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      body: {
        message: {
          ...(input.replyToId ? {} : { subject: input.subject }),
          ...(customHeaders.length ? { internetMessageHeaders: customHeaders } : {}),
          body: {
            contentType: input.html ? "HTML" : "Text",
            content: input.html ?? input.text ?? "",
          },
          toRecipients: input.to.map((address) => ({
            emailAddress: { address },
          })),
          ccRecipients: (input.cc ?? []).map((address) => ({
            emailAddress: { address },
          })),
          bccRecipients: (input.bcc ?? []).map((address) => ({
            emailAddress: { address },
          })),
        },
        ...(input.replyToId ? {} : { saveToSentItems: true }),
      },
    });

    // Graph send and reply return 202 with no body.
    return {};
  }

  async syncMailbox(input: GraphMailSyncInput): Promise<EmailSyncResult> {
    const path = input.deltaLink
      ? input.deltaLink.replace(/^https?:\/\/graph.microsoft.com/, "")
      : "/v1.0/me/mailFolders/inbox/messages/delta";

    const response = await this.client.request<GraphListResponse>({
      path,
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      ...(!input.deltaLink
        ? {
            query: {
              $top: input.top ?? 50,
              $select:
                "id,conversationId,internetMessageHeaders,subject,bodyPreview,sentDateTime,receivedDateTime,from,replyTo,toRecipients,ccRecipients,bccRecipients",
            },
          }
        : {}),
    });

    const inbox = response.value.filter((message) => !message["@removed"]);
    const replies = new Map(
      inbox.map((message) => [message.id, humanReplyReference(this.headers(message))])
    );
    const sentIds = new Map<string, string>();
    if ([...replies.values()].some(Boolean)) {
      const sent = await this.client.request<GraphListResponse>({
        path: "/v1.0/me/mailFolders/sentitems/messages",
        method: "GET",
        headers: { Authorization: `Bearer ${input.accessToken}` },
        query: {
          $top: 100,
          $orderby: "sentDateTime desc",
          $select: "id,internetMessageId,internetMessageHeaders,sentDateTime",
        },
      });
      for (const message of sent.value) {
        const externalId = outreachExternalId(this.headers(message));
        if (message.internetMessageId && externalId) {
          sentIds.set(message.internetMessageId, externalId);
        }
      }
    }

    return {
      messages: await Promise.all(
        inbox.map(async (message): Promise<NormalizedEmailMessage> => {
          const reference = replies.get(message.id);
          const replyToExternalId = reference ? sentIds.get(reference) : undefined;
          const headers = this.headers(message);
          // Exchange can omit Content-Type in the JSON projection. These sender hints only
          // trigger a MIME read; the report itself decides whether delivery failed.
          const reportCandidate =
            isDeliveryReport(headers.get("content-type")) ||
            headers.get("content-class")?.trim().toLowerCase() === "urn:content-classes:dsn" ||
            headers.get("return-path")?.trim() === "<>" ||
            /^(?:postmaster|mailer-daemon|microsoftexchange[a-f0-9]+)@/i.test(
              message.from?.emailAddress?.address ?? ""
            );
          const deliveryFailure = reportCandidate
            ? await this.deliveryFailure(input.accessToken, message.id)
            : undefined;
          return {
            ...this.normalizeMessage(message),
            replyKind: replyToExternalId && !reportCandidate ? "human" : "automated",
            ...(replyToExternalId ? { replyToExternalId } : {}),
            ...(deliveryFailure ? { deliveryFailure } : {}),
          };
        })
      ),
      cursor: response["@odata.deltaLink"] ?? response["@odata.nextLink"] ?? null,
    };
  }

  private async deliveryFailure(accessToken: string, id: string) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const raw = await this.client.request<string>({
      path: `/v1.0/me/messages/${encodeURIComponent(id)}/$value`,
      headers,
      responseType: "text",
    });
    const failure = raw ? readDeliveryFailure(raw) : undefined;
    if (!failure) {
      return undefined;
    }
    const sent = await this.client.request<GraphListResponse>({
      path: "/v1.0/me/mailFolders/sentitems/messages",
      headers,
      query: {
        $filter: `internetMessageId eq '${failure.messageId.replaceAll("'", "''")}'`,
        $select: "id,internetMessageId,internetMessageHeaders",
        $top: 2,
      },
    });
    const [original] = sent.value;
    const externalId =
      sent.value.length === 1 &&
      !sent["@odata.nextLink"] &&
      original.internetMessageId === failure.messageId
        ? outreachExternalId(this.headers(original))
        : undefined;
    return externalId
      ? { originalExternalId: externalId, recipients: failure.recipients }
      : undefined;
  }

  private headers(message: GraphMessage) {
    return new Map(
      (message.internetMessageHeaders ?? []).map(({ name, value }) => [name.toLowerCase(), value])
    );
  }

  private normalizeMessage(message: GraphMessage): NormalizedEmailMessage {
    return {
      externalId: message.id,
      ...(message.internetMessageId ? { internetMessageId: message.internetMessageId } : {}),
      replyAddresses: this.normalizeAddresses(message.replyTo).map(({ email }) => email),
      threadId: message.conversationId ?? null,
      from: this.normalizeAddress(message.from?.emailAddress),
      to: this.normalizeAddresses(message.toRecipients),
      cc: this.normalizeAddresses(message.ccRecipients),
      bcc: this.normalizeAddresses(message.bccRecipients),
      subject: message.subject ?? "",
      snippet: message.bodyPreview ?? null,
      bodyPreview: message.bodyPreview ?? null,
      sentAt: message.sentDateTime ?? null,
      receivedAt: message.receivedDateTime ?? null,
    };
  }

  private normalizeAddresses(recipients?: GraphRecipient[]): NormalizedEmailAddress[] {
    if (!recipients) {
      return [];
    }

    return recipients
      .map((recipient) => this.normalizeAddress(recipient.emailAddress))
      .filter((address): address is NormalizedEmailAddress => Boolean(address));
  }

  private normalizeAddress(
    emailAddress?: { name?: string; address?: string } | null
  ): NormalizedEmailAddress | null {
    if (!emailAddress?.address) {
      return null;
    }

    return {
      name: emailAddress.name ?? null,
      email: emailAddress.address,
    };
  }
}
