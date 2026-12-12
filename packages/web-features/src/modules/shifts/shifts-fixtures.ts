import { vi } from "vitest";
import type {
  RosterPeriodSummary,
  RosterPeriodView,
  RosterPublicationList,
  ShiftTemplate,
} from "@corely/contracts";
import type { ShiftsClient } from "./shifts-client";

export const periodId = "6f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const shiftA = "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const shiftB = "8f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const templateId = "9f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

export const rosterView = (overrides: Partial<RosterPeriodView> = {}): RosterPeriodView => ({
  id: periodId,
  name: "Week 50",
  timezone: "Europe/Berlin",
  startDate: "2026-12-07",
  endDate: "2026-12-09",
  status: "DRAFT",
  version: 3,
  publishedVersion: null,
  publishedAt: null,
  hasUnpublishedChanges: true,
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:00:00.000Z",
  archivedAt: null,
  shifts: [
    {
      id: shiftA,
      date: "2026-12-07",
      startTime: "09:00",
      endTime: "17:00",
      startsAt: "2026-12-07T08:00:00.000Z",
      endsAt: "2026-12-07T16:00:00.000Z",
      label: "Front desk",
      staffId: "staff-anna",
      note: "Opens the studio",
    },
    {
      id: shiftB,
      date: "2026-12-08",
      startTime: "22:00",
      endTime: "06:00",
      startsAt: "2026-12-08T21:00:00.000Z",
      endsAt: "2026-12-09T05:00:00.000Z",
      label: "Night cover",
      staffId: null,
      note: null,
    },
  ],
  access: { canManage: true, canPublish: true },
  coverageRequirements: [],
  eligibility: [],
  ...overrides,
});

export const summary = (overrides: Partial<RosterPeriodSummary> = {}): RosterPeriodSummary => {
  const view: Partial<RosterPeriodView> = rosterView();
  delete view.shifts;
  delete view.access;
  delete view.coverageRequirements;
  delete view.eligibility;
  return { ...(view as RosterPeriodSummary), shiftCount: 2, openShiftCount: 1, ...overrides };
};

export const template: ShiftTemplate = {
  id: templateId,
  name: "Weekday desk",
  version: 2,
  entries: [
    {
      id: "af1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      dayOfWeek: 1,
      startTime: "08:00",
      endTime: "16:00",
      label: "Desk",
      headcount: 1,
    },
  ],
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  archivedAt: null,
};

export function mockClient(
  overrides: Partial<ShiftsClient> = {},
  history: RosterPublicationList = { items: [] }
): ShiftsClient {
  return {
    listPeriods: vi.fn(async () => ({
      items: [summary()],
      total: 1,
      page: 1,
      pageSize: 25,
      access: { canManage: true, canPublish: true },
    })),
    period: vi.fn(async () => rosterView()),
    publications: vi.fn(async () => history),
    publication: vi.fn(),
    templates: vi.fn(async () => ({ items: [template], canManage: true })),
    staff: vi.fn(async () => ({
      items: [
        { id: "staff-anna", displayName: "Anna", archived: false },
        { id: "staff-otto", displayName: "Otto", archived: true },
      ],
    })),
    periodCommand: vi.fn(async () => rosterView()),
    templateCommand: vi.fn(),
    ...overrides,
  };
}
