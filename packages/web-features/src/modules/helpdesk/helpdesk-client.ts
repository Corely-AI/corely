import type { ApiClient } from "@corely/auth-client";
import {
  SupportAttachmentDownloadSchema,
  SupportReplyDraftSchema,
  SupportReportSchema,
  SupportSettingsSchema,
  SupportTicketDetailSchema,
  SupportTicketListSchema,
  type AddSupportAttachment,
  type IssuePriority,
  type PostSupportMessage,
  type SubmitSupportTicket,
  type SupportSettings,
  type SupportTicketCategory,
  type SupportTicketCommand,
  type SupportTicketLinkInput,
  type SupportTicketStatus,
} from "@corely/contracts";

export type SupportTicketListFilters = {
  view: "mine" | "queue";
  status?: SupportTicketStatus;
  open?: boolean;
  category?: SupportTicketCategory;
  priority?: IssuePriority;
  /** `me`, `unassigned` or a user id. Queue view only. */
  assignee?: string;
  overdue?: boolean;
  q?: string;
  page: number;
};

function listQuery(filters: SupportTicketListFilters) {
  const query = new URLSearchParams({ view: filters.view, page: String(filters.page) });
  if (filters.status) {
    query.set("status", filters.status);
  }
  if (filters.open !== undefined) {
    query.set("open", String(filters.open));
  }
  if (filters.category) {
    query.set("category", filters.category);
  }
  if (filters.priority) {
    query.set("priority", filters.priority);
  }
  if (filters.assignee) {
    query.set("assignee", filters.assignee);
  }
  if (filters.overdue) {
    query.set("overdue", "true");
  }
  if (filters.q?.trim()) {
    query.set("q", filters.q.trim());
  }
  return query;
}

/**
 * Typed Helpdesk client. Workspace context comes from the shared API client; every response is
 * parsed with the contract schema so an unexpected shape fails loudly instead of rendering.
 */
export function createHelpdeskClient(api: Pick<ApiClient, "request">, workspaceId?: string) {
  const read = (path: string, signal?: AbortSignal) =>
    api.request(path, { cache: "no-store" }, { signal, workspaceId });
  const send = (
    method: "POST" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ) =>
    api.request(
      path,
      {
        method,
        ...(body === undefined
          ? {}
          : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      },
      { signal, workspaceId }
    );
  const ticket = (id: string) => `/support/tickets/${encodeURIComponent(id)}`;
  return {
    list: async (filters: SupportTicketListFilters, signal?: AbortSignal) =>
      SupportTicketListSchema.parse(await read(`/support/tickets?${listQuery(filters)}`, signal)),
    submit: async (body: SubmitSupportTicket, signal?: AbortSignal) =>
      SupportTicketDetailSchema.parse(await send("POST", "/support/tickets", body, signal)),
    detail: async (id: string, signal?: AbortSignal) =>
      SupportTicketDetailSchema.parse(await read(ticket(id), signal)),
    command: async (id: string, command: SupportTicketCommand) =>
      SupportTicketDetailSchema.parse(await send("POST", `${ticket(id)}/commands`, command)),
    postMessage: async (id: string, message: PostSupportMessage) =>
      SupportTicketDetailSchema.parse(await send("POST", `${ticket(id)}/messages`, message)),
    /** Stores one private image on a ticket the caller submitted. */
    attach: async (id: string, image: AddSupportAttachment, signal?: AbortSignal) =>
      SupportTicketDetailSchema.parse(
        await send("POST", `${ticket(id)}/attachments`, image, signal)
      ),
    /** A short-lived link, issued after the API checked access to the ticket. */
    attachmentUrl: async (id: string, attachmentId: string) =>
      SupportAttachmentDownloadSchema.parse(
        await read(`${ticket(id)}/attachments/${encodeURIComponent(attachmentId)}/download`)
      ).url,
    addLink: async (id: string, link: SupportTicketLinkInput) =>
      SupportTicketDetailSchema.parse(await send("POST", `${ticket(id)}/links`, link)),
    removeLink: async (id: string, link: SupportTicketLinkInput) =>
      SupportTicketDetailSchema.parse(
        await send(
          "DELETE",
          `${ticket(id)}/links/${encodeURIComponent(link.kind)}/${encodeURIComponent(link.id)}`
        )
      ),
    removeLinkReference: async (id: string, linkId: string) =>
      SupportTicketDetailSchema.parse(
        await send("DELETE", `${ticket(id)}/links/${encodeURIComponent(linkId)}`)
      ),
    settings: async (signal?: AbortSignal) =>
      SupportSettingsSchema.parse(await read("/support/settings", signal)),
    saveSettings: async (settings: SupportSettings) =>
      SupportSettingsSchema.parse(await send("PUT", "/support/settings", settings)),
    report: async (from: string, to: string, signal?: AbortSignal) =>
      SupportReportSchema.parse(
        await read(`/support/report?${new URLSearchParams({ from, to })}`, signal)
      ),
    /** Asks for a reviewable draft. Nothing is sent to the requester by this call. */
    draft: async (id: string) =>
      SupportReplyDraftSchema.parse(
        await send("POST", `/copilot/support/tickets/${encodeURIComponent(id)}/draft`)
      ),
  };
}
export type HelpdeskClient = ReturnType<typeof createHelpdeskClient>;
