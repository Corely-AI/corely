import { CrmMeetingSchema, ListCrmMeetingsSchema, type SaveCrmMeeting } from "@corely/contracts";
import { apiClient } from "./api-client";
const request = (path: string, method: string, body?: unknown, signal?: AbortSignal) =>
  apiClient.request<unknown>(
    "/crm/calendar" + path,
    { method, ...(body ? { body: JSON.stringify(body) } : {}) },
    { signal }
  );
export const crmCalendarApi = {
  async list(from: string, to: string, signal?: AbortSignal) {
    return ListCrmMeetingsSchema.parse(
      await request("?" + new URLSearchParams({ from, to }), "GET", undefined, signal)
    );
  },
  async save(input: SaveCrmMeeting, id?: string, signal?: AbortSignal) {
    return CrmMeetingSchema.parse(
      await request(id ? "/" + encodeURIComponent(id) : "", id ? "PUT" : "POST", input, signal)
    );
  },
  async transition(
    id: string,
    status: "COMPLETED" | "CANCELED",
    expectedVersion: number,
    idempotencyKey: string,
    signal?: AbortSignal
  ) {
    return CrmMeetingSchema.parse(
      await request(
        "/" + encodeURIComponent(id) + "/transition",
        "POST",
        { status, expectedVersion, idempotencyKey },
        signal
      )
    );
  },
};
