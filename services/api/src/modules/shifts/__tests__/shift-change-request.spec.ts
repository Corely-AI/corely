import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  OperationalRequestDraftSchema,
  SubmitOperationalRequestDraftSchema,
  type RosterPeriod,
  type ShiftRequestDraft,
} from "@corely/contracts";
import { setShiftEligibility } from "../domain/coverage-settings";
import {
  addShifts,
  archiveRosterPeriod,
  createRosterPeriod,
  planShift,
  publishRosterPeriod,
  type PlannedShiftFields,
} from "../domain/roster-period";
import {
  ShiftRequestRejected,
  applyShiftRequest,
  assertApplicable,
  shiftProposalAssignments,
} from "../domain/shift-change-request";

const now = "2026-12-05T10:00:00.000Z";
const anna = "staff-anna";
const ben = "staff-ben";
const cleo = "staff-cleo";
const fields = (overrides: Partial<PlannedShiftFields> = {}): PlannedShiftFields => ({
  date: "2026-12-07",
  startTime: "09:00",
  endTime: "17:00",
  label: "Front desk",
  staffId: null,
  note: null,
  ...overrides,
});

/** Published period: an open shift, Anna's Monday shift and Ben's Tuesday shift. */
function roster() {
  let period: RosterPeriod = createRosterPeriod(
    { name: "Week 50", timezone: "Europe/Berlin", startDate: "2026-12-07", endDate: "2026-12-13" },
    { now, newId: randomUUID }
  );
  const open = planShift(period, fields({ date: "2026-12-09" }), randomUUID());
  const annas = planShift(period, fields({ staffId: anna }), randomUUID());
  const bens = planShift(period, fields({ date: "2026-12-08", staffId: ben }), randomUUID());
  period = addShifts(period, [open, annas, bens], now);
  period = publishRosterPeriod(period, { now, userId: "manager" }).period;
  return { period, open, annas, bens };
}

const reason = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof ShiftRequestRejected ? error.reason : String(error);
  }
  return "none";
};
const claim = (shiftId: string, publicationVersion = 1): ShiftRequestDraft => ({
  kind: "SHIFT_CLAIM",
  periodId: randomUUID(),
  shiftId,
  publicationVersion,
  policyDocumentId: null,
});
const swap = (
  shiftId: string,
  counterpartStaffId: string,
  counterpartShiftId: string | null = null
): ShiftRequestDraft => ({
  kind: "SHIFT_SWAP",
  periodId: randomUUID(),
  shiftId,
  publicationVersion: 1,
  counterpartStaffId,
  counterpartShiftId,
  policyDocumentId: null,
});

describe("shift claim and swap rules (SHIFT-04)", () => {
  it("lets eligible staff claim only a published open shift that has not started", () => {
    const { period, open, annas } = roster();
    const input = { requesterStaffId: cleo, shifts: period.shifts, eligibility: [], now };
    expect(shiftProposalAssignments({ ...input, draft: claim(open.id) })).toEqual([
      { shiftId: open.id, staffId: cleo },
    ]);
    expect(reason(() => shiftProposalAssignments({ ...input, draft: claim(annas.id) }))).toBe(
      "SHIFT_UNAVAILABLE"
    );
    expect(reason(() => shiftProposalAssignments({ ...input, draft: claim(randomUUID()) }))).toBe(
      "SHIFT_UNAVAILABLE"
    );
    const later = { ...input, now: "2026-12-09T08:30:00.000Z" };
    expect(reason(() => shiftProposalAssignments({ ...later, draft: claim(open.id) }))).toBe(
      "SHIFT_UNAVAILABLE"
    );
    const eligibility = [{ label: "front DESK ", staffIds: [anna] }];
    expect(
      reason(() => shiftProposalAssignments({ ...input, eligibility, draft: claim(open.id) }))
    ).toBe("ASSIGNMENT_BLOCKED");
  });

  it("hands over or exchanges the requester's own shifts with an eligible colleague", () => {
    const { period, annas, bens, open } = roster();
    const input = { requesterStaffId: anna, shifts: period.shifts, eligibility: [], now };
    expect(shiftProposalAssignments({ ...input, draft: swap(annas.id, ben) })).toEqual([
      { shiftId: annas.id, staffId: ben },
    ]);
    expect(shiftProposalAssignments({ ...input, draft: swap(annas.id, ben, bens.id) })).toEqual([
      { shiftId: annas.id, staffId: ben },
      { shiftId: bens.id, staffId: anna },
    ]);
    // Not the requester's shift, a self-swap, a counterpart shift that is not theirs.
    expect(reason(() => shiftProposalAssignments({ ...input, draft: swap(bens.id, ben) }))).toBe(
      "SHIFT_UNAVAILABLE"
    );
    expect(reason(() => shiftProposalAssignments({ ...input, draft: swap(annas.id, anna) }))).toBe(
      "ASSIGNMENT_BLOCKED"
    );
    expect(
      reason(() => shiftProposalAssignments({ ...input, draft: swap(annas.id, ben, open.id) }))
    ).toBe("SHIFT_UNAVAILABLE");
    const eligibility = [{ label: "Front desk", staffIds: [anna] }];
    expect(
      reason(() => shiftProposalAssignments({ ...input, eligibility, draft: swap(annas.id, ben) }))
    ).toBe("ASSIGNMENT_BLOCKED");
  });

  it("applies only to the requested publication without unpublished draft edits", () => {
    const { period, open } = roster();
    expect(() => assertApplicable(period, claim(open.id))).not.toThrow();
    expect(reason(() => assertApplicable(period, claim(open.id, 2)))).toBe("ROSTER_CHANGED");
    const edited = setShiftEligibility(period, [], now);
    expect(
      reason(() => assertApplicable({ ...edited, hasUnpublishedChanges: true }, claim(open.id)))
    ).toBe("UNPUBLISHED_DRAFT_CHANGES");
    expect(reason(() => assertApplicable(archiveRosterPeriod(period, now), claim(open.id)))).toBe(
      "SHIFT_UNAVAILABLE"
    );
  });

  it("changes only the staff references of the affected shifts", () => {
    const { period, annas, bens } = roster();
    const changed = applyShiftRequest(
      period,
      [
        { shiftId: annas.id, staffId: ben },
        { shiftId: bens.id, staffId: anna },
      ],
      now
    );
    const byId = new Map(changed.shifts.map((shift) => [shift.id, shift]));
    expect(byId.get(annas.id)).toMatchObject({ staffId: ben, startsAt: annas.startsAt });
    expect(byId.get(bens.id)).toMatchObject({ staffId: anna, startsAt: bens.startsAt });
    expect(changed.hasUnpublishedChanges).toBe(true);
    expect(changed.version).toBe(period.version + 2);
    expect(changed.shifts).toHaveLength(period.shifts.length);
  });

  it("keeps claim and swap drafts free of reasons and rejects a swap with itself", () => {
    const id = randomUUID();
    const base = { periodId: randomUUID(), shiftId: id, publicationVersion: 1 };
    expect(
      OperationalRequestDraftSchema.safeParse({ kind: "SHIFT_CLAIM", ...base, reason: "x" }).success
    ).toBe(false);
    expect(
      SubmitOperationalRequestDraftSchema.safeParse({
        kind: "SHIFT_SWAP",
        ...base,
        counterpartStaffId: ben,
        counterpartShiftId: id,
      }).success
    ).toBe(false);
    expect(
      OperationalRequestDraftSchema.parse({ kind: "SHIFT_SWAP", ...base, counterpartStaffId: ben })
    ).toMatchObject({ counterpartShiftId: null, policyDocumentId: null });
  });
});
