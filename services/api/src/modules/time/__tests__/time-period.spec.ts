import { describe, expect, it } from "vitest";
import type { TimeCorrection, TimeRecord } from "@corely/contracts";
import { correction, record } from "./time-test-data";
import {
  PERIOD_HISTORY_LIMIT,
  TimePeriodRuleError,
  affectedMonths,
  approvePeriod,
  evaluatePeriod,
  latestReturn,
  openPeriod,
  reopenIfChanged,
  returnPeriod,
} from "../domain/time-period";
import { deriveEffectiveRecords, evaluateRecords } from "../domain/working-time";

const BERLIN = "Europe/Berlin";
const NOW = "2026-12-01T09:00:00.000Z";
const reviewer = { workspaceId: "ws", reviewerUserId: "reviewer", ownPeriod: false, now: NOW };
const zoned = (hash: string, timeZone = BERLIN) => ({ hash, timeZone });

function evaluate(records: TimeRecord[], corrections: TimeCorrection[] = [], month = "2026-11") {
  const effective = deriveEffectiveRecords(records, corrections);
  return evaluatePeriod({
    staffId: "staff-1",
    month,
    timeZone: BERLIN,
    effective,
    views: evaluateRecords(effective, BERLIN),
    corrections,
  });
}

const ruleCode = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof TimePeriodRuleError ? error.code : String(error);
  }
  return null;
};

