import { vi } from "vitest";
import type {
  ClaimableShiftList,
  OperationalRequest,
  ShiftRequestDraft,
  SwapOptions,
} from "@corely/contracts";
import type { ShiftRequestsClient } from "./shift-requests-client";
import { periodId } from "./shifts-fixtures";

export const openShiftId = "1f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const myShiftId = "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const benShiftId = "2f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const requestId = "3f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

export const claimableList = (overrides: Partial<ClaimableShiftList> = {}): ClaimableShiftList => ({
  linked: true,
  from: "2026-12-07",
  to: "2026-12-20",
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  items: [
    {
      periodId,
      periodName: "Week 50",
      timezone: "Europe/Berlin",
      publicationVersion: 2,
      shift: {
        id: openShiftId,
        date: "2026-12-10",
        startTime: "14:00",
        endTime: "20:00",
        startsAt: "2026-12-10T13:00:00.000Z",
        endsAt: "2026-12-10T19:00:00.000Z",
        label: "Bar",
      },
      warnings: ["OUTSIDE_WORKING_PATTERN"],
    },
  ],
  ...overrides,
});

export const swapOptions = (overrides: Partial<SwapOptions> = {}): SwapOptions => ({
  periodId,
  publicationVersion: 2,
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  shift: {
    id: myShiftId,
    date: "2026-12-07",
    startTime: "09:00",
    endTime: "13:00",
    startsAt: "2026-12-07T08:00:00.000Z",
    endsAt: "2026-12-07T12:00:00.000Z",
    label: "Front desk",
  },
  colleagues: [
    {
      staffId: "staff-ben",
      displayName: "Ben",
      shifts: [
        {
          id: benShiftId,
          date: "2026-12-11",
          startTime: "09:00",
          endTime: "13:00",
          startsAt: "2026-12-11T08:00:00.000Z",
          endsAt: "2026-12-11T12:00:00.000Z",
          label: "Front desk",
        },
      ],
    },
    { staffId: "staff-cara", displayName: "Cara", shifts: [] },
  ],
  ...overrides,
});

export const submittedRequest = (draft: ShiftRequestDraft): OperationalRequest => ({
  id: requestId,
  kind: draft.kind,
  status: "SUBMITTED",
  updatedAt: "2026-12-05T10:00:00.000Z",
  draft,
  version: 2,
  createdAt: "2026-12-05T10:00:00.000Z",
  submittedAt: "2026-12-05T10:00:00.000Z",
  withdrawnAt: null,
  attachments: [],
  canReadPolicy: false,
  review: [],
  application: null,
  procedure: null,
});

export function mockRequestsClient(
  overrides: Partial<ShiftRequestsClient> = {}
): ShiftRequestsClient {
  return {
    openShifts: vi.fn(async () => claimableList()),
    swapOptions: vi.fn(async () => swapOptions()),
    propose: vi.fn(async (draft: ShiftRequestDraft) => submittedRequest(draft)),
    ...overrides,
  };
}
