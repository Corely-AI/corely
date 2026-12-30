import type { ApiClient } from "@corely/auth-client";
import {
  CustomerSupportAccessSchema,
  CustomerThreadPageSchema,
  CustomerSupportDetailSchema,
  CustomerSupportListSchema,
  CustomerSupportSettingsSchema,
  CustomerSupportNotificationHealthSchema,
  CustomerSupportNoticeLandingSchema,
  SupportAttachmentDownloadSchema,
  SupportEmailConversationSchema,
  SupportEmailReviewListSchema,
  SupportEmailRepliesSchema,
  CustomerSupportReviewViewSchema,
  ListWebsiteSitesOutputSchema,
  CustomerSupportEngineeringDraftSchema,
  CustomerSupportInsightsSchema,
  ProcedureDetailSchema,
  SupportInsightSettingsSchema,
  type CustomerSupportTopic,
  type CustomerSupportReviewCommand,
  type ConfirmSupportEmailReply,
  type CustomerChannelPageQuery,
  type AddCustomerSupportNote,
  type CustomerSupportSettings,
  type LogCustomerSupportQuestion,
  type SupportTicketCommand,
  type SupportEmailReviewCommand,
} from "@corely/contracts";

export const privateCustomerQuery = { meta: { persist: false }, gcTime: 0, retry: false } as const;
export const customerSupportPath = "/support/customers";

