import { describe, expect, it } from "vitest";
import type { TimeCorrection, TimeRecord } from "@corely/contracts";
import { correction, record } from "./time-test-data";
import { defaultSyncWindow, localDateOf, monthWindow, startOfLocalDate } from "../domain/time-zone";
import {
  correctionTargetsIn,
  deriveEffectiveRecords,
  evaluateRecords,
  evaluationWindow,
  manualRecordId,
  summarizeDays,
} from "../domain/working-time";

const BERLIN = "Europe/Berlin";
const interval = (startAt: string) => ({
  startAt,
  endAt: new Date(Date.parse(startAt) + 3600000).toISOString(),
  type: "REGULAR" as const,
});
const evaluate = (records: TimeRecord[], corrections: TimeCorrection[] = []) =>
  evaluateRecords(deriveEffectiveRecords(records, corrections), BERLIN);

describe("time zone helpers", () => {
  it("derives Berlin work dates and month windows across DST", () => {
    expect(localDateOf("2026-11-02T23:30:00Z", BERLIN)).toBe("2026-11-03");
    expect(localDateOf("2026-07-01T21:59:59Z", BERLIN)).toBe("2026-07-01");
    expect(new Date(startOfLocalDate("2026-03-29", BERLIN)).toISOString()).toBe(
      "2026-03-28T23:00:00.000Z"
    );
    expect(new Date(startOfLocalDate("2026-03-30", BERLIN)).toISOString()).toBe(
      "2026-03-29T22:00:00.000Z"
    );
    expect(new Date(startOfLocalDate("2026-10-26", BERLIN)).toISOString()).toBe(
      "2026-10-25T23:00:00.000Z"
    );
    expect(monthWindow("2026-03", "2026-03", BERLIN)).toEqual({
      from: "2026-02-28T23:00:00.000Z",
      to: "2026-03-31T22:00:00.000Z",
    });
    expect(defaultSyncWindow(Date.parse("2026-01-15T12:00:00Z"), BERLIN)).toEqual({
      from: "2025-11-30T23:00:00.000Z",
      to: "2026-01-31T23:00:00.000Z",
    });
  });

  it("finds the first instant of a date whose midnight does not exist", () => {
    // America/Santiago skipped 00:00 → 01:00 on 2026-09-06.
    const start = startOfLocalDate("2026-09-06", "America/Santiago");
    expect(localDateOf(start, "America/Santiago")).toBe("2026-09-06");
    expect(localDateOf(start - 1, "America/Santiago")).toBe("2026-09-05");
  });
});

