import { vi } from "vitest";
import type {
  MyShiftsView,
  RosterPublishPreview,
  ShiftsBookingExceptionList,
} from "@corely/contracts";
import type { ShiftsPublicationClient } from "./shifts-publication-client";
import { periodId } from "./shifts-fixtures";

const shiftA = "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const shiftB = "8f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const shiftC = "af1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

export const preview = (overrides: Partial<RosterPublishPreview> = {}): RosterPublishPreview => ({
  periodId,
  draftVersion: 3,
  nextVersion: 2,
  hasUnpublishedChanges: true,
  changeSummary: {
    previousVersion: 1,
    staff: [
      { staffId: "staff-anna", added: [shiftA], removed: [], changed: [shiftC] },
      { staffId: "staff-unknown", added: [], removed: [shiftB], changed: [] },
    ],
    openShifts: { added: [shiftB], removed: [], changed: [] },
    totals: { added: 2, removed: 1, changed: 1 },
  },
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  ...overrides,
});

export const exceptionList = (
  overrides: Partial<ShiftsBookingExceptionList> = {}
): ShiftsBookingExceptionList => ({
  periodId,
  publishedVersion: 2,
  bookingConstraint: "PUBLISHED_SHIFTS",
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  items: [
    {
      staffId: "staff-anna",
      staffDisplayName: "Anna",
      commitmentId: "booking-1",
      kind: "booking",
      startAt: "2026-12-07T14:30:00.000Z",
      endAt: "2026-12-07T15:30:00.000Z",
    },
  ],
  truncated: false,
  ...overrides,
});

export const myShiftsView = (overrides: Partial<MyShiftsView> = {}): MyShiftsView => ({
  linked: true,
  from: "2026-12-07",
  to: "2026-12-20",
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  periods: [
    {
      periodId,
      name: "Week 50",
      timezone: "Europe/Berlin",
      startDate: "2026-12-07",
      endDate: "2026-12-13",
      publishedVersion: 2,
      previousVersion: 1,
      publishedAt: "2026-12-05T09:00:00.000Z",
      shifts: [
        {
          id: shiftA,
          date: "2026-12-07",
          startTime: "09:00",
          endTime: "13:00",
          startsAt: "2026-12-07T08:00:00.000Z",
          endsAt: "2026-12-07T12:00:00.000Z",
          label: "Front desk",
          note: "Bring the keys",
          change: "CHANGED",
        },
        {
          id: shiftC,
          date: "2026-12-08",
          startTime: "22:00",
          endTime: "06:00",
          startsAt: "2026-12-08T21:00:00.000Z",
          endsAt: "2026-12-09T05:00:00.000Z",
          label: "Night cover",
          note: null,
          change: "ADDED",
        },
      ],
      removedShifts: [
        {
          id: shiftB,
          date: "2026-12-09",
          startTime: "09:00",
          endTime: "17:00",
          startsAt: "2026-12-09T08:00:00.000Z",
          endsAt: "2026-12-09T16:00:00.000Z",
          label: "Late desk",
        },
      ],
    },
  ],
  ...overrides,
});

export function mockPublicationClient(
  overrides: Partial<ShiftsPublicationClient> = {}
): ShiftsPublicationClient {
  return {
    publishPreview: vi.fn(async () => preview()),
    bookingExceptions: vi.fn(async () => exceptionList()),
    settings: vi.fn(async () => ({
      version: 2,
      bookingConstraint: "PUBLISHED_SHIFTS" as const,
      updatedAt: "2026-12-04T10:00:00.000Z",
      updatedByUserId: "manager",
    })),
    updateSettings: vi.fn(),
    myShifts: vi.fn(async () => myShiftsView()),
    myPreferences: vi.fn(async () => ({
      version: 1,
      publicationNotifications: true,
      updatedAt: null,
    })),
    updateMyPreferences: vi.fn(async () => ({
      version: 2,
      publicationNotifications: false,
      updatedAt: "2026-12-05T10:00:00.000Z",
    })),
    ...overrides,
  };
}
