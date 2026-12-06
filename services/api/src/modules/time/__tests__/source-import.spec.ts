import { describe, expect, it } from "vitest";
import type { TimeRecord } from "@corely/contracts";
import {
  MAX_REVISIONS,
  importUserEntries,
  recordIdFor,
  type ImportContext,
  type SourceEntry,
} from "../domain/source-import";
import { decideCorrection, requestCorrection, TimeRuleError } from "../domain/time-correction";
import { deriveEffectiveRecords } from "../domain/working-time";
import { correction, record } from "./time-test-data";

const ctx = (seenAt: string, extra: Partial<ImportContext> = {}): ImportContext => ({
  workspaceId: "ws",
  connectionId: "conn",
  providerWorkspaceId: "cws",
  providerUserId: "u1",
  staffId: "staff-1",
  seenAt,
  windowFrom: "2026-10-31T23:00:00.000Z",
  windowTo: "2026-11-30T23:00:00.000Z",
  ...extra,
});
const entry = (
  entryId: string,
  startAt: string,
  endAt: string | null,
  extra: Partial<SourceEntry> = {}
): SourceEntry => ({
  entryId,
  userId: "u1",
  startAt,
  endAt,
  type: "REGULAR",
  description: null,
  ...extra,
});
const merge = (stored: TimeRecord[], changed: TimeRecord[]) => {
  const map = new Map(stored.map((item) => [item.id, item]));
  for (const item of changed) {
    map.set(item.id, item);
  }
  return [...map.values()];
};

describe("source import", () => {
  const first = [
    entry("a", "2026-11-02T08:00:00.000Z", "2026-11-02T12:00:00.000Z"),
    entry("b", "2026-11-02T12:00:00.000Z", "2026-11-02T12:30:00.000Z", { type: "BREAK" }),
  ];

  it("creates records keyed by provider entry and replays without new records", () => {
    const initial = importUserEntries([], first, ctx("2026-11-30T10:00:00.000Z"));
    expect(initial.counts).toMatchObject({ created: 2, revised: 0, removed: 0 });
    expect(initial.changed.map((item) => item.id)).toEqual([recordIdFor("a"), recordIdFor("b")]);
    const replay = importUserEntries(initial.changed, first, ctx("2026-11-30T11:00:00.000Z"));
    expect(replay.counts).toEqual({
      created: 0,
      revised: 0,
      unchanged: 2,
      removed: 0,
      restored: 0,
    });
    // Unchanged records are not rewritten; their lastSeenAt keeps the last write time.
    expect(replay.changed).toEqual([]);
  });

  it("rewrites an unchanged record only when its attribution changes", () => {
    const stored = importUserEntries([], first, ctx("2026-11-30T10:00:00.000Z")).changed;
    const relinked = importUserEntries(
      stored,
      first,
      ctx("2026-11-30T11:00:00.000Z", { staffId: "staff-2" })
    );
    expect(relinked.counts).toMatchObject({ unchanged: 2, created: 0, revised: 0 });
    expect(relinked.changed.map((item) => [item.staffId, item.lastSeenAt])).toEqual([
      ["staff-2", "2026-11-30T11:00:00.000Z"],
      ["staff-2", "2026-11-30T11:00:00.000Z"],
    ]);
  });

  it("never marks entries returned as unsupported, or any entry of an incomplete read, removed", () => {
    const stored = importUserEntries([], first, ctx("2026-11-30T10:00:00.000Z")).changed;
    // Entry "a" changed to a type Corely cannot import; "b" is missing.
    const unsupported = importUserEntries(
      stored,
      [],
      ctx("2026-11-30T11:00:00.000Z", { unsupportedIds: ["a"] })
    );
    expect(unsupported.counts).toMatchObject({ removed: 1 });
    expect(unsupported.changed.map((item) => item.id)).toEqual([recordIdFor("b")]);
    const truncated = importUserEntries(
      stored,
      [],
      ctx("2026-11-30T11:00:00.000Z", { complete: false })
    );
    expect(truncated.counts.removed).toBe(0);
    expect(truncated.changed).toEqual([]);
  });

  it("appends a source revision for a changed entry and keeps the previous one", () => {
    const stored = importUserEntries([], first, ctx("2026-11-30T10:00:00.000Z")).changed;
    const edited = [{ ...first[0], endAt: "2026-11-02T13:00:00.000Z" }, first[1]];
    const result = importUserEntries(stored, edited, ctx("2026-11-30T11:00:00.000Z"));
    expect(result.counts).toMatchObject({ revised: 1, unchanged: 1 });
    const revised = result.changed.find((item) => item.id === recordIdFor("a"));
    expect(revised?.revisions.map((rev) => [rev.revision, rev.endAt])).toEqual([
      [1, "2026-11-02T12:00:00.000Z"],
      [2, "2026-11-02T13:00:00.000Z"],
    ]);
  });

  it("marks entries missing from a fully read window as removed and restores them", () => {
    const outside = importUserEntries(
      [],
      [entry("old", "2026-09-01T08:00:00.000Z", "2026-09-01T09:00:00.000Z")],
      ctx("2026-09-30T10:00:00.000Z")
    ).changed;
    const otherWorkspace = importUserEntries(
      [],
      [entry("foreign", "2026-11-03T08:00:00.000Z", "2026-11-03T09:00:00.000Z")],
      ctx("2026-11-03T10:00:00.000Z", { providerWorkspaceId: "other" })
    ).changed;
    const stored = merge(
      [...outside, ...otherWorkspace],
      importUserEntries([], first, ctx("2026-11-30T10:00:00.000Z")).changed
    );
    const result = importUserEntries(stored, [first[1]], ctx("2026-11-30T11:00:00.000Z"));
    expect(result.counts).toMatchObject({ removed: 1, unchanged: 1 });
    expect(result.changed.find((item) => item.id === recordIdFor("a"))?.removedAtSource).toBe(
      "2026-11-30T11:00:00.000Z"
    );
    // Entries outside the window or from another provider workspace are never removed.
    expect(result.changed.some((item) => item.id === recordIdFor("old"))).toBe(false);
    expect(result.changed.some((item) => item.id === recordIdFor("foreign"))).toBe(false);
    const restored = importUserEntries(
      merge(stored, result.changed),
      first,
      ctx("2026-11-30T12:00:00.000Z")
    );
    expect(restored.counts).toMatchObject({ restored: 1, unchanged: 1 });
    expect(restored.changed.every((item) => item.removedAtSource === null)).toBe(true);
  });

  it("ignores entries of other provider users and caps revision history", () => {
    const result = importUserEntries(
      [],
      [entry("z", "2026-11-02T08:00:00.000Z", null, { userId: "u2" })],
      ctx("2026-11-30T10:00:00.000Z")
    );
    expect(result.changed).toEqual([]);
    let stored = importUserEntries([], [first[0]], ctx("2026-11-30T10:00:00.000Z")).changed;
    for (let index = 0; index < MAX_REVISIONS + 5; index += 1) {
      const changed = { ...first[0], description: `edit ${index}` };
      stored = importUserEntries(stored, [changed], ctx("2026-11-30T10:00:00.000Z")).changed;
    }
    expect(stored[0].revisions).toHaveLength(MAX_REVISIONS);
    expect(stored[0].revisions[0].revision).toBe(1);
    expect(stored[0].revisions.at(-1)?.revision).toBe(MAX_REVISIONS + 6);
  });
});

