import { vi } from "vitest";
import type {
  AgendaItemView,
  MeetingActionList,
  MeetingActionView,
  MeetingAgendaDraft,
  MeetingDecisionHit,
  MeetingDecisionSearch,
  MeetingDecisionView,
  MeetingMinutesDraft,
  MeetingMinutesOverview,
  MeetingMinutesView,
  MeetingPreviousActions,
  TeamMeetingAccess,
  TeamMeetingDetail,
  TeamMeetingList,
  TeamMeetingPerson,
  TeamMeetingSummary,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";

export const meetingId = "3a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const nextMeetingId = "4a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const previousMeetingId = "2a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const lenaId = "1b1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const benId = "2b1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const miraId = "3b1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const budgetItemId = "1c1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const hiringItemId = "2c1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const officeItemId = "3c1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const decisionId = "1d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const correctionId = "2d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const actionId = "1e1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const taskId = "1f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const otherTaskId = "2f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

export const lena: TeamMeetingPerson = { staffId: lenaId, displayName: "Lena", archived: false };
export const ben: TeamMeetingPerson = { staffId: benId, displayName: "Ben", archived: false };
export const mira: TeamMeetingPerson = { staffId: miraId, displayName: "Mira", archived: true };

export const agendaItem = (overrides: Partial<AgendaItemView> = {}): AgendaItemView => ({
  id: budgetItemId,
  title: "Budget review",
  ownerStaffId: benId,
  notes: "Bring the first quarter numbers",
  link: {
    kind: "procedure",
    id: "procedure-budget",
    status: "available",
    title: "Budget checklist",
  },
  state: "ACCEPTED",
  done: false,
  addedByStaffId: lenaId,
  createdAt: "2027-01-04T09:00:00.000Z",
  owner: ben,
  addedBy: lena,
  canEdit: true,
  ...overrides,
});

/** What the organizer may do while the meeting is open. */
export const organizerAccess: TeamMeetingAccess = {
  canManage: false,
  canEdit: true,
  canPropose: true,
  canRecordDecisions: true,
  canCorrectDecisions: false,
  canClose: true,
  canDelete: true,
  canCopy: true,
  assistance: false,
};
/** What a participant who does not organize may do while the meeting is open. */
export const participantAccess: TeamMeetingAccess = {
  ...organizerAccess,
  canEdit: false,
  canClose: false,
  canDelete: false,
  canCopy: false,
};

/** Ben recorded it about the budget item; the organizer may still change it. */
export const decision = (overrides: Partial<MeetingDecisionView> = {}): MeetingDecisionView => ({
  id: decisionId,
  agendaItemId: budgetItemId,
  text: "Hire one temp for Friday",
  recordedAt: "2027-02-01T09:20:00.000Z",
  updatedAt: "2027-02-01T09:20:00.000Z",
  correctsDecisionId: null,
  recordedBy: ben,
  canEdit: true,
  ...overrides,
});

/** Lena's correction of that decision, added after the meeting was closed. */
export const correction = (overrides: Partial<MeetingDecisionView> = {}): MeetingDecisionView =>
  decision({
    id: correctionId,
    text: "Two temps, not one",
    recordedAt: "2027-02-02T08:00:00.000Z",
    updatedAt: "2027-02-02T08:00:00.000Z",
    correctsDecisionId: decisionId,
    recordedBy: lena,
    canEdit: false,
    ...overrides,
  });

/** A task in Tasks that follows from the budget item, as someone with Tasks access sees it. */
export const action = (overrides: Partial<MeetingActionView> = {}): MeetingActionView => ({
  id: actionId,
  agendaItemId: budgetItemId,
  decisionId: null,
  createdBy: lena,
  createdAt: "2027-02-01T09:30:00.000Z",
  task: {
    availability: "available",
    taskId,
    title: "Book the temp",
    status: "OPEN",
    owner: ben,
    dueAt: "2027-02-05T16:00:00.000Z",
  },
  ...overrides,
});

export const actionList = (overrides: Partial<MeetingActionList> = {}): MeetingActionList => ({
  items: [],
  access: { canCreate: true, canLink: true },
  ...overrides,
});

/** Lena organizes; Ben suggested the last item, which links a document Lena cannot open. */
export const meetingDetail = (overrides: Partial<TeamMeetingDetail> = {}): TeamMeetingDetail => ({
  id: meetingId,
  workspaceId: "workspace-1",
  version: 4,
  title: "Weekly sync",
  startsAt: "2027-02-01T09:00:00.000Z",
  durationMinutes: 45,
  previousMeetingId: null,
  createdAt: "2027-01-04T09:00:00.000Z",
  updatedAt: "2027-01-05T09:00:00.000Z",
  organizer: lena,
  participants: [lena, ben, mira],
  agenda: [
    agendaItem(),
    agendaItem({
      id: hiringItemId,
      title: "Hiring update",
      ownerStaffId: null,
      owner: null,
      notes: null,
      link: null,
      done: true,
    }),
    agendaItem({
      id: officeItemId,
      title: "Office move",
      ownerStaffId: null,
      owner: null,
      notes: null,
      link: { kind: "document", status: "unavailable" },
      state: "PROPOSED",
      addedByStaffId: benId,
      addedBy: ben,
    }),
  ],
  status: "OPEN",
  closedAt: null,
  decisions: [],
  actionCount: 0,
  minutesCount: 0,
  viewerStaffId: lenaId,
  access: organizerAccess,
  ...overrides,
});

/** The meeting after Lena closed it: nothing is editable, decisions can be corrected. */
export const closedMeeting = (overrides: Partial<TeamMeetingDetail> = {}): TeamMeetingDetail => {
  const meeting = meetingDetail();
  return {
    ...meeting,
    version: 6,
    status: "CLOSED",
    closedAt: "2027-02-01T10:00:00.000Z",
    agenda: meeting.agenda.map((item) => ({ ...item, canEdit: false })),
    decisions: [decision({ canEdit: false })],
    access: {
      canManage: false,
      canEdit: false,
      canPropose: false,
      canRecordDecisions: false,
      canCorrectDecisions: true,
      canClose: false,
      canDelete: true,
      canCopy: true,
      assistance: false,
    },
    ...overrides,
  };
};

/** The same meeting as Ben reads it: he may suggest items and change his own suggestion. */
export const participantView = (overrides: Partial<TeamMeetingDetail> = {}): TeamMeetingDetail => {
  const meeting = meetingDetail();
  return {
    ...meeting,
    agenda: meeting.agenda.map((item) => ({ ...item, canEdit: item.id === officeItemId })),
    viewerStaffId: benId,
    access: participantAccess,
    ...overrides,
  };
};

export const meetingSummary = (
  overrides: Partial<TeamMeetingSummary> = {}
): TeamMeetingSummary => ({
  id: meetingId,
  version: 4,
  title: "Weekly sync",
  startsAt: "2027-02-01T09:00:00.000Z",
  durationMinutes: 45,
  organizer: lena,
  participantCount: 3,
  agendaItemCount: 5,
  openAgendaItemCount: 3,
  previousMeetingId: null,
  status: "OPEN",
  decisionCount: 0,
  actionCount: 0,
  ...overrides,
});

export const meetingList = (overrides: Partial<TeamMeetingList> = {}): TeamMeetingList => ({
  items: [
    meetingSummary(),
    meetingSummary({
      id: nextMeetingId,
      title: "Quarter planning",
      startsAt: "2027-03-01T13:30:00.000Z",
      durationMinutes: null,
      organizer: mira,
      participantCount: 1,
      agendaItemCount: 0,
      openAgendaItemCount: 0,
    }),
  ],
  page: 1,
  pageSize: 25,
  total: 2,
  access: { canManage: false, canCreate: true },
  viewerStaffId: lenaId,
  ...overrides,
});

/** One entry of the decision search: Ben's decision in the closed weekly sync. */
export const decisionHit = (overrides: Partial<MeetingDecisionHit> = {}): MeetingDecisionHit => ({
  decisionId,
  meetingId,
  meetingTitle: "Weekly sync",
  meetingStartsAt: "2027-02-01T09:00:00.000Z",
  meetingStatus: "CLOSED",
  agendaItemId: budgetItemId,
  agendaItemTitle: "Budget review",
  text: "Hire one temp for Friday",
  recordedBy: ben,
  recordedAt: "2027-02-01T09:20:00.000Z",
  correctsDecisionId: null,
  correctedByDecisionId: null,
  ...overrides,
});

export const decisionSearch = (
  overrides: Partial<MeetingDecisionSearch> = {}
): MeetingDecisionSearch => ({
  items: [decisionHit()],
  page: 1,
  pageSize: 25,
  total: 1,
  ...overrides,
});

/** What is still open from the meeting this one was copied from. */
export const previousActions = (
  overrides: Partial<MeetingPreviousActions> = {}
): MeetingPreviousActions => ({
  previous: {
    meetingId: previousMeetingId,
    title: "Weekly sync",
    startsAt: "2027-01-25T09:00:00.000Z",
  },
  items: [action()],
  unavailableCount: 0,
  ...overrides,
});

/** Two suggestions from the previous meeting: an unfinished item and an open task. */
export const agendaDraft = (): Extract<MeetingAgendaDraft, { status?: "drafted" }> => ({
  status: "drafted",
  sourceMeetingId: previousMeetingId,
  generatedAt: "2027-02-01T08:30:00.000Z",
  items: [
    {
      title: "Parking permits",
      notes: "Carried over from last week",
      source: { kind: "agenda-item", id: officeItemId, text: "Parking" },
      unconfirmed: true,
    },
    {
      title: "Status of the temp booking",
      notes: null,
      source: { kind: "action", id: actionId, text: "Book the temp" },
      unconfirmed: true,
    },
  ],
});

/** One decision and one task suggested from the notes on the budget item. */
export const minutesDraft = (): Extract<MeetingMinutesDraft, { status?: "drafted" }> => {
  const source = {
    agendaItemId: budgetItemId,
    agendaItemTitle: "Budget review",
    excerpt: "Bring the first quarter numbers",
  };
  return {
    status: "drafted",
    meetingVersion: 4,
    generatedAt: "2027-02-01T09:40:00.000Z",
    decisions: [
      { agendaItemId: budgetItemId, text: "Review the numbers monthly", source, unconfirmed: true },
    ],
    actions: [
      { agendaItemId: budgetItemId, title: "Collect the numbers", source, unconfirmed: true },
    ],
  };
};

export const sentMinutes = (overrides: Partial<MeetingMinutesView> = {}): MeetingMinutesView => ({
  id: "1a2c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
  text: "Minutes: Weekly sync\nWe hire one temp.",
  sentAt: "2027-02-01T11:00:00.000Z",
  sentBy: lena,
  recipients: [ben],
  ...overrides,
});

/** The closed meeting as Lena, who may send, sees it before anything was sent. */
export const minutesOverview = (
  overrides: Partial<MeetingMinutesOverview> = {}
): MeetingMinutesOverview => ({
  meetingVersion: 6,
  recipients: [ben],
  notReached: [{ person: mira, reason: "archived" }],
  sent: [],
  access: { canSend: true },
  ...overrides,
});

export function mockClient(overrides: Partial<TeamMeetingsClient> = {}): TeamMeetingsClient {
  return {
    list: vi.fn(async () => meetingList()),
    staffOptions: vi.fn(async () => ({
      items: [
        { id: benId, displayName: "Ben" },
        { id: lenaId, displayName: "Lena" },
      ],
    })),
    detail: vi.fn(async () => meetingDetail()),
    create: vi.fn(async () => meetingDetail()),
    update: vi.fn(async () => meetingDetail({ version: 5 })),
    copy: vi.fn(async () => meetingDetail({ id: nextMeetingId, previousMeetingId: meetingId })),
    addItem: vi.fn(async () => meetingDetail({ version: 5 })),
    reorderAgenda: vi.fn(async () => meetingDetail({ version: 5 })),
    updateItem: vi.fn(async () => meetingDetail({ version: 5 })),
    acceptItem: vi.fn(async () => meetingDetail({ version: 5 })),
    removeItem: vi.fn(async () => meetingDetail({ version: 5 })),
    recordDecision: vi.fn(async () => meetingDetail({ version: 5, decisions: [decision()] })),
    updateDecision: vi.fn(async () => meetingDetail({ version: 5, decisions: [decision()] })),
    correctDecision: vi.fn(async () =>
      closedMeeting({ version: 7, decisions: [decision({ canEdit: false }), correction()] })
    ),
    close: vi.fn(async () => closedMeeting()),
    remove: vi.fn(async () => ({ id: meetingId, deleted: true as const })),
    actions: vi.fn(async () => actionList()),
    createAction: vi.fn(async () => actionList({ items: [action()] })),
    linkAction: vi.fn(async () => actionList({ items: [action()] })),
    searchDecisions: vi.fn(async () => decisionSearch()),
    previousActions: vi.fn(async () => previousActions({ previous: null, items: [] })),
    draftAgenda: vi.fn(async () => agendaDraft()),
    draftMinutes: vi.fn(async () => minutesDraft()),
    minutes: vi.fn(async () => minutesOverview({ access: { canSend: false } })),
    sendMinutes: vi.fn(async () => minutesOverview({ meetingVersion: 7, sent: [sentMinutes()] })),
    documentUrl: vi.fn(async () => "https://files.example.test/agenda.pdf"),
    ...overrides,
  };
}
