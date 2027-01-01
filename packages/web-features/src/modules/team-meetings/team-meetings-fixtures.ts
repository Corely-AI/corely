import { vi } from "vitest";
import type {
  AgendaItemView,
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
  viewerStaffId: lenaId,
  access: { canManage: false, canEdit: true, canPropose: true },
  ...overrides,
});

/** The same meeting as Ben reads it: he may suggest items and change his own suggestion. */
export const participantView = (overrides: Partial<TeamMeetingDetail> = {}): TeamMeetingDetail => {
  const meeting = meetingDetail();
  return {
    ...meeting,
    agenda: meeting.agenda.map((item) => ({ ...item, canEdit: item.id === officeItemId })),
    viewerStaffId: benId,
    access: { canManage: false, canEdit: false, canPropose: true },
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
    documentUrl: vi.fn(async () => "https://files.example.test/agenda.pdf"),
    ...overrides,
  };
}
