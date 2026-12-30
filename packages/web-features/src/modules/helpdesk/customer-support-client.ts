import type { ApiClient } from "@corely/auth-client";
import {
  CustomerSupportAccessSchema,
  CustomerSupportDetailSchema,
  CustomerSupportListSchema,
  CustomerSupportSettingsSchema,
  SupportAttachmentDownloadSchema,
  type AddCustomerSupportNote,
  type CustomerSupportSettings,
  type LogCustomerSupportQuestion,
  type SupportTicketCommand,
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
};