export function createCustomerSupportClient(api: Pick<ApiClient, "request">, workspaceId?: string) {
  const read = (path: string, signal?: AbortSignal) =>
    api.request(`${customerSupportPath}/${path}`, { cache: "no-store" }, { workspaceId, signal });
  const send = (method: "POST" | "PUT", path: string, body: unknown, signal?: AbortSignal) =>
    api.request(
      `${customerSupportPath}/${path}`,
      {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      { workspaceId, signal }
    );
  const ticket = (id: string) => `tickets/${encodeURIComponent(id)}`;

  return {
    access: async (signal?: AbortSignal) =>
      CustomerSupportAccessSchema.parse(await read("access", signal)),
    settings: async (signal?: AbortSignal) =>
      CustomerSupportSettingsSchema.parse(await read("settings", signal)),
    websites: async (signal?: AbortSignal) =>
      ListWebsiteSitesOutputSchema.parse(
        await api.request(
          "/website/sites?pageSize=100",
          { cache: "no-store" },
          { workspaceId, signal }
        )
      ),
    insights: async (signal?: AbortSignal) =>
      CustomerSupportInsightsSchema.parse(await read("insights", signal)),
    insightSettings: async (signal?: AbortSignal) =>
      SupportInsightSettingsSchema.parse(await read("insights/settings", signal)),
    saveInsightSettings: async (enabled: boolean) =>
      SupportInsightSettingsSchema.parse(await send("PUT", "insights/settings", { enabled })),
    engineeringDraft: async (topic: CustomerSupportTopic) =>
      CustomerSupportEngineeringDraftSchema.parse(await read(`insights/engineering/${topic}`)),
    createKnowledgeDraft: async (id: string, reviewRevision: number) =>
      ProcedureDetailSchema.parse(
        await send("POST", `insights/${ticket(id)}/knowledge`, { reviewRevision })
      ),
    notificationHealth: async (signal?: AbortSignal) =>
      CustomerSupportNotificationHealthSchema.parse(await read("notification-health", signal)),
    noticeLanding: async (target: string, signal?: AbortSignal) =>
      CustomerSupportNoticeLandingSchema.parse(
        await read(`notices/${encodeURIComponent(target)}`, signal)
      ),
    saveSettings: async (body: CustomerSupportSettings) =>
      CustomerSupportSettingsSchema.parse(await send("PUT", "settings", body)),
    list: async (params: URLSearchParams, signal?: AbortSignal) =>
      CustomerSupportListSchema.parse(await read(`tickets?${params}`, signal)),
    log: async (body: LogCustomerSupportQuestion, signal?: AbortSignal) =>
      CustomerSupportDetailSchema.parse(await send("POST", "tickets", body, signal)),
    detail: async (id: string, signal?: AbortSignal) =>
      CustomerSupportDetailSchema.parse(await read(ticket(id), signal)),
    command: async (id: string, body: SupportTicketCommand) =>
      CustomerSupportDetailSchema.parse(await send("POST", `${ticket(id)}/commands`, body)),
    addNote: async (id: string, body: AddCustomerSupportNote) =>
      CustomerSupportDetailSchema.parse(await send("POST", `${ticket(id)}/notes`, body)),
    attachmentUrl: async (id: string, attachmentId: string) =>
      SupportAttachmentDownloadSchema.parse(
        await read(`${ticket(id)}/attachments/${encodeURIComponent(attachmentId)}/download`)
      ).url,
    channelConversation: async (id: string, page: CustomerChannelPageQuery = {}) =>
      CustomerThreadPageSchema.parse(
        await read(ticket(id) + "/channel?after=" + String(page.after ?? 0))
      ),
    approveChannelReply: (
      id: string,
      body: { idempotencyKey: string; version: number; body: string }
    ) => send("POST", ticket(id) + "/channel/reply", body),
    moderateChannelMessage: (
      id: string,
      messageId: string,
      body: { action: "release" | "dismiss"; version: number }
    ) =>
      send(
        "POST",
        ticket(id) + "/channel/messages/" + encodeURIComponent(messageId) + "/review",
        body
      ),
    emailConversation: async (id: string, signal?: AbortSignal) =>
      SupportEmailConversationSchema.parse(await read(`${ticket(id)}/email`, signal)),
    emailReplies: async (id: string, signal?: AbortSignal) =>
      SupportEmailRepliesSchema.parse(await read(`${ticket(id)}/email-replies?details=1`, signal)),
    review: async (id: string, signal?: AbortSignal) =>
      CustomerSupportReviewViewSchema.parse(await read(`${ticket(id)}/review`, signal)),
    reviewCommand: (id: string, body: CustomerSupportReviewCommand) =>
      send("POST", `${ticket(id)}/review`, body),
    approveEmailReply: (id: string, body: ConfirmSupportEmailReply) =>
      send("POST", `${ticket(id)}/email-replies`, body),
    recoverEmailReply: (id: string, replyId: string) =>
      send("POST", `${ticket(id)}/email-replies/${encodeURIComponent(replyId)}/recover`, {}),
    acknowledgeEmailReplyUncertainty: (id: string, replyId: string) =>
      send(
        "POST",
        ticket(id) + "/email-replies/" + encodeURIComponent(replyId) + "/acknowledge-uncertainty",
        {}
      ),
    emailIntake: async (page: number, signal?: AbortSignal) =>
      SupportEmailReviewListSchema.parse(await read(`email-intake?page=${page}`, signal)),
    reviewEmail: (id: string, body: SupportEmailReviewCommand) =>
      send("POST", `email-intake/${encodeURIComponent(id)}`, body),
  };
}

export type CustomerSupportClient = ReturnType<typeof createCustomerSupportClient>;

export const customerSupportKeys = {
  scope: (scope: string) => ["customer-support", scope] as const,
  access: (scope: string) => [...customerSupportKeys.scope(scope), "access"] as const,
  lists: (scope: string) => [...customerSupportKeys.scope(scope), "list"] as const,
  detail: (scope: string, id: string) =>
    [...customerSupportKeys.scope(scope), "detail", id] as const,
  settings: (scope: string) => [...customerSupportKeys.scope(scope), "settings"] as const,
  emailIntake: (scope: string) => [...customerSupportKeys.scope(scope), "email-intake"] as const,
  emailConversation: (scope: string, id: string) =>
    [...customerSupportKeys.scope(scope), "email", id] as const,
  reviews: (scope: string) => [...customerSupportKeys.scope(scope), "reviews"] as const,
  review: (scope: string, id: string) => [...customerSupportKeys.reviews(scope), id] as const,
  emailReplies: (scope: string, id: string) =>
    [...customerSupportKeys.scope(scope), "email-replies", id] as const,
};
