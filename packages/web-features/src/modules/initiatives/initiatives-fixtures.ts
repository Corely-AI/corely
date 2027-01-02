import { vi } from "vitest";
import type {
  InitiativeHistory,
  InitiativeList,
  InitiativeTasks,
  InitiativeView,
  Milestone,
} from "@corely/contracts";
import type { InitiativesClient } from "./initiatives-client";

export const initiativeId = "6f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const userId = "user-manager";
export const olivia = {
  staffId: "11111111-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
  displayName: "Olivia Owner",
  archived: false,
};
export const mila = {
  staffId: "22222222-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
  displayName: "Mila Member",
  archived: false,
};
export const leaver = {
  staffId: "33333333-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
  displayName: "Lea Leaver",
  archived: true,
};

export const initiativeView = (overrides: Partial<InitiativeView> = {}): InitiativeView => ({
  id: initiativeId,
  version: 2,
  name: "Move the studio",
  description: "Lease ends in summer",
  ownerStaffId: olivia.staffId,
  memberStaffIds: [mila.staffId],
  startDate: null,
  targetDate: "2027-06-30",
  status: "ACTIVE",
  createdAt: "2027-01-02T09:00:00.000Z",
  updatedAt: "2027-01-03T09:00:00.000Z",
  completedAt: null,
  archivedAt: null,
  milestones: [],
  owner: olivia,
  members: [mila],
  access: { canManage: true },
  ...overrides,
});

export const initiativeList = (overrides: Partial<InitiativeList> = {}): InitiativeList => ({
  items: [
    {
      id: initiativeId,
      version: 2,
      name: "Move the studio",
      status: "ACTIVE",
      startDate: null,
      targetDate: "2027-06-30",
      updatedAt: "2027-01-03T09:00:00.000Z",
      archivedAt: null,
      owner: olivia,
      memberCount: 1,
    },
  ],
  page: 1,
  pageSize: 25,
  total: 1,
  access: { canManage: true },
  ...overrides,
});

export const initiativeHistory = (): InitiativeHistory => ({
  items: [
    {
      initiativeId,
      version: 2,
      kind: "UPDATED",
      at: "2027-01-03T09:00:00.000Z",
      actorUserId: "someone-else",
      changes: [{ field: "status", from: "PLANNED", to: "ACTIVE" }],
      membersAdded: [mila.staffId],
      membersRemoved: [],
      milestone: null,
    },
    {
      initiativeId,
      version: 1,
      kind: "CREATED",
      at: "2027-01-02T09:00:00.000Z",
      actorUserId: userId,
      changes: [],
      membersAdded: [],
      membersRemoved: [],
      milestone: null,
    },
  ],
  people: [mila],
});

export const lease: Milestone = {
  id: "44444444-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
  name: "Sign lease",
  targetDate: "2027-02-01",
  reachedAt: null,
};
export const opening: Milestone = {
  id: "55555555-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
  name: "Open doors",
  targetDate: null,
  reachedAt: "2027-01-03T09:00:00.000Z",
};
export const callTask = {
  id: "66666666-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
  milestoneId: lease.id,
  title: "Call the landlord",
  status: "OPEN",
  dueAt: "2027-01-20T09:00:00.000Z",
  overdue: false,
  ownerName: "Mila Member",
  ownerArchived: false,
} as const;
export const initiativeTasks = (overrides: Partial<InitiativeTasks> = {}): InitiativeTasks => ({
  available: true,
  timezone: "UTC",
  items: [callTask],
  progress: [
    { milestoneId: lease.id, open: 1, completed: 0, overdue: 0 },
    { milestoneId: opening.id, open: 0, completed: 0, overdue: 0 },
  ],
  hidden: [],
  access: { canCreate: true, canLink: true },
  ...overrides,
});

export function mockClient(overrides: Partial<InitiativesClient> = {}): InitiativesClient {
  return {
    list: vi.fn(async () => initiativeList()),
    detail: vi.fn(async () => initiativeView()),
    history: vi.fn(async () => initiativeHistory()),
    staffOptions: vi.fn(async () => ({
      items: [olivia, mila].map(({ staffId, displayName }) => ({ staffId, displayName })),
    })),
    command: vi.fn(async () => initiativeView()),
    tasks: vi.fn(async () => initiativeTasks()),
    createTask: vi.fn(async () => initiativeTasks()),
    linkTask: vi.fn(async () => initiativeTasks()),
    unlinkTask: vi.fn(async () => initiativeTasks({ items: [] })),
    draftProgress: vi.fn(async () => ({ status: "insufficient" as const })),
    searchTasks: vi.fn(async () => ({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      capabilities: { manage: true, completeOwn: true },
    })),
    taskAssignees: vi.fn(async () => [{ id: mila.staffId, displayName: "Mila Member" }]),
    ...overrides,
  };
}
