import type { ApiClient } from "@corely/auth-client";
import {
  MyShiftsPreferencesSchema,
  MyShiftsViewSchema,
  RosterPublishPreviewSchema,
  ShiftsBookingExceptionListSchema,
  ShiftsSettingsSchema,
  type ShiftsBookingConstraint,
} from "@corely/contracts";

/**
 * SHIFT-03 endpoints: publish preview, booking policy and exceptions, and staff self-service.
 * Commands carry an Idempotency-Key; reads are workspace-scoped like the roster client.
 */
export function createShiftsPublicationClient(
  api: Pick<ApiClient, "request">,
  workspaceId: string
) {
  async function request(
    path: string,
    options: RequestInit = {},
    signal?: AbortSignal,
    key?: string
  ) {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request(
      `/shifts${path}`,
      { ...options, headers: { ...options.headers, "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal, idempotencyKey: key }
    );
  }
  const patch = (path: string, body: unknown, key: string) =>
    request(
      path,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      undefined,
      key
    );
  const period = (id: string) => `/periods/${encodeURIComponent(id)}`;
  return {
    publishPreview: async (periodId: string, signal: AbortSignal) =>
      RosterPublishPreviewSchema.parse(
        await request(`${period(periodId)}/publish-preview`, {}, signal)
      ),
    bookingExceptions: async (periodId: string, signal: AbortSignal) =>
      ShiftsBookingExceptionListSchema.parse(
        await request(`${period(periodId)}/booking-exceptions`, {}, signal)
      ),
    settings: async (signal: AbortSignal) =>
      ShiftsSettingsSchema.parse(await request("/settings", {}, signal)),
    updateSettings: async (
      body: { version: number; bookingConstraint: ShiftsBookingConstraint },
      key: string
    ) => ShiftsSettingsSchema.parse(await patch("/settings", body, key)),
    myShifts: async (range: { from: string; to: string }, signal: AbortSignal) =>
      MyShiftsViewSchema.parse(await request(`/me?${new URLSearchParams(range)}`, {}, signal)),
    myPreferences: async (signal: AbortSignal) =>
      MyShiftsPreferencesSchema.parse(await request("/me/preferences", {}, signal)),
    updateMyPreferences: async (
      body: { version: number; publicationNotifications: boolean },
      key: string
    ) => MyShiftsPreferencesSchema.parse(await patch("/me/preferences", body, key)),
  };
}
export type ShiftsPublicationClient = ReturnType<typeof createShiftsPublicationClient>;
