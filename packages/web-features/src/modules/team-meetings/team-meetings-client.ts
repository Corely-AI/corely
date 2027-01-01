import type { ApiClient } from "@corely/auth-client";
import {
  GetDownloadUrlOutputSchema,
  TeamMeetingDetailSchema,
  TeamMeetingListSchema,
  TeamMeetingStaffOptionsSchema,
  type AddAgendaItem,
  type CopyTeamMeeting,
  type CreateTeamMeeting,
  type ListTeamMeetingsQuery,
  type ReorderAgenda,
  type UpdateAgendaItem,
  type UpdateTeamMeeting,
} from "@corely/contracts";

export interface TeamMeetingListFilter {
  q: string;
  when: ListTeamMeetingsQuery["when"];
  page: number;
  /** Defaults to 25 rows. */
  pageSize?: number;
}

/** Internal meeting records under `/team-meetings`; every command carries an Idempotency-Key. */
export function createTeamMeetingsClient(api: Pick<ApiClient, "request">, workspaceId: string) {
  async function request(
    path: string,
    options: RequestInit = {},
    signal?: AbortSignal,
    key?: string
  ): Promise<unknown> {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request<unknown>(
      path,
      { ...options, headers: { ...options.headers, "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal, idempotencyKey: key }
    );
  }
  const id = encodeURIComponent;
  const root = "/team-meetings";
  const meeting = (meetingId: string) => `${root}/${id(meetingId)}`;
  const item = (meetingId: string, itemId: string) => `${meeting(meetingId)}/agenda/${id(itemId)}`;
  /** Every command answers with the meeting as the reader sees it after the change. */
  const send = async (
    method: "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    body: unknown,
    key: string
  ) =>
    TeamMeetingDetailSchema.parse(
      await request(
        path,
        { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
        undefined,
        key
      )
    );
  return {
    list: async (filter: TeamMeetingListFilter, signal: AbortSignal) => {
      const params = new URLSearchParams({
        when: filter.when,
        page: String(filter.page),
        pageSize: String(filter.pageSize ?? 25),
      });
      if (filter.q.trim()) {
        params.set("q", filter.q.trim());
      }
      return TeamMeetingListSchema.parse(await request(`${root}?${params}`, {}, signal));
    },
    staffOptions: async (signal?: AbortSignal) =>
      TeamMeetingStaffOptionsSchema.parse(await request(`${root}/staff-options`, {}, signal)),
    detail: async (meetingId: string, signal: AbortSignal) =>
      TeamMeetingDetailSchema.parse(await request(meeting(meetingId), {}, signal)),
    create: (body: CreateTeamMeeting, key: string) => send("POST", root, body, key),
    update: (meetingId: string, body: UpdateTeamMeeting, key: string) =>
      send("PATCH", meeting(meetingId), body, key),
    /** Starts the next meeting of the series and answers with that new meeting. */
    copy: (meetingId: string, body: CopyTeamMeeting, key: string) =>
      send("POST", `${meeting(meetingId)}/copy`, body, key),
    addItem: (meetingId: string, body: AddAgendaItem, key: string) =>
      send("POST", `${meeting(meetingId)}/agenda`, body, key),
    reorderAgenda: (meetingId: string, body: ReorderAgenda, key: string) =>
      send("PUT", `${meeting(meetingId)}/agenda/order`, body, key),
    updateItem: (meetingId: string, itemId: string, body: UpdateAgendaItem, key: string) =>
      send("PATCH", item(meetingId, itemId), body, key),
    acceptItem: (meetingId: string, itemId: string, expectedVersion: number, key: string) =>
      send("POST", `${item(meetingId, itemId)}/accept`, { expectedVersion }, key),
    removeItem: (meetingId: string, itemId: string, expectedVersion: number, key: string) =>
      send("DELETE", item(meetingId, itemId), { expectedVersion }, key),
    /** A short-lived link from Documents, which checks the reader again. */
    documentUrl: async (documentId: string) => {
      const { url } = GetDownloadUrlOutputSchema.parse(
        await request(`/documents/${id(documentId)}/download-url`)
      );
      if (!/^https?:\/\//i.test(url)) {
        throw new Error("Unexpected document link");
      }
      return url;
    },
  };
}
export type TeamMeetingsClient = ReturnType<typeof createTeamMeetingsClient>;
