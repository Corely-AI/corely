import type { ActivityDto, PinCrmNote, UploadCrmNoteAttachment } from "@corely/contracts";
import { apiClient } from "./api-client";
export const crmNotesApi = {
  pinned(entityType: "party" | "deal" | "lead", entityId: string, cursor?: string) {
    return apiClient.get<{ items: ActivityDto[]; nextCursor?: string }>(
      `/crm/notes/pinned/${entityType}/${encodeURIComponent(entityId)}${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`
    );
  },
  pin(id: string, input: PinCrmNote) {
    return apiClient.post<ActivityDto>(`/crm/notes/${id}/pin`, input);
  },
  upload(id: string, input: UploadCrmNoteAttachment) {
    return apiClient.post<ActivityDto>(`/crm/notes/${id}/attachments`, input);
  },
  remove(id: string, documentId: string, idempotencyKey: string) {
    return apiClient.delete(`/crm/notes/${id}/attachments/${encodeURIComponent(documentId)}`, {
      idempotencyKey,
    });
  },
  download(id: string, documentId: string) {
    return apiClient.getBlob(`/crm/notes/${id}/attachments/${encodeURIComponent(documentId)}`);
  },
};