describe("period evaluation", () => {
  it("builds canonical content with provenance, per-day totals and a stable hash", () => {
    const records = [
      record("2026-11-02T07:00:00Z", "2026-11-02T15:00:00Z", "REGULAR", {
        providerEntryId: "a1",
      }),
      record("2026-11-02T11:00:00Z", "2026-11-02T11:30:00Z", "BREAK", { providerEntryId: "a2" }),
      // 23:30 CET on 31 October belongs to the previous month and is ignored.
      record("2026-10-31T22:30:00Z", "2026-10-31T23:30:00Z", "REGULAR", {
        providerEntryId: "a3",
      }),
      // 00:30 CET on 1 November belongs to November.
      record("2026-10-31T23:30:00Z", "2026-11-01T00:30:00Z", "REGULAR", {
        providerEntryId: "a4",
      }),
    ];
    const first = evaluate(records);
    expect(first.content).toMatchObject({
      schemaVersion: 1,
      month: "2026-11",
      timeZone: BERLIN,
      workedSeconds: 8 * 3600 + 3600,
      breakSeconds: 1800,
    });
    // 2026-10-31T23:30Z is already 1 November in Berlin (CET, UTC+1).
    expect(first.content.days.map((day) => [day.workDate, day.workedSeconds])).toEqual([
      ["2026-11-01", 3600],
      ["2026-11-02", 8 * 3600],
    ]);
    expect(first.content.records[1]).toMatchObject({
      recordId: "clockify:a1",
      providerEntryId: "a1",
      sourceRevision: 1,
      sourceRevisionHash: "a".repeat(64),
      correctionIds: [],
      excluded: null,
    });
    expect(first.blockers).toEqual([]);
    expect(first.warnings).toEqual([]);
    expect(evaluate(records).contentHash).toBe(first.contentHash);
    expect(first.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("lists blockers: pending corrections, running, invalid and review-required records", () => {
    const base = record("2026-11-03T07:00:00Z", "2026-11-03T12:00:00Z", "REGULAR", {
      providerEntryId: "b1",
    });
    const revised: TimeRecord = {
      ...base,
      revisions: [
        ...base.revisions,
        { ...base.revisions[0], revision: 2, startAt: "2026-11-03T07:15:00Z" },
      ],
    };
    const result = evaluate(
      [
        revised,
        record("2026-11-04T07:00:00Z", null, "REGULAR", { providerEntryId: "b2" }),
        record("2026-11-05T09:00:00Z", "2026-11-05T08:00:00Z", "REGULAR", {
          providerEntryId: "b3",
        }),
        record("2026-11-06T07:00:00Z", "2026-11-06T08:00:00Z", "REGULAR", {
          providerEntryId: "b4",
        }),
      ],
      [
        correction({
          id: "applied",
          recordId: "clockify:b1",
          proposed: {
            startAt: "2026-11-03T06:00:00Z",
            endAt: "2026-11-03T12:00:00Z",
            type: "REGULAR",
          },
          basedOnRevision: 1,
        }),
        correction({
          id: "waiting",
          status: "pending",
          recordId: "clockify:b4",
          kind: "void",
          original: {
            startAt: "2026-11-06T07:00:00Z",
            endAt: "2026-11-06T08:00:00Z",
            type: "REGULAR",
          },
          decidedAt: null,
          decidedBy: null,
        }),
        // A pending correction in another month does not block November.
        correction({
          id: "december",
          status: "pending",
          kind: "add",
          proposed: {
            startAt: "2026-12-02T07:00:00Z",
            endAt: "2026-12-02T08:00:00Z",
            type: "REGULAR",
          },
        }),
      ]
    );
    expect(result.blockers.map((item) => [item.code, item.recordId ?? item.correctionId])).toEqual([
      ["pendingCorrection", "clockify:b4"],
      ["reviewRequired", "clockify:b1"],
      ["running", "clockify:b2"],
      ["invalid", "clockify:b3"],
    ]);
    expect(result.content.records.find((r) => r.recordId === "clockify:b1")).toMatchObject({
      correctionIds: ["applied"],
      sourceRevision: 2,
    });
  });

  it("warns about overlaps and breaks outside work; excluded records do not warn", () => {
    const result = evaluate([
      record("2026-11-09T07:00:00Z", "2026-11-09T12:00:00Z", "REGULAR", { providerEntryId: "o1" }),
      record("2026-11-09T11:00:00Z", "2026-11-09T14:00:00Z", "REGULAR", { providerEntryId: "o2" }),
      record("2026-11-09T18:00:00Z", "2026-11-09T18:30:00Z", "BREAK", { providerEntryId: "o3" }),
    ]);
    expect(result.warnings.map((item) => [item.code, item.recordId])).toEqual([
      ["overlapping", "clockify:o1"],
      ["overlapping", "clockify:o2"],
      ["breakOutsideWork", "clockify:o3"],
    ]);
    const voided = evaluate(
      [
        record("2026-11-09T07:00:00Z", "2026-11-09T12:00:00Z", "REGULAR", {
          providerEntryId: "o1",
        }),
        record("2026-11-09T11:00:00Z", "2026-11-09T14:00:00Z", "REGULAR", {
          providerEntryId: "o2",
        }),
      ],
      [correction({ id: "v", kind: "void", recordId: "clockify:o2" })]
    );
    expect(voided.warnings).toEqual([]);
    expect(voided.content.records[1]).toMatchObject({ excluded: "voided", countedSeconds: 0 });
  });
});

describe("excluded records and the content hash", () => {
  const voidCorrection = (id: string, recordId: string, startAt: string, endAt: string | null) =>
    correction({
      id,
      kind: "void",
      recordId,
      original: { startAt, endAt, type: "REGULAR" },
      basedOnRevision: 1,
    });

  it("never blocks or warns on voided or removed records", () => {
    // An end-before-start entry voided by the employee stays invalid but is out of the period.
    const invalid = record("2026-11-05T09:00:00Z", "2026-11-05T08:00:00Z", "REGULAR", {
      providerEntryId: "x1",
    });
    // A discarded running timer that was deleted in Clockify.
    const removedRunning = record("2026-11-06T07:00:00Z", null, "REGULAR", {
      providerEntryId: "x2",
      removedAtSource: "2026-11-20T00:00:00.000Z",
    });
    // A voided entry edited later in Clockify (review required, but voided records cannot be
    // corrected again).
    const edited = record("2026-11-09T07:00:00Z", "2026-11-09T12:00:00Z", "REGULAR", {
      providerEntryId: "x3",
    });
    edited.revisions.push({ ...edited.revisions[0], revision: 2, description: "renamed" });
    const overlapping = record("2026-11-09T08:00:00Z", "2026-11-09T09:00:00Z", "REGULAR", {
      providerEntryId: "x4",
    });
    const result = evaluate(
      [invalid, removedRunning, edited, overlapping],
      [
        voidCorrection("v1", invalid.id, "2026-11-05T09:00:00Z", "2026-11-05T08:00:00Z"),
        voidCorrection("v3", edited.id, "2026-11-09T07:00:00Z", "2026-11-09T12:00:00Z"),
      ]
    );
    expect(result.blockers).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.content.records.map((item) => [item.recordId, item.excluded])).toEqual(
      expect.arrayContaining([
        [invalid.id, "invalid"],
        [removedRunning.id, "running"],
        [edited.id, "voided"],
      ])
    );
    expect(result.content.workedSeconds).toBe(3600);
  });

  it("hashes export-relevant content only (not revision hashes or descriptions)", () => {
    const base = record("2026-11-02T07:00:00Z", "2026-11-02T15:00:00Z", "REGULAR", {
      providerEntryId: "h1",
    });
    const described = structuredClone(base);
    described.revisions.push({
      ...base.revisions[0],
      revision: 2,
      hash: "b".repeat(64),
      description: "Synthetic: stock count",
    });
    const before = evaluate([base]);
    const after = evaluate([described]);
    expect(after.content.records[0].sourceRevision).toBe(2);
    expect(after.contentHash).toBe(before.contentHash);
    const longer = record("2026-11-02T07:00:00Z", "2026-11-02T16:00:00Z", "REGULAR", {
      providerEntryId: "h1",
    });
    expect(evaluate([longer]).contentHash).not.toBe(before.contentHash);
  });

  it("names a time-zone change as the reopen reason", () => {
    const clean = evaluate([record("2026-11-02T07:00:00Z", "2026-11-02T15:00:00Z")]);
    const { period } = approvePeriod(
      openPeriod("ws", "staff-1", "2026-11"),
      clean,
      { version: 0, contentHash: clean.contentHash, acknowledgedWarnings: [] },
      reviewer
    );
    const reopened = reopenIfChanged(
      period,
      zoned(clean.contentHash),
      zoned("c".repeat(64), "UTC"),
      "sourceChanged",
      { actorUserId: null, now: NOW }
    );
    expect(reopened?.history.at(-1)).toMatchObject({ reasonCode: "timeZoneChanged" });
  });

  it("caps the history: the first event and the latest ones are kept", () => {
    const open = openPeriod("ws", "staff-1", "2026-11");
    const clean = evaluate([record("2026-11-02T07:00:00Z", "2026-11-02T15:00:00Z")]);
    const filler = Array.from({ length: PERIOD_HISTORY_LIMIT }, (_, index) => ({
      type: "returned" as const,
      at: NOW,
      by: "reviewer",
      periodVersion: index + 1,
      approvalVersion: null,
      reasonCode: null,
      note: `n${index}`,
    }));
    const full = {
      ...open,
      status: "returned" as const,
      version: PERIOD_HISTORY_LIMIT,
      history: filler,
    };
    const { period } = approvePeriod(
      full,
      clean,
      { version: PERIOD_HISTORY_LIMIT, contentHash: clean.contentHash, acknowledgedWarnings: [] },
      reviewer
    );
    expect(period.history).toHaveLength(PERIOD_HISTORY_LIMIT);
    expect(period.history[0].note).toBe("n0");
    expect(period.history[1].note).toBe("n2");
    expect(period.history.at(-1)).toMatchObject({ type: "approved" });
  });

  it("derives the months a change can affect, including the evaluation margin", () => {
    expect(affectedMonths(["2026-11-15T12:00:00Z"], BERLIN)).toEqual(["2026-11"]);
    expect(affectedMonths(["2026-11-30T12:00:00Z"], BERLIN)).toEqual(["2026-11", "2026-12"]);
    expect(affectedMonths(["2026-11-01T00:30:00Z", "2026-10-15T08:00:00Z"], BERLIN)).toEqual([
      "2026-10",
      "2026-11",
    ]);
  });
});

describe("period state machine", () => {
  const clean = evaluate([record("2026-11-02T07:00:00Z", "2026-11-02T15:00:00Z")]);
  const open = openPeriod("ws", "staff-1", "2026-11");
  const approveInput = { version: 0, contentHash: clean.contentHash, acknowledgedWarnings: [] };

  it("approves an open period into an immutable versioned snapshot", () => {
    const { period, snapshot } = approvePeriod(open, clean, approveInput, reviewer);
    expect(period).toMatchObject({ status: "approved", version: 1, latestApprovalVersion: 1 });
    expect(period.history).toEqual([
      expect.objectContaining({ type: "approved", by: "reviewer", approvalVersion: 1 }),
    ]);
    expect(snapshot).toMatchObject({
      id: "staff-1:2026-11:v1",
      approvalVersion: 1,
      snapshotHash: clean.contentHash,
      approvedBy: "reviewer",
      approvedAt: NOW,
      content: clean.content,
    });
    expect(
      ruleCode(() => approvePeriod(period, clean, { ...approveInput, version: 1 }, reviewer))
    ).toBe("already_approved");
  });

  it("refuses own, stale, blocked, changed and unacknowledged approvals", () => {
    expect(
      ruleCode(() => approvePeriod(open, clean, approveInput, { ...reviewer, ownPeriod: true }))
    ).toBe("own_period");
    expect(
      ruleCode(() => approvePeriod(open, clean, { ...approveInput, version: 3 }, reviewer))
    ).toBe("stale");
    const running = evaluate([record("2026-11-02T07:00:00Z", null)]);
    expect(
      ruleCode(() =>
        approvePeriod(
          open,
          running,
          { ...approveInput, contentHash: running.contentHash },
          reviewer
        )
      )
    ).toBe("blocked");
    expect(
      ruleCode(() =>
        approvePeriod(open, clean, { ...approveInput, contentHash: "b".repeat(64) }, reviewer)
      )
    ).toBe("content_changed");
    const overlapping = evaluate([
      record("2026-11-09T07:00:00Z", "2026-11-09T12:00:00Z", "REGULAR", { providerEntryId: "w1" }),
      record("2026-11-09T11:00:00Z", "2026-11-09T14:00:00Z", "REGULAR", { providerEntryId: "w2" }),
    ]);
    const input = { ...approveInput, contentHash: overlapping.contentHash };
    try {
      approvePeriod(
        open,
        overlapping,
        { ...input, acknowledgedWarnings: ["clockify:w1"] },
        reviewer
      );
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        code: "warnings_not_acknowledged",
        details: { warnings: [{ code: "overlapping", recordId: "clockify:w2" }] },
      });
    }
    const approved = approvePeriod(
      open,
      overlapping,
      { ...input, acknowledgedWarnings: ["clockify:w1", "clockify:w2"] },
      reviewer
    );
    expect(approved.snapshot.acknowledgedWarnings).toHaveLength(2);
  });

  it("returns with a note, re-approves later and reopens only on real changes", () => {
    const returned = returnPeriod(open, { version: 0, note: "Please add Friday." }, reviewer);
    expect(returned).toMatchObject({ status: "returned", version: 1 });
    expect(latestReturn(returned)?.note).toBe("Please add Friday.");
    expect(ruleCode(() => returnPeriod(returned, { version: 1, note: "again" }, reviewer))).toBe(
      "not_returnable"
    );
    const first = approvePeriod(returned, clean, { ...approveInput, version: 1 }, reviewer);
    expect(latestReturn(first.period)).toBeNull();
    expect(ruleCode(() => returnPeriod(first.period, { version: 2, note: "x" }, reviewer))).toBe(
      "not_returnable"
    );
    const ctx = { actorUserId: "reviewer", now: NOW };
    expect(
      reopenIfChanged(
        first.period,
        zoned(clean.contentHash),
        zoned(clean.contentHash),
        "sourceChanged",
        ctx
      )
    ).toBeNull();
    const changed = evaluate([record("2026-11-02T07:00:00Z", "2026-11-02T16:00:00Z")]);
    const reopened = reopenIfChanged(
      first.period,
      zoned(first.snapshot.snapshotHash),
      zoned(changed.contentHash),
      "correctionApproved",
      ctx
    );
    expect(reopened).toMatchObject({
      status: "changedAfterApproval",
      version: 3,
      latestApprovalVersion: 1,
    });
    expect(reopened?.history.at(-1)).toMatchObject({
      type: "reopened",
      reasonCode: "correctionApproved",
      approvalVersion: 1,
    });
    expect(reopenIfChanged(reopened!, zoned("x"), zoned("y"), "sourceChanged", ctx)).toBeNull();
    const second = approvePeriod(
      reopened!,
      changed,
      { version: 3, contentHash: changed.contentHash, acknowledgedWarnings: [] },
      reviewer
    );
    expect(second.snapshot).toMatchObject({ id: "staff-1:2026-11:v2", approvalVersion: 2 });
    expect(second.period).toMatchObject({
      status: "approved",
      version: 4,
      latestApprovalVersion: 2,
    });
    expect(second.period.history.map((item) => item.type)).toEqual([
      "returned",
      "approved",
      "reopened",
      "approved",
    ]);
  });
});
