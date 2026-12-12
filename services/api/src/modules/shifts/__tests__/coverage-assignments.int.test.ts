import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  RosterCoverageSchema,
  ShiftCandidateListSchema,
  StaffProfileSchema,
  type StaffAbsence,
  type StaffPattern,
} from "@corely/contracts";
import { shiftsTestDatabase, type ShiftsFixture } from "./shifts-fixture";
import { useShiftsHttpHarness } from "./shifts-http-harness";

const url = shiftsTestDatabase();
const secretReason = "Confidential diagnosis";
const secretNote = "Private follow-up note";

describe.skipIf(!url)(
  "Shifts coverage and assignments against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    const h = useShiftsHttpHarness(url);
    const { send, createPeriod, shift } = h;
    let f: ShiftsFixture;
    beforeAll(() => {
      f = h.f;
    });

    const scope = () => ({ tenantId: f.tenantA, workspaceId: f.workspaceA });
    async function newStaff(displayName: string, archived = false, workspaceId?: string) {
      const target = { tenantId: f.tenantA, workspaceId: workspaceId ?? f.workspaceA };
      const now = "2026-11-01T09:00:00.000Z";
      const profile = StaffProfileSchema.parse({
        id: randomUUID(),
        workspaceId: target.workspaceId,
        displayName,
        version: 1,
        archivedAt: archived ? now : null,
        createdAt: now,
        updatedAt: now,
      });
      await f.staffRepo.transaction(target, (tx) => f.staffRepo.save(target, profile, tx));
      return profile;
    }
    async function recordAbsence(staffId: string, startAt: string, endAt: string) {
      const record: StaffAbsence = {
        id: randomUUID(),
        staffId,
        workspaceId: f.workspaceA,
        revisions: [
          {
            range: { kind: "partial-day", timezone: "Europe/Berlin", startAt, endAt },
            reason: secretReason,
            notes: secretNote,
            version: 1,
            status: "approved",
            startAt,
            endAt,
            changedAt: "2026-11-01T09:00:00.000Z",
            changedBy: f.users.manager,
          },
        ],
      };
      await f.staffRepo.transaction(scope(), (tx) => f.staffAbsences.save(scope(), record, tx));
      return record;
    }
    async function publishPattern(staffId: string, pattern: Partial<StaffPattern> = {}) {
      const value: StaffPattern = {
        timezone: "Europe/Berlin",
        effectiveFrom: "2026-01-01",
        effectiveUntil: null,
        weeklyHours: [1, 2, 3, 4, 5].map((dayOfWeek) => ({
          dayOfWeek,
          startTime: "08:00",
          endTime: "16:00",
        })),
        exceptions: [],
        ...pattern,
      };
      await f.staffRepo.transaction(scope(), (tx) =>
        f.staffSchedules.save(
          scope(),
          staffId,
          {
            version: 1,
            plans: [
              { revision: 1, startsAt: "2025-12-31T23:00:00.000Z", endsAt: null, pattern: value },
            ],
          },
          tx
        )
      );
    }
    async function periodWithShift(overrides: object = {}, periodOverrides: object = {}) {
      const period = await createPeriod(periodOverrides);
      const response = await send("post", `/periods/${period.id}/shifts`, {
        body: { version: period.version, shift: shift(overrides) },
      });
      expect(response.status).toBe(201);
      return {
        periodId: period.id,
        version: response.body.version,
        shiftId: response.body.shifts[0].id,
      };
    }

    it("lets readers see coverage but only managers assign, edit requirements or list candidates", async () => {
      const staff = await newStaff("Reader test");
      const { periodId, version, shiftId } = await periodWithShift();
      expect((await send("get", `/periods/${periodId}/coverage`, { actor: "viewer" })).status).toBe(
        200
      );
      expect((await send("get", `/periods/${periodId}/coverage`, { actor: "staff" })).status).toBe(
        403
      );
      for (const actor of ["viewer", "publisher", "staff"] as const) {
        expect(
          (
            await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
              actor,
              body: { version, staffId: staff.id },
            })
          ).status
        ).toBe(403);
        expect(
          (await send("get", `/periods/${periodId}/shifts/${shiftId}/candidates`, { actor })).status
        ).toBe(403);
        expect(
          (
            await send("patch", `/periods/${periodId}/coverage-requirements`, {
              actor,
              body: { version, requirements: [] },
            })
          ).status
        ).toBe(403);
      }
      const assigned = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        actor: "planner",
        body: { version, staffId: staff.id },
      });
      expect(assigned.status).toBe(201);
      expect(assigned.body.shifts[0].staffId).toBe(staff.id);
      expect(assigned.body).toMatchObject({ version: version + 1, hasUnpublishedChanges: true });
    });

    it("blocks approved absences with a People source id and never exposes reasons", async () => {
      const staff = await newStaff("Absent");
      const other = await newStaff("Present");
      const absence = await recordAbsence(
        staff.id,
        "2026-12-07T10:00:00.000Z",
        "2026-12-07T12:00:00.000Z"
      );
      const { periodId, version, shiftId } = await periodWithShift();
      const rejected = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        body: { version, staffId: staff.id, acknowledgeWarnings: true },
      });
      expect(rejected.status).toBe(409);
      expect(rejected.body.code).toBe("Shifts:ASSIGNMENT_BLOCKED");
      expect(rejected.body.data.conflicts).toEqual([
        expect.objectContaining({
          code: "APPROVED_ABSENCE",
          source: { type: "people.absence", id: absence.id, periodId: null },
          startsAt: "2026-12-07T10:00:00.000Z",
          endsAt: "2026-12-07T12:00:00.000Z",
        }),
      ]);
      const candidates = await send("get", `/periods/${periodId}/shifts/${shiftId}/candidates`);
      expect(candidates.status).toBe(200);
      const list = ShiftCandidateListSchema.parse(candidates.body);
      expect(list.items.find((item) => item.staffId === staff.id)).toMatchObject({
        assignable: false,
      });
      expect(list.items.find((item) => item.staffId === other.id)).toMatchObject({
        assignable: true,
        conflicts: [],
      });
      expect(list.items.some((item) => item.staffId === f.archivedStaff.id)).toBe(false);
      // The People record stays private: no reason or notes in any Shifts response.
      for (const body of [rejected.body, candidates.body]) {
        expect(JSON.stringify(body)).not.toContain(secretReason);
        expect(JSON.stringify(body)).not.toContain(secretNote);
      }
      // Assigned directly through the shift editor, the same rule applies.
      const viaEditor = await send("patch", `/periods/${periodId}/shifts/${shiftId}`, {
        body: { version, shift: shift({ staffId: staff.id }) },
      });
      expect(viaEditor.status).toBe(409);
      expect(viaEditor.body.code).toBe("Shifts:ASSIGNMENT_BLOCKED");
      expect(JSON.stringify(viaEditor.body)).not.toContain(secretReason);
    });

    it("requires acknowledgement for working-pattern warnings and audits accepted codes", async () => {
      const staff = await newStaff("Pattern");
      await publishPattern(staff.id);
      // 09:00–17:00 local ends one hour after the 16:00 pattern end.
      const { periodId, version, shiftId } = await periodWithShift(
        { date: "2026-12-14" },
        {
          startDate: "2026-12-14",
          endDate: "2026-12-20",
        }
      );
      const unacknowledged = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        body: { version, staffId: staff.id },
      });
      expect(unacknowledged.status).toBe(409);
      expect(unacknowledged.body.code).toBe("Shifts:WARNINGS_UNACKNOWLEDGED");
      expect(unacknowledged.body.data.conflicts).toEqual([
        expect.objectContaining({
          code: "OUTSIDE_WORKING_PATTERN",
          severity: "WARNING",
          startsAt: "2026-12-14T15:00:00.000Z",
          endsAt: "2026-12-14T16:00:00.000Z",
        }),
      ]);
      const accepted = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        body: { version, staffId: staff.id, acknowledgeWarnings: true },
      });
      expect(accepted.status).toBe(201);
      const audit = await h.prisma.auditLog.findFirstOrThrow({
        where: { tenantId: f.tenantA, action: "shifts.shift.assigned", entityId: periodId },
      });
      expect(JSON.parse(audit.details ?? "{}")).toMatchObject({
        shiftId,
        staffId: staff.id,
        previousStaffId: null,
        acknowledgedWarnings: ["OUTSIDE_WORKING_PATTERN"],
      });
      const coverage = RosterCoverageSchema.parse(
        (await send("get", `/periods/${periodId}/coverage`)).body
      );
      expect(coverage.totals.shiftsWithWarnings).toBe(1);
    });

    it("rejects stale saves, needs a fresh read before retrying and replays idempotently", async () => {
      const first = await newStaff("Stale A");
      const second = await newStaff("Stale B");
      const { periodId, version, shiftId } = await periodWithShift(
        { date: "2026-12-21" },
        { startDate: "2026-12-21", endDate: "2026-12-27" }
      );
      await send("post", `/periods/${periodId}/shifts`, {
        body: { version, shift: shift({ date: "2026-12-22" }) },
      });
      const stale = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        body: { version, staffId: first.id },
      });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe("Shifts:STALE_VERSION");
      // Revalidate: the fresh coverage carries the current draft version.
      const fresh = RosterCoverageSchema.parse(
        (await send("get", `/periods/${periodId}/coverage`)).body
      );
      expect(fresh.periodVersion).toBe(version + 1);
      const key = randomUUID();
      const body = { version: fresh.periodVersion, staffId: first.id };
      const assigned = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        body,
        key,
      });
      expect(assigned.status).toBe(201);
      const replayed = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        body,
        key,
      });
      expect(replayed.status).toBe(201);
      expect(replayed.body.version).toBe(assigned.body.version);
      const reused = await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
        body: { ...body, staffId: second.id },
        key,
      });
      expect(reused.status).toBe(409);
      expect(reused.body.code).toBe("Shifts:IDEMPOTENCY_KEY_REUSED");
      const unassigned = await send("post", `/periods/${periodId}/shifts/${shiftId}/unassign`, {
        body: { version: assigned.body.version },
      });
      expect(unassigned.status).toBe(201);
      expect(unassigned.body.shifts.find((s: { id: string }) => s.id === shiftId).staffId).toBe(
        null
      );
      expect(
        await h.prisma.auditLog.count({
          where: { tenantId: f.tenantA, action: "shifts.shift.assigned", entityId: periodId },
        })
      ).toBe(1);
    });

    it("computes coverage gaps, overlap blocks, eligibility and archived staff end to end", async () => {
      const anna = await newStaff("Coverage Anna");
      const ben = await newStaff("Coverage Ben");
      const period = await createPeriod({ startDate: "2026-11-02", endDate: "2026-11-08" });
      let version = period.version;
      const requirements = await send("patch", `/periods/${period.id}/coverage-requirements`, {
        body: {
          version,
          requirements: [
            {
              date: "2026-11-02",
              startTime: "09:00",
              endTime: "17:00",
              label: "Desk",
              required: 2,
            },
          ],
        },
      });
      expect(requirements.status).toBe(200);
      expect(requirements.body.hasUnpublishedChanges).toBe(false);
      version = requirements.body.version;
      const eligibility = await send("patch", `/periods/${period.id}/eligibility`, {
        body: { version, eligibility: [{ label: "desk", staffIds: [anna.id, ben.id] }] },
      });
      expect(eligibility.status).toBe(200);
      version = eligibility.body.version;
      const foreign = await send("patch", `/periods/${period.id}/eligibility`, {
        body: { version, eligibility: [{ label: "Bar", staffIds: [f.foreignStaff.id] }] },
      });
      expect(foreign.status).toBe(400);
      expect(foreign.body.code).toBe("Shifts:STAFF_UNKNOWN");

      let response = await send("post", `/periods/${period.id}/shifts`, {
        body: {
          version,
          shift: shift({ date: "2026-11-02", label: "Desk", staffId: anna.id }),
        },
      });
      expect(response.status).toBe(201);
      version = response.body.version;
      response = await send("post", `/periods/${period.id}/shifts`, {
        body: { version, shift: shift({ date: "2026-11-02", label: "Desk" }) },
      });
      version = response.body.version;
      const openId = response.body.shifts.find((s: { staffId: string | null }) => !s.staffId).id;

      let coverage = RosterCoverageSchema.parse(
        (await send("get", `/periods/${period.id}/coverage`)).body
      );
      expect(coverage.requirements[0]).toMatchObject({ assigned: 1, open: 1, gap: 1 });

      // Anna already works this shift: overlap blocks; an ineligible person is blocked too.
      const overlap = await send("post", `/periods/${period.id}/shifts/${openId}/assign`, {
        body: { version, staffId: anna.id },
      });
      expect(overlap.status).toBe(409);
      expect(overlap.body.data.conflicts[0]).toMatchObject({
        code: "OVERLAP",
        source: { type: "shifts.shift", periodId: period.id },
      });
      const ineligible = await send("post", `/periods/${period.id}/shifts/${openId}/assign`, {
        body: { version, staffId: f.ben.id },
      });
      expect(ineligible.body.data.conflicts[0].code).toBe("NOT_ELIGIBLE");
      const unknown = await send("post", `/periods/${period.id}/shifts/${openId}/assign`, {
        body: { version, staffId: f.foreignStaff.id },
      });
      expect(unknown.status).toBe(400);

      response = await send("post", `/periods/${period.id}/shifts/${openId}/assign`, {
        body: { version, staffId: ben.id },
      });
      expect(response.status).toBe(201);
      coverage = RosterCoverageSchema.parse(
        (await send("get", `/periods/${period.id}/coverage`)).body
      );
      expect(coverage.requirements[0]).toMatchObject({ assigned: 2, gap: 0, status: "COVERED" });
      expect(coverage.totals).toMatchObject({ requirementsWithGap: 0, gap: 0 });

      // Archiving staff in People turns the assignment into a blocking conflict and a gap.
      await f.staffRepo.transaction(scope(), (tx) =>
        f.staffRepo.save(
          scope(),
          { ...ben, version: 2, archivedAt: "2026-11-01T10:00:00.000Z" },
          tx
        )
      );
      coverage = RosterCoverageSchema.parse(
        (await send("get", `/periods/${period.id}/coverage`)).body
      );
      expect(coverage.requirements[0]).toMatchObject({ assigned: 1, blocked: 1, gap: 1 });
      expect(coverage.shiftConflicts[0].conflicts[0]).toMatchObject({
        code: "ARCHIVED_STAFF",
        source: { type: "people.staff", id: ben.id },
      });
    });

    it("isolates coverage and assignment across tenants and workspaces", async () => {
      const { periodId, version, shiftId } = await periodWithShift(
        { date: "2026-11-09" },
        { startDate: "2026-11-09", endDate: "2026-11-15" }
      );
      expect(
        (await send("get", `/periods/${periodId}/coverage`, { actor: "outsider" })).status
      ).toBe(404);
      expect(
        (
          await send("get", `/periods/${periodId}/coverage`, {
            actor: "manager",
            workspaceId: f.workspaceA2,
          })
        ).status
      ).toBe(404);
      expect(
        (
          await send("post", `/periods/${periodId}/shifts/${shiftId}/assign`, {
            actor: "outsider",
            body: { version, staffId: f.anna.id },
          })
        ).status
      ).toBe(404);
      const outsiderPeriod = await createPeriod({}, "outsider");
      expect(
        (await send("get", `/periods/${outsiderPeriod.id}/coverage`, { actor: "manager" })).status
      ).toBe(404);
      const coverage = await f.coverage.coverage(periodId, f.ctx("manager"));
      expect(coverage.periodId).toBe(periodId);
    });
  }
);
