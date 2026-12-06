import type { TimeCorrection, TimeEntryType, TimeRecord } from "@corely/contracts";

let sequence = 0;
export function record(
  startAt: string,
  endAt: string | null,
  type: TimeEntryType = "REGULAR",
  extra: Partial<TimeRecord> = {}
): TimeRecord {
  sequence += 1;
  const id = extra.providerEntryId ?? `e${sequence}`;
  return {
    id: `clockify:${id}`,
    workspaceId: "ws",
    staffId: "staff-1",
    provider: "clockify",
    connectionId: "conn",
    providerWorkspaceId: "cws",
    providerEntryId: id,
    providerUserId: "u1",
    firstSeenAt: "2026-11-30T00:00:00.000Z",
    lastSeenAt: "2026-11-30T00:00:00.000Z",
    removedAtSource: null,
    revisions: [
      {
        startAt,
        endAt,
        type,
        revision: 1,
        hash: "a".repeat(64),
        description: null,
        seenAt: "2026-11-30T00:00:00.000Z",
      },
    ],
    ...extra,
  };
}
export function correction(partial: Partial<TimeCorrection>): TimeCorrection {
  return {
    id: "c1",
    workspaceId: "ws",
    staffId: "staff-1",
    recordId: null,
    kind: "adjust",
    proposed: null,
    original: null,
    basedOnRevision: 1,
    reason: "Synthetic reason",
    status: "approved",
    requestedBy: "employee",
    requestedAt: "2026-11-10T10:00:00.000Z",
    decidedBy: "reviewer",
    decidedAt: "2026-11-11T10:00:00.000Z",
    decisionNote: null,
    version: 2,
    ...partial,
  };
}
