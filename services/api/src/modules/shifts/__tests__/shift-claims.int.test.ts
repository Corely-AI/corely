import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaService } from "@corely/data";
import {
  ClaimableShiftListSchema,
  OperationalRequestSchema,
  SwapOptionsSchema,
  type OperationalRequest,
  type PlannedShiftInput,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { shiftsTestDatabase, type ShiftsActor } from "./shifts-fixture";
import {
  claimDraft,
  shiftRequestsFixture,
  type ShiftRequestsFixture,
} from "./shift-requests-fixture";

const url = shiftsTestDatabase();

describe.skipIf(!url)("Shift claims through Requests (PostgreSQL)", { timeout: 60000 }, () => {
  let prisma: PrismaService;
  let f: ShiftRequestsFixture;
  let periodId: string;
  const ids: Record<string, string> = {};

  const get = (path: string, actor: ShiftsActor = "staff") =>
    request(f.requestsApp.getHttpServer())
      .get(path)
      .set("Authorization", `Bearer ${actor}`)
      .set("x-workspace-id", f.workspaceA);
  const shift = (label: string, date: string, start: string, end: string, staffId?: string) =>
    ({
      date,
      startTime: start,
      endTime: end,
      label,
      ...(staffId ? { staffId } : {}),
    }) satisfies PlannedShiftInput;

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    prisma = new PrismaService();
    await prisma.$connect();
    f = await shiftRequestsFixture(prisma);
    periodId = (await f.createPeriod()).id;
    for (const [key, input] of Object.entries({
      lena: shift("Front desk", "2026-12-09", "09:00", "13:00", f.lena.id),
      ben: shift("Front desk", "2026-12-10", "09:00", "13:00", f.ben.id),
      open: shift("Front desk", "2026-12-08", "09:00", "13:00"),
      overlapsLena: shift("Front desk", "2026-12-09", "12:00", "16:00"),
      spare: shift("Back office", "2026-12-11", "09:00", "13:00"),
      race: shift("Back office", "2026-12-11", "14:00", "18:00"),
    })) {
      const period = await f.addShift(periodId, input);
      ids[key] = period.shifts.find(
        (candidate) => candidate.startTime === input.startTime && candidate.date === input.date
      )!.id;
    }
    await f.publish(periodId);
  });

  afterAll(async () => {
    await f?.cleanup();
    await prisma?.$disconnect();
  });

  it("lists only the caller's claimable open shifts and eligible swap colleagues", async () => {
    const response = await get("/shifts/me/open-shifts?from=2026-12-07&to=2026-12-13").expect(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    const list = ClaimableShiftListSchema.parse(response.body);
    // The open shift overlapping Lena's own shift is left out (blocking OVERLAP for her).
    expect(list.items.map((item) => item.shift.id).sort()).toEqual(
      [ids.open, ids.spare, ids.race].sort()
    );
    expect(list.items.every((item) => item.publicationVersion === 1)).toBe(true);
    const body = JSON.stringify(response.body);
    for (const hidden of [f.ben.id, "Ben", "staffId"]) {
      expect(body).not.toContain(hidden);
    }
    await get("/shifts/me/open-shifts", "planner").expect(403);

    const options = SwapOptionsSchema.parse(
      (await get(`/shifts/me/swap-options?periodId=${periodId}&shiftId=${ids.lena}`).expect(200))
        .body
    );
    const ben = options.colleagues.find((colleague) => colleague.staffId === f.ben.id);
    expect(ben?.shifts.map((item) => item.id)).toEqual([ids.ben]);
    expect(options.colleagues.map((colleague) => colleague.displayName)).not.toContain("Otto");
    // Only the caller's own upcoming shift can be offered.
    await get(`/shifts/me/swap-options?periodId=${periodId}&shiftId=${ids.ben}`).expect(404);
  });

  it("refuses a published assignment at draft creation", async () => {
    await expect(f.propose(claimDraft(periodId, ids.lena))).rejects.toMatchObject({
      status: 409,
      response: { code: "Shifts:SHIFT_UNAVAILABLE" },
    });
  });

  it("rechecks Shifts permission on submission after Requests has authorized the same linked actor", async () => {
    const context = f.ctx("viewer");
    const draft = await f.requests.command(
      "create",
      "",
      claimDraft(periodId, ids.spare),
      f.key(),
      context
    );
    const membership = await prisma.membership.findFirstOrThrow({
      where: { tenantId: f.tenantA, userId: f.users.viewer },
    });
    const grant = await prisma.rolePermissionGrant.findFirstOrThrow({
      where: { tenantId: f.tenantA, roleId: membership.roleId, permissionKey: "shifts.self.read" },
    });
    await prisma.rolePermissionGrant.delete({ where: { id: grant.id } });
    const submit = () =>
      f.requests.command("submit", draft.id, { version: draft.version }, f.key(), context);
    try {
      await expect(submit()).rejects.toMatchObject({ status: 403 });
    } finally {
      await prisma.rolePermissionGrant.create({ data: grant });
    }
    await expect(submit()).resolves.toMatchObject({ status: "SUBMITTED" });
  });

  it("refuses submission of a valid draft after its shift is assigned and republished", async () => {
    const separatePeriod = (await f.createPeriod("Submission validation")).id;
    const initial = await f.addShift(
      separatePeriod,
      shift("Separate shift", "2026-12-12", "09:00", "13:00")
    );
    const target = initial.shifts[0];
    await f.publish(separatePeriod);
    const context = f.ctx("staff");
    const draft = await f.requests.command(
      "create",
      "",
      claimDraft(separatePeriod, target.id),
      f.key(),
      context
    );
    const period = await f.periods.detail(separatePeriod, f.ctx());
    await f.shifts.update(
      separatePeriod,
      target.id,
      {
        version: period.version,
        shift: shift("Separate shift", "2026-12-12", "09:00", "13:00", f.ben.id),
        acknowledgeWarnings: true,
      },
      f.key(),
      f.ctx()
    );
    await f.publish(separatePeriod);
    await expect(
      f.requests.command("submit", draft.id, { version: draft.version }, f.key(), context)
    ).rejects.toMatchObject({
      status: 409,
      response: { code: "Shifts:ROSTER_CHANGED" },
    });
  });

  it("lets exactly one of two competing approved claims win and publishes it once", async () => {
    const lenaClaim = await f.propose(claimDraft(periodId, ids.open), "staff");
    const benClaim = await f.propose(claimDraft(periodId, ids.open), "viewer");
    const detail = OperationalRequestSchema.parse(
      (await get(`/operational-requests/${benClaim.id}`, "manager").expect(200)).body
    );
    expect(detail.shiftChange).toMatchObject({
      state: "available",
      requestedVersion: 1,
      currentVersion: 1,
      shift: { id: ids.open, label: "Front desk" },
      requesterName: "Ben",
      counterpartName: null,
    });
    const keys = { [lenaClaim.id]: f.key(), [benClaim.id]: f.key() };
    const [first, second] = await Promise.all([
      f.decide(lenaClaim.id, lenaClaim.version, "APPROVE", null, keys[lenaClaim.id]),
      f.decide(benClaim.id, benClaim.version, "APPROVE", null, keys[benClaim.id]),
    ]);
    const results = [first, second];
    const winner = results.find((result) => result.application?.status === "APPLIED")!;
    const loser = results.find((result) => result.application?.status === "FAILED")!;
    expect(winner).toBeDefined();
    expect(loser).toBeDefined();
    expect(loser).toMatchObject({
      status: "APPROVED",
      application: { status: "FAILED", failure: "REJECTED_BY_SHIFTS" },
      review: [{ action: "SUBMIT" }, { action: "APPROVE" }],
    });
    expect(["ROSTER_CHANGED", "SHIFT_UNAVAILABLE"]).toContain(
      (loser.application as { shiftsReason?: string }).shiftsReason
    );
    const winnerStaff = winner.id === lenaClaim.id ? f.lena.id : f.ben.id;
    const period = await f.periods.detail(periodId, f.ctx());
    expect(period).toMatchObject({ publishedVersion: 2, hasUnpublishedChanges: false });
    expect(period.shifts.find((candidate) => candidate.id === ids.open)?.staffId).toBe(winnerStaff);
    const events = (await f.publishedEvents()).filter((event) => event.periodId === periodId);
    expect(events.map((event) => event.version)).toEqual([1, 2]);
    expect(events[1].affectedStaffIds).toEqual([winnerStaff]);

    // Replaying the winning approval returns the stored result without publishing again.
    const replay = await f.decide(winner.id, winner.version - 1, "APPROVE", null, keys[winner.id]);
    expect(replay).toMatchObject({ version: winner.version, application: { status: "APPLIED" } });
    expect((await f.publishedEvents()).filter((event) => event.periodId === periodId)).toEqual(
      events
    );
    // The loser's retry still fails; its history is kept, nothing is published.
    const retried: OperationalRequest = await f.requests.applyApprovedAbsence(
      loser.id,
      { version: loser.version },
      f.key(),
      f.ctx("manager")
    );
    expect(retried).toMatchObject({
      application: { status: "FAILED", failure: "REJECTED_BY_SHIFTS" },
      review: [{ action: "SUBMIT" }, { action: "APPROVE" }],
    });
    expect((await f.periods.detail(periodId, f.ctx())).publishedVersion).toBe(2);
    expect((await f.publishedEvents()).filter((event) => event.periodId === periodId)).toEqual(
      events
    );
    expect(winner.shiftChange).toMatchObject({ state: "available", currentVersion: null });

    // Notifications: the published-roster handler tells the winner once.
    const payload = { workspaceId: f.workspaceA, periodId, version: 2 };
    // Version 1 was never delivered, so this first delivery also covers Lena's v1 shift.
    const delivered = await f.deliver(payload);
    expect(delivered).toMatchObject({ action: "delivered", version: 2 });
    expect((delivered as { notified: string[] }).notified).toContain(winnerStaff);
    expect(await f.deliver(payload)).toEqual({ action: "skip", reason: "delivered" });
    const audit = await prisma.auditLog.findMany({
      where: { tenantId: f.tenantA, action: "shifts.request.applied" },
    });
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0].details ?? "{}")).toMatchObject({
      requestId: winner.id,
      kind: "SHIFT_CLAIM",
      publishedVersion: 2,
    });
  });

  it.each(["People lock", "conflict check"])(
    "refuses to publish if the shift starts during the %s",
    async (boundary) => {
      const period = await f.periods.detail(periodId, f.ctx());
      const target = period.shifts.find((candidate) => candidate.id === ids.race)!;
      const startsAt = new Date(target.startsAt);
      const clock = vi.spyOn(f.clock, "now").mockReturnValue(new Date(startsAt.getTime() - 1));
      const lock = f.lookup.lock.bind(f.lookup);
      const check = f.conflicts.assertAssignment.bind(f.conflicts);
      const peopleLock = vi.spyOn(f.lookup, "lock").mockImplementation(async (...args) => {
        await lock(...args);
        if (boundary === "People lock") {
          clock.mockReturnValue(startsAt);
        }
      });
      const conflictCheck = vi
        .spyOn(f.conflicts, "assertAssignment")
        .mockImplementation(async (...args) => {
          const result = await check(...args);
          if (boundary === "conflict check") {
            clock.mockReturnValue(startsAt);
          }
          return result;
        });
      try {
        await expect(
          prisma.$transaction((client) =>
            f.shiftChanges.applyApproved(
              {
                requestId: f.key(),
                requestVersion: 1,
                requesterStaffId: f.lena.id,
                draft: claimDraft(periodId, target.id, period.publishedVersion!),
              },
              f.ctx("manager"),
              client as unknown as TransactionContext
            )
          )
        ).rejects.toMatchObject({ response: { code: "Shifts:SHIFT_UNAVAILABLE" } });
        expect(conflictCheck).toHaveBeenCalledTimes(boundary === "People lock" ? 0 : 1);
        expect((await f.periods.detail(periodId, f.ctx())).publishedVersion).toBe(
          period.publishedVersion
        );
      } finally {
        conflictCheck.mockRestore();
        peopleLock.mockRestore();
        clock.mockRestore();
      }
    }
  );

  it("serializes appliers on the Shifts workspace lock even outside one Requests transaction", async () => {
    const period = await f.periods.detail(periodId, f.ctx());
    const apply = (requestId: string, staffId: string) =>
      prisma.$transaction(
        (client) =>
          f.shiftChanges.applyApproved(
            {
              requestId,
              requestVersion: 1,
              requesterStaffId: staffId,
              draft: claimDraft(periodId, ids.race, period.publishedVersion!),
            },
            f.ctx("manager"),
            client as unknown as TransactionContext
          ),
        { timeout: 15000 }
      );
    const outcomes = await Promise.allSettled([
      apply("00000000-0000-4000-8000-000000000001", f.lena.id),
      apply("00000000-0000-4000-8000-000000000002", f.ben.id),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    expect(rejected).toMatchObject({ reason: { status: 409 } });
    const after = await f.periods.detail(periodId, f.ctx());
    expect(after.publishedVersion).toBe(period.publishedVersion! + 1);
  });
});
