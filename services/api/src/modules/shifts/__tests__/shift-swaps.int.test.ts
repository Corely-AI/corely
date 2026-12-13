import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "@corely/data";
import type { PlannedShiftInput } from "@corely/contracts";
import { shiftsTestDatabase } from "./shifts-fixture";
import {
  claimDraft,
  shiftRequestsFixture,
  swapDraft,
  type ShiftRequestsFixture,
} from "./shift-requests-fixture";

const url = shiftsTestDatabase();

describe.skipIf(!url)("Shift swaps and request review (PostgreSQL)", { timeout: 60000 }, () => {
  let prisma: PrismaService;
  let f: ShiftRequestsFixture;
  let periodId: string;
  const ids: Record<string, string> = {};

  const staffOf = async (shiftId: string) =>
    (await f.periods.detail(periodId, f.ctx())).shifts.find((shift) => shift.id === shiftId)
      ?.staffId;
  const publishedVersion = async () =>
    (await f.periods.detail(periodId, f.ctx())).publishedVersion!;

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    prisma = new PrismaService();
    await prisma.$connect();
    f = await shiftRequestsFixture(prisma);
    periodId = (await f.createPeriod()).id;
    const inputs: Record<string, PlannedShiftInput> = {
      lena: { date: "2026-12-08", startTime: "09:00", endTime: "13:00", label: "Desk" },
      ben: { date: "2026-12-10", startTime: "09:00", endTime: "13:00", label: "Desk" },
      open: { date: "2026-12-11", startTime: "09:00", endTime: "13:00", label: "Desk" },
      overlapsBen: { date: "2026-12-10", startTime: "11:00", endTime: "15:00", label: "Desk" },
    };
    inputs.lena.staffId = f.lena.id;
    inputs.ben.staffId = f.ben.id;
    for (const [key, input] of Object.entries(inputs)) {
      const period = await f.addShift(periodId, input);
      ids[key] = period.shifts.find(
        (shift) => shift.date === input.date && shift.startTime === input.startTime
      )!.id;
    }
    await f.publish(periodId);
  });

  afterAll(async () => {
    await f?.cleanup();
    await prisma?.$disconnect();
  });

  it("returns, resubmits and approves an exchange, keeping the whole review history", async () => {
    const proposed = await f.propose(swapDraft(periodId, ids.lena, f.ben.id, ids.ben));
    expect(proposed.shiftChange).toMatchObject({
      state: "available",
      requesterName: "Lena",
      counterpartName: "Ben",
      shift: { id: ids.lena },
      counterpartShift: { id: ids.ben },
    });
    const returned = await f.decide(proposed.id, proposed.version, "RETURN", "Check the date");
    expect(returned).toMatchObject({ status: "RETURNED", application: null });
    const resubmitted = await f.requests.command(
      "submit",
      returned.id,
      { version: returned.version },
      f.key(),
      f.ctx("staff")
    );
    const approved = await f.decide(resubmitted.id, resubmitted.version, "APPROVE");
    expect(approved).toMatchObject({
      status: "APPROVED",
      application: { status: "APPLIED" },
      review: [
        { action: "SUBMIT" },
        { action: "RETURN", note: "Check the date" },
        { action: "SUBMIT" },
        { action: "APPROVE" },
      ],
    });
    expect(await staffOf(ids.lena)).toBe(f.ben.id);
    expect(await staffOf(ids.ben)).toBe(f.lena.id);
    expect(await publishedVersion()).toBe(2);
    const v2 = await f.publications.detail(periodId, "2", f.ctx());
    expect(v2.changeSummary.staff.map((change) => change.staffId).sort()).toEqual(
      [f.lena.id, f.ben.id].sort()
    );
  });

  it("keeps rejected and withdrawn requests without touching the roster", async () => {
    const version = await publishedVersion();
    const proposed = await f.propose(claimDraft(periodId, ids.open, version), "viewer");
    const rejected = await f.decide(proposed.id, proposed.version, "REJECT", "Already covered");
    expect(rejected).toMatchObject({ status: "REJECTED", application: null });
    const draft = await f.requests.command(
      "create",
      "",
      claimDraft(periodId, ids.open, version),
      f.key(),
      f.ctx("staff")
    );
    const withdrawn = await f.requests.command(
      "withdraw",
      draft.id,
      { version: draft.version },
      f.key(),
      f.ctx("staff")
    );
    expect(withdrawn.status).toBe("WITHDRAWN");
    await expect(f.decide(withdrawn.id, withdrawn.version, "APPROVE")).rejects.toMatchObject({
      status: 404,
    });
    expect(await staffOf(ids.open)).toBeNull();
    expect(await publishedVersion()).toBe(version);
  });

  it("fails stale approvals: unpublished draft edits, then a newer publication", async () => {
    const version = await publishedVersion();
    const claim = await f.propose(claimDraft(periodId, ids.open, version), "staff");
    // A manager edit after the request leaves the draft ahead of the publication.
    await f.addShift(periodId, {
      date: "2026-12-12",
      startTime: "08:00",
      endTime: "10:00",
      label: "Desk",
    });
    const failed = await f.decide(claim.id, claim.version, "APPROVE");
    expect(failed.application).toEqual({
      status: "FAILED",
      failure: "REJECTED_BY_SHIFTS",
      shiftsReason: "UNPUBLISHED_DRAFT_CHANGES",
    });
    await f.publish(periodId);
    const retried = await f.requests.applyApprovedAbsence(
      failed.id,
      { version: failed.version },
      f.key(),
      f.ctx("manager")
    );
    expect(retried.application).toMatchObject({ shiftsReason: "ROSTER_CHANGED" });
    expect(await staffOf(ids.open)).toBeNull();
    // A new proposal against the current publication is the way forward.
    const fresh = await f.propose(claimDraft(periodId, ids.open, version + 1), "staff");
    expect((await f.decide(fresh.id, fresh.version, "APPROVE")).application?.status).toBe(
      "APPLIED"
    );
    expect(await staffOf(ids.open)).toBe(f.lena.id);
  });

  it("rechecks SHIFT-02 conflicts on approval", async () => {
    // After the exchange Ben no longer works Thursday morning, so he may claim 11:00–15:00.
    const version = await publishedVersion();
    const claim = await f.propose(claimDraft(periodId, ids.overlapsBen, version), "viewer");
    expect((await f.decide(claim.id, claim.version, "APPROVE")).application?.status).toBe(
      "APPLIED"
    );
    // Handing Lena's Thursday 09:00–13:00 back to Ben would now overlap his new shift.
    const next = await publishedVersion();
    const swapBack = await f.propose(swapDraft(periodId, ids.ben, f.ben.id, null, next), "staff");
    const conflict = await f.decide(swapBack.id, swapBack.version, "APPROVE");
    expect(conflict.application).toEqual({
      status: "FAILED",
      failure: "REJECTED_BY_SHIFTS",
      shiftsReason: "ASSIGNMENT_BLOCKED",
    });
    expect(await staffOf(ids.ben)).toBe(f.lena.id);
    const audit = await prisma.auditLog.findMany({
      where: { tenantId: f.tenantA, action: { startsWith: "requests.operational." } },
    });
    for (const row of audit) {
      expect(row.details ?? "").not.toMatch(/note|Already covered|Check the date/);
    }
  });
});
