import { vi } from "vitest";
import type { InitiativeHistory, InitiativeList, InitiativeView } from "@corely/contracts";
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
    },
  ],
  people: [mila],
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
    ...overrides,
  };
}