describe("correction rules", () => {
  const base = record("2026-11-10T08:00:00Z", "2026-11-10T12:00:00Z");
  const context = {
    id: "new",
    workspaceId: "ws",
    staffId: "staff-1",
    requestedBy: "employee",
    now: "2026-11-12T10:00:00.000Z",
  };
  const effective = (corrections = []) =>
    deriveEffectiveRecords([base], corrections).find((item) => item.id === base.id) ?? null;

  it("records the original effective value and source revision", () => {
    const request = requestCorrection(
      {
        kind: "adjust",
        recordId: base.id,
        startAt: "2026-11-10T07:30:00Z",
        endAt: "2026-11-10T12:00:00Z",
        type: "REGULAR",
        reason: "Forgot to start the timer",
      },
      effective(),
      context
    );
    expect(request).toMatchObject({
      status: "pending",
      original: { startAt: "2026-11-10T08:00:00Z", endAt: "2026-11-10T12:00:00Z" },
      basedOnRevision: 1,
      version: 1,
    });
  });

  it("rejects unchanged, foreign, duplicate pending and voided targets", () => {
    const same = {
      kind: "adjust" as const,
      recordId: base.id,
      startAt: "2026-11-10T08:00:00.000Z",
      endAt: "2026-11-10T12:00:00.000Z",
      type: "REGULAR" as const,
      reason: "No change",
    };
    const code = (work: () => unknown) => {
      try {
        work();
        return null;
      } catch (error) {
        return (error as TimeRuleError).code;
      }
    };
    expect(code(() => requestCorrection(same, effective(), context))).toBe("no_change");
    expect(
      code(() =>
        requestCorrection({ kind: "void", recordId: base.id, reason: "x" }, effective(), {
          ...context,
          staffId: "someone-else",
        })
      )
    ).toBe("record_not_found");
    const pending = deriveEffectiveRecords(
      [base],
      [correction({ id: "p", recordId: base.id, status: "pending", decidedAt: null })]
    )[0];
    expect(
      code(() =>
        requestCorrection({ kind: "void", recordId: base.id, reason: "x" }, pending, context)
      )
    ).toBe("correction_pending");
    const voided = deriveEffectiveRecords(
      [base],
      [correction({ id: "v", recordId: base.id, kind: "void" })]
    )[0];
    expect(
      code(() =>
        requestCorrection({ kind: "void", recordId: base.id, reason: "x" }, voided, context)
      )
    ).toBe("record_voided");
  });

  it("prevents deciding one's own request, stale versions and repeated decisions", () => {
    const pending = correction({ status: "pending", decidedAt: null, decidedBy: null, version: 1 });
    const decide = (decision: "approve" | "reject", version: number, reviewer: string) =>
      decideCorrection(
        pending,
        { decision, note: null, version },
        reviewer,
        "2026-11-13T10:00:00.000Z"
      );
    expect(() => decide("approve", 1, "employee")).toThrow("own_request");
    expect(() => decide("approve", 7, "reviewer")).toThrow("stale");
    const approved = decide("approve", 1, "reviewer");
    expect(approved).toMatchObject({
      status: "approved",
      decidedBy: "reviewer",
      version: 2,
      reason: "Synthetic reason",
    });
    expect(() =>
      decideCorrection(
        approved,
        { decision: "reject", note: null, version: 2 },
        "reviewer",
        "2026-11-13T11:00:00.000Z"
      )
    ).toThrow("not_pending");
    expect(decide("reject", 1, "reviewer").status).toBe("rejected");
  });
});
