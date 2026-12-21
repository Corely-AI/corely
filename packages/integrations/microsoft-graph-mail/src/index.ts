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

// Graph encodes the initial $select in every subsequent link. Start a new projection
// for cursors saved before Corely requested the headers used for outreach correlation.
const inboxCursorPrefix = "graph-outreach-v1:";
const reminderCursorPrefix = "graph-outreach-window-v1:";
const mailboxReadConcurrency = 4;
const inboxFields =
  "id,conversationId,internetMessageId,internetMessageHeaders,subject,bodyPreview,sentDateTime,receivedDateTime,from,replyTo,toRecipients,ccRecipients,bccRecipients";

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
  searchSince?: string;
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
    const prefix = input.searchSince ? reminderCursorPrefix : inboxCursorPrefix;
    const link = input.deltaLink?.startsWith(prefix)
      ? input.deltaLink.slice(prefix.length)
      : undefined;
    const path = link
      ? link.replace(/^https?:\/\/graph.microsoft.com/, "")
      : input.searchSince
        ? "/v1.0/me/mailFolders/inbox/messages"
        : "/v1.0/me/mailFolders/inbox/messages/delta";

    const response = await this.client.request<GraphListResponse>({
      path,
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      ...(!link
        ? {
            query: {
              $top: input.top ?? 50,
              $select: inboxFields,
              ...(input.searchSince
                ? { $filter: `receivedDateTime ge ${new Date(input.searchSince).toISOString()}` }
                : {}),
            },
          }
        : {}),
    });

    const inbox = response.value.filter((message) => !message["@removed"]);
    const sentIds = new Map<string, Promise<string | undefined>>();
    const findSentId = (reference: string) => {
      const existing = sentIds.get(reference);
      if (existing) {
        return existing;
      }
      const found = this.findSentExternalId(input.accessToken, reference);
      sentIds.set(reference, found);
      return found;
    };

    const next = response["@odata.nextLink"];
    const cursor = next ?? response["@odata.deltaLink"];
    const messages: NormalizedEmailMessage[] = [];
    for (let offset = 0; offset < inbox.length; offset += mailboxReadConcurrency) {
      const batch = inbox.slice(offset, offset + mailboxReadConcurrency);
      messages.push(
        ...(await Promise.all(
          batch.map(async (message): Promise<NormalizedEmailMessage> => {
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
              ? await this.deliveryFailure(input.accessToken, message.id, findSentId)
              : undefined;
            const reference = reportCandidate ? undefined : humanReplyReference(headers);
            const replyToExternalId = reference ? await findSentId(reference) : undefined;
            return {
              ...this.normalizeMessage(message),
              replyKind: replyToExternalId ? "human" : "automated",
              ...(replyToExternalId ? { replyToExternalId } : {}),
              ...(deliveryFailure ? { deliveryFailure } : {}),
            };
          })
        ))
      );
    }
    return {
      messages,
      cursor: cursor ? prefix + cursor : null,
      hasMore: !!next,
    };
  }

  private async deliveryFailure(
    accessToken: string,
    id: string,
    findSentId: (reference: string) => Promise<string | undefined>
  ) {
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
    const externalId = await findSentId(failure.messageId);
    return externalId
      ? { originalExternalId: externalId, recipients: failure.recipients }
      : undefined;
  }

  private async findSentExternalId(accessToken: string, messageId: string) {
    if (messageId.length > 998 || !/^<[^<>\s"@]+@[^<>\s"@]+>$/.test(messageId)) {
      return undefined;
    }
    const sent = await this.client.request<GraphListResponse>({
      path: "/v1.0/me/mailFolders/sentitems/messages",
      headers: { Authorization: `Bearer ${accessToken}` },
      query: {
        $filter: `internetMessageId eq '${messageId.replaceAll("'", "''")}'`,
        $select: "id,internetMessageId,internetMessageHeaders",
        $top: 2,
      },
    });
    const [original] = sent.value;
    return sent.value.length === 1 &&
      !sent["@odata.nextLink"] &&
      original.internetMessageId === messageId
      ? outreachExternalId(this.headers(original))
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
