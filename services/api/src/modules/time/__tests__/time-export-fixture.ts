import type { TimeCorrection, TimeExportBatch, TimePeriod, TimeRecord } from "@corely/contracts";
import { correction, record } from "./time-test-data";
import { buildExportBatch, previousExport, type ExportItem } from "../domain/time-export";
import { approvePeriod, evaluatePeriod, openPeriod, reopenIfChanged } from "../domain/time-period";
import { deriveEffectiveRecords, evaluateRecords } from "../domain/working-time";

// Synthetic March 2026 in Europe/Berlin: the clocks jump from 02:00 CET to 03:00 CEST on
// Sunday 29 March, so wall-clock and absolute durations differ on that day.
export const MARCH = "2026-03";
export const BERLIN = "Europe/Berlin";
const STAFF = { "staff-ada": "Ada Synthetic", "staff-ben": "=Ben Synthetic" } as const;
type StaffId = keyof typeof STAFF;

const entry = (
  staffId: StaffId,
  id: string,
  start: string,
  end: string,
  type: "REGULAR" | "BREAK" = "REGULAR"
) => record(start, end, type, { providerEntryId: id, staffId });

export const adaRecords: TimeRecord[] = [
  entry("staff-ada", "ada-1", "2026-03-02T07:00:00Z", "2026-03-02T15:30:00Z"),
  entry("staff-ada", "ada-2", "2026-03-02T11:00:00Z", "2026-03-02T11:30:00Z", "BREAK"),
  // 01:00 CET → 05:00 CEST is three real hours.
  entry("staff-ada", "ada-3", "2026-03-29T00:00:00Z", "2026-03-29T03:00:00Z"),
  // 22:00 → 02:00 CEST crosses midnight and stays on 31 March.
  entry("staff-ada", "ada-4", "2026-03-31T20:00:00Z", "2026-04-01T00:00:00Z"),
];
export const benRecords: TimeRecord[] = [
  entry("staff-ben", "ben-1", "2026-03-27T08:00:00Z", "2026-03-27T16:00:00Z"),
  entry("staff-ben", "ben-2", "2026-03-27T11:00:00Z", "2026-03-27T11:45:00Z", "BREAK"),
];

const decided = (partial: Partial<TimeCorrection>) =>
  correction({ staffId: "staff-ada", basedOnRevision: 1, ...partial });

/** Corrections approved after the first export: Ada worked longer on 2 March and on 30 March. */
export const adaSecondRound: TimeCorrection[] = [
  decided({
    id: "corr-extend",
    recordId: "clockify:ada-1",
    proposed: { startAt: "2026-03-02T07:00:00Z", endAt: "2026-03-02T16:00:00Z", type: "REGULAR" },
    decidedAt: "2026-04-02T09:00:00.000Z",
  }),
  decided({
    id: "corr-add",
    kind: "add",
    recordId: null,
    proposed: { startAt: "2026-03-30T06:00:00Z", endAt: "2026-03-30T10:15:00Z", type: "REGULAR" },
    decidedAt: "2026-04-02T09:05:00.000Z",
  }),
];
/** Third round: the added interval on 30 March turns out to be a duplicate and is voided. */
export const adaThirdRound: TimeCorrection[] = [
  ...adaSecondRound,
  decided({
    id: "corr-void",
    kind: "void",
    recordId: "manual:corr-add",
    decidedAt: "2026-04-05T09:00:00.000Z",
  }),
];

export function approve(
  period: TimePeriod,
  staffId: StaffId,
  records: TimeRecord[],
  corrections: TimeCorrection[],
  now: string
) {
  const effective = deriveEffectiveRecords(records, corrections);
  const evaluation = evaluatePeriod({
    staffId,
    month: MARCH,
    timeZone: BERLIN,
    effective,
    views: evaluateRecords(effective, BERLIN),
    corrections,
  });
  return approvePeriod(
    period,
    evaluation,
    { version: period.version, contentHash: evaluation.contentHash, acknowledgedWarnings: [] },
    { workspaceId: "ws", reviewerUserId: "reviewer-1", ownPeriod: false, now }
  );
}

/** Three batches: first export, adjustment after re-approval, then a reversing adjustment. */
export function exportScenario() {
  const ada1 = approve(
    openPeriod("ws", "staff-ada", MARCH),
    "staff-ada",
    adaRecords,
    [],
    "2026-04-01T08:00:00.000Z"
  );
  const ben1 = approve(
    openPeriod("ws", "staff-ben", MARCH),
    "staff-ben",
    benRecords,
    [],
    "2026-04-01T08:01:00.000Z"
  );
  const batches: TimeExportBatch[] = [];
  const build = (id: string, createdAt: string, items: ExportItem[]) => {
    const batch = buildExportBatch({
      id,
      workspaceId: "ws",
      month: MARCH,
      sequence: batches.length + 1,
      timeZone: BERLIN,
      createdBy: "exporter-1",
      createdAt,
      items,
    });
    batches.push(batch);
    return batch;
  };
  const first = build("11111111-1111-4111-8111-111111111111", "2026-04-01T10:00:00.000Z", [
    { snapshot: ada1.snapshot, staffName: STAFF["staff-ada"], previous: null },
    { snapshot: ben1.snapshot, staffName: STAFF["staff-ben"], previous: null },
  ]);
  const ZONED = (hash: string) => ({ hash, timeZone: "Europe/Berlin" });
  const reopen = (period: TimePeriod, at: string) =>
    reopenIfChanged(period, ZONED("old"), ZONED("new"), "correctionApproved", {
      actorUserId: "reviewer-1",
      now: at,
    }) as TimePeriod;
  const ada2 = approve(
    reopen(ada1.period, "2026-04-02T09:00:00.000Z"),
    "staff-ada",
    adaRecords,
    adaSecondRound,
    "2026-04-02T10:00:00.000Z"
  );
  const second = build("22222222-2222-4222-8222-222222222222", "2026-04-02T11:00:00.000Z", [
    {
      snapshot: ada2.snapshot,
      staffName: STAFF["staff-ada"],
      previous: { export: previousExport(batches, "staff-ada")!, snapshot: ada1.snapshot },
    },
  ]);
  const ada3 = approve(
    reopen(ada2.period, "2026-04-05T09:00:00.000Z"),
    "staff-ada",
    adaRecords,
    adaThirdRound,
    "2026-04-05T10:00:00.000Z"
  );
  const third = build("33333333-3333-4333-8333-333333333333", "2026-04-05T11:00:00.000Z", [
    {
      snapshot: ada3.snapshot,
      staffName: STAFF["staff-ada"],
      previous: { export: previousExport(batches, "staff-ada")!, snapshot: ada2.snapshot },
    },
  ]);
  return { first, second, third, snapshots: { ada1, ada2, ada3, ben1 } };
}
