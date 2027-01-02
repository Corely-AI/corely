import type { ApiClient } from "@corely/auth-client";
import { z } from "zod";
import {
  GetDownloadUrlOutputSchema,
  MeetingActionListSchema,
  MeetingAgendaDraftSchema,
  MeetingDecisionSearchSchema,
  MeetingMinutesDraftSchema,
  MeetingMinutesOverviewSchema,
  MeetingPreviousActionsSchema,
  TeamMeetingDetailSchema,
  TeamMeetingListSchema,
  TeamMeetingStaffOptionsSchema,
  type AddAgendaItem,
  type CopyTeamMeeting,
  type CreateMeetingAction,
  type CreateTeamMeeting,
  type LinkMeetingAction,
  type ListTeamMeetingsQuery,
  type RecordDecision,
  type ReorderAgenda,
  type SendMeetingMinutes,
  type UpdateAgendaItem,
  type UpdateDecision,
  type UpdateTeamMeeting,
} from "@corely/contracts";

const DeletedMeetingSchema = z.object({ id: z.string(), deleted: z.literal(true) });

export interface TeamMeetingListFilter {
  q: string;
  when: ListTeamMeetingsQuery["when"];
  page: number;
  /** Defaults to 25 rows. */
  pageSize?: number;
}

export interface DecisionSearchFilter {
  q: string;
  /** Instants on the start of the meeting: `from` is inclusive, `to` is exclusive. */
  from?: string;
  to?: string;
  /** Only meetings this staff member took part in. */
  participantStaffId?: string;
  page: number;
  /** Defaults to 25 entries. */
  pageSize?: number;
}

/**
 * Internal meeting records under `/team-meetings`. Every command that changes a record carries
 * an Idempotency-Key; a draft request changes nothing and carries none.
 */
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
  const decision = (meetingId: string, decisionId: string) =>
    `${meeting(meetingId)}/decisions/${id(decisionId)}`;
  const command = (
    method: "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    body: unknown,
    key: string
  ) =>
    request(
      path,
      { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      undefined,
      key
    );
  /** Most commands answer with the meeting as the reader sees it after the change. */
  const send = async (...args: Parameters<typeof command>) =>
    TeamMeetingDetailSchema.parse(await command(...args));
  /** Follow-up commands answer with the tasks of the meeting as Tasks reports them now. */
  const sendAction = async (...args: Parameters<typeof command>) =>
    MeetingActionListSchema.parse(await command(...args));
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
    recordDecision: (meetingId: string, body: RecordDecision, key: string) =>
      send("POST", `${meeting(meetingId)}/decisions`, body, key),
    /** Only while the meeting is open. */
    updateDecision: (meetingId: string, decisionId: string, body: UpdateDecision, key: string) =>
      send("PATCH", decision(meetingId, decisionId), body, key),
    /** Only once the meeting is closed: adds an entry next to the decision it corrects. */
    correctDecision: (meetingId: string, decisionId: string, text: string, key: string) =>
      send("POST", `${decision(meetingId, decisionId)}/corrections`, { text }, key),
    /** Cannot be undone: afterwards details, agenda and decisions no longer change. */
    close: (meetingId: string, expectedVersion: number, key: string) =>
      send("POST", `${meeting(meetingId)}/close`, { expectedVersion }, key),
    /** Follow-up tasks stay in Tasks; only their link to the meeting is removed. */
    remove: async (meetingId: string, expectedVersion: number, key: string) =>
      DeletedMeetingSchema.parse(
        await command("DELETE", meeting(meetingId), { expectedVersion }, key)
      ),
    /** Read from Tasks on every call; a separate request from the meeting itself. */
    actions: async (meetingId: string, signal?: AbortSignal) =>
      MeetingActionListSchema.parse(await request(`${meeting(meetingId)}/actions`, {}, signal)),
    createAction: (meetingId: string, body: CreateMeetingAction, key: string) =>
      sendAction("POST", `${meeting(meetingId)}/actions`, body, key),
    linkAction: (meetingId: string, body: LinkMeetingAction, key: string) =>
      sendAction("POST", `${meeting(meetingId)}/actions/link`, body, key),
    /** Decisions of the meetings the reader may open, newest meeting first. */
    searchDecisions: async (filter: DecisionSearchFilter, signal: AbortSignal) => {
      const params = new URLSearchParams({
        page: String(filter.page),
        pageSize: String(filter.pageSize ?? 25),
      });
      if (filter.q.trim()) {
        params.set("q", filter.q.trim());
      }
      for (const name of ["from", "to", "participantStaffId"] as const) {
        const value = filter[name];
        if (value) {
          params.set(name, value);
        }
      }
      return MeetingDecisionSearchSchema.parse(
        await request(`${root}/decisions?${params}`, {}, signal)
      );
    },
    /** The follow-up of the meeting this one was copied from that is still open in Tasks. */
    previousActions: async (meetingId: string, signal?: AbortSignal) =>
      MeetingPreviousActionsSchema.parse(
        await request(`${meeting(meetingId)}/previous-actions`, {}, signal)
      ),
    /**
     * Drafts write nothing, so they carry no idempotency key: without one the request is never
     * repeated automatically, and each click asks for one draft.
     */
    draftAgenda: async (meetingId: string, signal?: AbortSignal) =>
      MeetingAgendaDraftSchema.parse(
        await request(`${meeting(meetingId)}/assist/agenda-draft`, { method: "POST" }, signal)
      ),
    draftMinutes: async (meetingId: string, signal?: AbortSignal) =>
      MeetingMinutesDraftSchema.parse(
        await request(`${meeting(meetingId)}/assist/minutes-draft`, { method: "POST" }, signal)
      ),
    /** Who would be notified now, who cannot be, and the minutes that were sent. */
    minutes: async (meetingId: string, signal?: AbortSignal) =>
      MeetingMinutesOverviewSchema.parse(
        await request(`${meeting(meetingId)}/minutes`, {}, signal)
      ),
    /** The body has no recipients: the server notifies the participants and nobody else. */
    sendMinutes: async (meetingId: string, body: SendMeetingMinutes, key: string) =>
      MeetingMinutesOverviewSchema.parse(
        await command("POST", `${meeting(meetingId)}/minutes`, body, key)
      ),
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