describe("working-time evaluation", () => {
  it("uses absolute seconds over Berlin DST changes (last Sundays of March and October)", () => {
    const views = evaluate([
      // 01:30 CET → 03:30 CEST is one real hour.
      record("2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"),
      // 02:30 CEST → 02:30 CET is one real hour.
      record("2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z"),
    ]);
    expect(views.map((view) => [view.workDate, view.durationSeconds, view.flags])).toEqual([
      ["2026-03-29", 3600, []],
      ["2026-10-25", 3600, []],
    ]);
  });

  it("attributes an interval across midnight to the start date and flags it", () => {
    const [view] = evaluate([record("2026-11-02T21:00:00Z", "2026-11-02T23:30:00Z")]);
    expect(view.workDate).toBe("2026-11-02");
    expect(view.flags).toEqual(["crossesMidnight"]);
    const summary = summarizeDays([view]);
    expect(summary.days).toHaveLength(1);
    expect(summary.workedSeconds).toBe(9000);
  });

  it("keeps running, zero and negative intervals visible but out of totals", () => {
    const views = evaluate([
      record("2026-11-03T08:00:00Z", null),
      record("2026-11-03T10:00:00Z", "2026-11-03T10:00:00Z"),
      record("2026-11-03T12:00:00Z", "2026-11-03T11:00:00Z"),
    ]);
    expect(views.map((view) => [view.flags, view.durationSeconds, view.countedSeconds])).toEqual([
      [["running"], null, 0],
      [["invalid"], null, 0],
      [["invalid"], null, 0],
    ]);
    expect(summarizeDays(views).workedSeconds).toBe(0);
  });

  it("flags overlapping regular work and breaks outside the working envelope", () => {
    const views = evaluate([
      record("2026-11-04T07:00:00Z", "2026-11-04T11:00:00Z"),
      record("2026-11-04T10:00:00Z", "2026-11-04T12:00:00Z"),
      record("2026-11-04T11:00:00Z", "2026-11-04T11:30:00Z", "BREAK"),
      record("2026-11-04T06:00:00Z", "2026-11-04T06:15:00Z", "BREAK"),
      record("2026-11-05T09:00:00Z", "2026-11-05T09:30:00Z", "BREAK"),
      record("2026-11-06T07:00:00Z", "2026-11-06T15:00:00Z", "HOLIDAY"),
    ]);
    const flags = Object.fromEntries(
      views.map((view) => [`${view.effective.startAt}|${view.effective.type}`, view.flags])
    );
    expect(flags["2026-11-04T07:00:00Z|REGULAR"]).toEqual(["overlapping"]);
    expect(flags["2026-11-04T10:00:00Z|REGULAR"]).toEqual(["overlapping"]);
    expect(flags["2026-11-04T11:00:00Z|BREAK"]).toEqual([]);
    expect(flags["2026-11-04T06:00:00Z|BREAK"]).toEqual(["breakOutsideWork"]);
    expect(flags["2026-11-05T09:00:00Z|BREAK"]).toEqual(["breakOutsideWork"]);
    const summary = summarizeDays(views);
    // Overlapping intervals are flagged, not silently merged: both still count.
    expect(summary.days.find((day) => day.workDate === "2026-11-04")).toMatchObject({
      workedSeconds: 6 * 3600,
      breakSeconds: 45 * 60,
    });
    // Holiday and time off are shown as imported and counted in neither total.
    expect(summary.days.find((day) => day.workDate === "2026-11-06")).toMatchObject({
      workedSeconds: 0,
      breakSeconds: 0,
    });
  });

  it("flags a break in the gap between regular intervals on a night shift", () => {
    // Berlin (CET): REGULAR 22:00–01:00, BREAK 01:00–01:30, REGULAR 01:30–06:00.
    const views = evaluate([
      record("2026-11-02T21:00:00Z", "2026-11-03T00:00:00Z"),
      record("2026-11-03T00:00:00Z", "2026-11-03T00:30:00Z", "BREAK"),
      record("2026-11-03T00:30:00Z", "2026-11-03T05:00:00Z"),
      // A break after the shift ends is also outside the regular intervals.
      record("2026-11-03T17:00:00Z", "2026-11-03T17:30:00Z", "BREAK"),
    ]);
    expect(views.map((view) => [view.effective.type, view.workDate, view.flags])).toEqual([
      ["REGULAR", "2026-11-02", ["crossesMidnight"]],
      ["BREAK", "2026-11-03", ["breakOutsideWork"]],
      ["REGULAR", "2026-11-03", []],
      ["BREAK", "2026-11-03", ["breakOutsideWork"]],
    ]);
  });

  it("detects overlaps per staff member with a sweep, including nested intervals", () => {
    const other = { staffId: "staff-2", providerUserId: "u2" };
    const views = evaluate([
      record("2026-11-04T06:00:00Z", "2026-11-04T16:00:00Z"),
      record("2026-11-04T07:00:00Z", "2026-11-04T08:00:00Z"),
      record("2026-11-04T12:00:00Z", "2026-11-04T13:00:00Z"),
      // Touching intervals do not overlap.
      record("2026-11-05T06:00:00Z", "2026-11-05T08:00:00Z"),
      record("2026-11-05T08:00:00Z", "2026-11-05T10:00:00Z"),
      // Another staff member's simultaneous work never overlaps this one's.
      record("2026-11-05T07:00:00Z", "2026-11-05T09:00:00Z", "REGULAR", other),
    ]);
    expect(views.map((view) => view.flags.includes("overlapping"))).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("bounds evaluation to the month plus a margin and finds records moved in by corrections", () => {
    expect(evaluationWindow("2026-11", BERLIN)).toEqual({
      from: "2026-10-29T23:00:00.000Z",
      to: "2026-12-02T23:00:00.000Z",
    });
    const window = evaluationWindow("2026-11", BERLIN);
    expect(
      correctionTargetsIn(
        [
          correction({
            id: "in",
            recordId: "clockify:a",
            proposed: interval("2026-11-10T08:00:00Z"),
          }),
          correction({
            id: "out",
            recordId: "clockify:b",
            proposed: interval("2026-09-10T08:00:00Z"),
          }),
          correction({
            id: "rejected",
            status: "rejected",
            recordId: "clockify:c",
            proposed: interval("2026-11-10T08:00:00Z"),
          }),
          correction({ id: "add", kind: "add", proposed: interval("2026-11-10T08:00:00Z") }),
        ],
        window
      )
    ).toEqual(["clockify:a"]);
  });

  it("keeps a removed-at-source entry in history but out of totals", () => {
    const views = evaluate([
      record("2026-11-09T08:00:00Z", "2026-11-09T12:00:00Z", "REGULAR", {
        removedAtSource: "2026-11-30T00:00:00.000Z",
      }),
    ]);
    expect(views[0].flags).toEqual(["removedAtSource"]);
    expect(views[0].countedSeconds).toBe(0);
  });
});

describe("correction overlay", () => {
  it("applies approved adjust, void and add corrections and ignores the rest", () => {
    const base = record("2026-11-10T08:00:00Z", "2026-11-10T12:00:00Z");
    const voidable = record("2026-11-10T13:00:00Z", "2026-11-10T14:00:00Z");
    const pending = record("2026-11-11T08:00:00Z", "2026-11-11T09:00:00Z");
    const proposed = {
      startAt: "2026-11-10T07:30:00Z",
      endAt: "2026-11-10T12:00:00Z",
      type: "REGULAR" as const,
    };
    const views = evaluate(
      [base, voidable, pending],
      [
        correction({
          id: "adjust",
          recordId: base.id,
          proposed,
          original: {
            startAt: "2026-11-10T08:00:00Z",
            endAt: "2026-11-10T12:00:00Z",
            type: "REGULAR",
          },
        }),
        correction({ id: "void", recordId: voidable.id, kind: "void" }),
        correction({
          id: "add",
          kind: "add",
          basedOnRevision: null,
          proposed: {
            startAt: "2026-11-12T08:00:00Z",
            endAt: "2026-11-12T10:00:00Z",
            type: "REGULAR",
          },
        }),
        correction({ id: "rejected", recordId: pending.id, status: "rejected", proposed }),
        correction({ id: "open", recordId: pending.id, status: "pending", decidedAt: null }),
      ]
    );
    const byId = Object.fromEntries(views.map((view) => [view.id, view]));
    expect(byId[base.id]).toMatchObject({
      corrected: true,
      original: { startAt: "2026-11-10T08:00:00Z" },
      effective: proposed,
      countedSeconds: 4.5 * 3600,
    });
    expect(byId[voidable.id]).toMatchObject({ flags: ["voided"], countedSeconds: 0 });
    expect(byId[manualRecordId("add")]).toMatchObject({
      origin: "manual",
      source: null,
      original: null,
      countedSeconds: 7200,
    });
    expect(byId[pending.id]).toMatchObject({
      corrected: false,
      pendingCorrectionId: "open",
      effective: { startAt: "2026-11-11T08:00:00Z" },
    });
  });

  it("keeps an approved correction applied and flags review when the provider changes later", () => {
    const changed = record("2026-11-10T08:00:00Z", "2026-11-10T12:00:00Z");
    changed.revisions.push({
      ...changed.revisions[0],
      startAt: "2026-11-10T09:00:00Z",
      revision: 2,
      hash: "b".repeat(64),
    });
    const proposed = {
      startAt: "2026-11-10T07:30:00Z",
      endAt: "2026-11-10T12:00:00Z",
      type: "REGULAR" as const,
    };
    const first = correction({ id: "first", recordId: changed.id, proposed, basedOnRevision: 1 });
    const [flagged] = evaluate([changed], [first]);
    expect(flagged.effective).toEqual(proposed);
    expect(flagged.original?.startAt).toBe("2026-11-10T09:00:00Z");
    expect(flagged.flags).toEqual(["reviewRequired"]);
    const second = correction({
      id: "second",
      recordId: changed.id,
      proposed: { ...proposed, startAt: "2026-11-10T08:15:00Z" },
      basedOnRevision: 2,
      decidedAt: "2026-11-12T10:00:00.000Z",
    });
    const [resolved] = evaluate([changed], [first, second]);
    expect(resolved.flags).toEqual([]);
    expect(resolved.effective.startAt).toBe("2026-11-10T08:15:00Z");
  });
});
