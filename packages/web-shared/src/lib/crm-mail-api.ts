import {
  ShareCrmMailMessageResultSchema,
  LeadReplyPreviewSchema,
  type LeadReplyPreviewProof,
  CrmOutreachMailMessageSchema,
  type ShareCrmMailMessage,
  CrmMailboxPolicyViewSchema,
  CrmMailDeliveryReceiptSchema,
  ListCrmMailboxesSchema,
  ListCrmMailboxMessagesSchema,
  CreateCrmMailboxOutputSchema,
  SyncCrmMailboxOutputSchema,
  SendCrmMailboxMessageOutputSchema,
  CrmDraftMailReviewSchema,
  type SetCrmMailboxPolicy,
  type SendCrmMailboxMessageInput,
  type LeadReplyDeliveryInput,
  type SendCrmDraftMail,
} from "@corely/contracts";
import { apiClient } from "./api-client";
const request = (path: string, method: string, body?: unknown, signal?: AbortSignal) =>
  apiClient.request<unknown>(
    "/crm/mailboxes" + path,
    { method, ...(body ? { body: JSON.stringify(body) } : {}) },
    { signal }
  );
const path = (id: string) => "/" + encodeURIComponent(id);
export const crmMailApi = {
  async leadReplyPreview(leadId: string, language: string, signal?: AbortSignal) {
    return LeadReplyPreviewSchema.parse(
      await request("/lead-reply" + path(leadId) + "/preview", "POST", { language }, signal)
    );
  },
  async verifyLeadReply(leadId: string, proof: LeadReplyPreviewProof, signal?: AbortSignal) {
    await request("/lead-reply" + path(leadId) + "/verify", "POST", proof, signal);
    return true;
  },
  async outreach(activityId: string, signal?: AbortSignal) {
    return CrmOutreachMailMessageSchema.parse(
      await request("/outreach" + path(activityId), "GET", undefined, signal)
    );
  },
  async share(id: string, messageId: string, input: ShareCrmMailMessage, signal?: AbortSignal) {
    return ShareCrmMailMessageResultSchema.parse(
      await request(
        path(id) + "/messages/" + encodeURIComponent(messageId) + "/share",
        "POST",
        input,
        signal
      )
    );
  },
  async list(manage: boolean, signal?: AbortSignal) {
    return ListCrmMailboxesSchema.parse(
      await request(manage ? "" : "/accessible", "GET", undefined, signal)
    );
  },
  async create(
    body: { workspaceId: string; integrationConnectionId: string; address: string },
    signal?: AbortSignal
  ) {
    return CreateCrmMailboxOutputSchema.parse(await request("", "POST", body, signal));
  },
  async policy(id: string, signal?: AbortSignal) {
    return CrmMailboxPolicyViewSchema.parse(
      await request(path(id) + "/policy", "GET", undefined, signal)
    );
  },
  async configure(id: string, body: SetCrmMailboxPolicy, signal?: AbortSignal) {
    return CrmMailboxPolicyViewSchema.parse(
      await request(path(id) + "/policy", "PUT", body, signal)
    );
  },
  async messages(id: string, signal?: AbortSignal) {
    return ListCrmMailboxMessagesSchema.parse(
      await request(path(id) + "/messages", "GET", undefined, signal)
    );
  },
  async sync(id: string, signal?: AbortSignal) {
    return SyncCrmMailboxOutputSchema.parse(await request(path(id) + "/sync", "POST", {}, signal));
  },
  async review(input: SendCrmMailboxMessageInput, signal?: AbortSignal) {
    return CrmMailDeliveryReceiptSchema.parse(
      await request(
        path(input.mailboxId) + (input.leadReplyPreview ? "/lead-reply/review" : "/review"),
        "POST",
        input,
        signal
      )
    );
  },
  async send(input: SendCrmMailboxMessageInput, signal?: AbortSignal) {
    return SendCrmMailboxMessageOutputSchema.parse(
      await request(
        path(input.mailboxId) + (input.leadReplyPreview ? "/lead-reply/send" : "/send"),
        "POST",
        input,
        signal
      )
    );
  },
  async reviewDraft(mailboxId: string, draftId: string, signal?: AbortSignal) {
    return CrmDraftMailReviewSchema.parse(
      await request(path(mailboxId) + "/drafts" + path(draftId) + "/review", "POST", {}, signal)
    );
  },
  async sendDraft(mailboxId: string, draftId: string, approval: SendCrmDraftMail) {
    return CrmMailDeliveryReceiptSchema.parse(
      await request(path(mailboxId) + "/drafts" + path(draftId) + "/send", "POST", approval)
    );
  },
  async finishLeadReply(input: LeadReplyDeliveryInput, signal?: AbortSignal) {
    return CrmMailDeliveryReceiptSchema.parse(
      await request(path(input.mailboxId) + "/lead-reply/finish-recording", "POST", input, signal)
    );
  },
  async status(id: string, idempotencyKey: string, signal?: AbortSignal) {
    return CrmMailDeliveryReceiptSchema.parse(
      await request(path(id) + "/delivery-status", "POST", { idempotencyKey }, signal)
    );
  },
};
