import {
  ClockifyUsersResultSchema,
  TestTimeSourceResultSchema,
  TimeCorrectionInboxSchema,
  TimeCorrectionViewSchema,
  TimeMonthViewSchema,
  TimeSourceConnectionSchema,
  TimeSourceViewSchema,
  TimeStaffLinkResultSchema,
  TimeStaffOverviewSchema,
  TimeStaffMonthViewSchema,
  TimeSyncResultSchema,
  type DecideTimeCorrection,
  type RequestTimeCorrection,
  type SaveClockifyConnection,
  type SetTimeStaffLink,
} from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";

// Without a month the API answers with the current month in the workspace time zone.
const monthQuery = (month: string | undefined) =>
  month ? `?month=${encodeURIComponent(month)}` : "";

/** Workspace-scoped Time client. Private payloads are never persisted in the query cache. */
export function createWorkingTimeClient(workspaceId: string) {
  const get = (endpoint: string, signal?: AbortSignal) =>
    apiClient.request(
      endpoint,
      { method: "GET", headers: { "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal }
    );
  const write = (endpoint: string, method: "POST" | "PUT", body: unknown, idempotencyKey: string) =>
    apiClient.request(
      endpoint,
      {
        method,
        headers: { "X-Workspace-Id": workspaceId, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      { workspaceScope: "none", idempotencyKey }
    );
  return {
    async myMonth(month: string | undefined, signal?: AbortSignal) {
      return TimeMonthViewSchema.parse(await get(`/time/me${monthQuery(month)}`, signal));
    },
    async staffMonth(staffId: string, month: string | undefined, signal?: AbortSignal) {
      return TimeStaffMonthViewSchema.parse(
        await get(`/time/staff/${encodeURIComponent(staffId)}${monthQuery(month)}`, signal)
      );
    },
    async overview(month: string | undefined, signal?: AbortSignal) {
      return TimeStaffOverviewSchema.parse(await get(`/time/staff${monthQuery(month)}`, signal));
    },
    async inbox(signal?: AbortSignal) {
      return TimeCorrectionInboxSchema.parse(await get("/time/corrections", signal));
    },
    async requestCorrection(body: RequestTimeCorrection, key: string) {
      return TimeCorrectionViewSchema.parse(await write("/time/me/corrections", "POST", body, key));
    },
    async decide(id: string, body: DecideTimeCorrection, key: string) {
      return TimeCorrectionViewSchema.parse(
        await write(`/time/corrections/${encodeURIComponent(id)}/decision`, "POST", body, key)
      );
    },
    async sources(signal?: AbortSignal) {
      return TimeSourceViewSchema.parse(await get("/time/sources", signal));
    },
    async saveConnection(body: SaveClockifyConnection, key: string) {
      return TimeSourceConnectionSchema.parse(
        await write("/time/sources/clockify", "PUT", body, key)
      );
    },
    async test(key: string) {
      return TestTimeSourceResultSchema.parse(
        await write("/time/sources/clockify/test", "POST", {}, key)
      );
    },
    async providerUsers(signal?: AbortSignal) {
      return ClockifyUsersResultSchema.parse(await get("/time/sources/clockify/users", signal));
    },
    async setLink(staffId: string, body: SetTimeStaffLink, key: string) {
      return TimeStaffLinkResultSchema.parse(
        await write(`/time/sources/links/${encodeURIComponent(staffId)}`, "PUT", body, key)
      );
    },
    async sync(month: string | undefined, key: string) {
      return TimeSyncResultSchema.parse(
        await write("/time/sources/clockify/sync", "POST", month ? { month } : {}, key)
      );
    },
  };
}

export type WorkingTimeClient = ReturnType<typeof createWorkingTimeClient>;
