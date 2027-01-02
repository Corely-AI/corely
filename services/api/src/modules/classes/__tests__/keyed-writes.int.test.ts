import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { AUDIT_PORT, type AuditPort, type UseCaseContext } from "@corely/kernel";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { CLASSES_SETTINGS_REPOSITORY_PORT } from "../application/ports/classes-settings-repository.port";
import { IDEMPOTENCY_STORAGE_PORT_TOKEN } from "../application/ports/idempotency.port";
import { BulkUpsertAttendanceUseCase } from "../application/use-cases/bulk-upsert-attendance.usecase";
import { CreateClassGroupUseCase } from "../application/use-cases/create-class-group.usecase";
import { CreateCohortFromProgramUseCase } from "../application/use-cases/create-cohort-from-program.usecase";
import { CreateMilestoneUseCase } from "../application/use-cases/create-milestone.usecase";
import { CreateProgramUseCase } from "../application/use-cases/create-program.usecase";
import { CreateRecurringSessionsUseCase } from "../application/use-cases/create-recurring-sessions.usecase";
import { CreateResourceUseCase } from "../application/use-cases/create-resource.usecase";
import { CreateSessionUseCase } from "../application/use-cases/create-session.usecase";
import { UpdateSessionUseCase } from "../application/use-cases/update-session.usecase";
import { UpsertEnrollmentUseCase } from "../application/use-cases/upsert-enrollment.usecase";
import { ClassesModule } from "../classes.module";
import type { ClassesBillingSettings } from "../domain/entities/classes.entities";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("Keyed class writes (PostgreSQL)", () => {
  let db: PostgresTestDb;
  let module: TestingModule;
  let ctx: UseCaseContext;
  let secondCtx: UseCaseContext;
  let tenantId: string;

  beforeAll(async () => {
    db = await createTestDb();
    module = await Test.createTestingModule({ imports: [ClassesModule] })
      .overrideProvider(PrismaService)
      .useValue(db.client)
      .compile();
    await module.init();
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: "keyed@example.test", idempotencyKey: "keyed" }));
    tenantId = owner.tenantId;
    const contextFor = async (name: string): Promise<UseCaseContext> => {
      const { workspace } = await module
        .get(CreateWorkspaceUseCase)
        .execute({ tenantId, userId: owner.userId, name, kind: "COMPANY" });
      return {
        tenantId,
        workspaceId: workspace.id,
        userId: owner.userId,
        metadata: { permissions: ["*"] },
      };
    };
    ctx = await contextFor("keyed-first");
    secondCtx = await contextFor("keyed-second");
  });
  afterAll(async () => {
    await module?.close();
    await db?.down();
    await stopSharedContainer();
  });

  const program = (key: string, context = ctx) =>
    module.get(CreateProgramUseCase).execute(
      {
        title: key,
        sessionTemplates: [
          { index: 1, title: "Reading", type: "LECTURE" },
          { index: 2, title: "Writing", type: "LAB" },
        ],
        milestoneTemplates: [{ index: 1, title: "Mock exam", type: "ASSESSMENT", required: true }],
        idempotencyKey: key,
      },
      context
    );
  const group = (key: string, context = ctx) =>
    module.get(CreateClassGroupUseCase).execute(
      {
        name: key,
        subject: "German",
        level: "B1",
        defaultPricePerSession: 2000,
        currency: "EUR",
        startAt: "2027-03-01T00:00:00.000Z",
        endAt: "2027-06-30T00:00:00.000Z",
        idempotencyKey: key,
      },
      context
    );
  const session = (classGroupId: string, startsAt: string, idempotencyKey?: string) =>
    module.get(CreateSessionUseCase).execute({ classGroupId, startsAt, idempotencyKey }, ctx);
  const enrol = (classGroupId: string, studentClientId: string) =>
    module
      .get(UpsertEnrollmentUseCase)
      .execute({ classGroupId, studentClientId, payerClientId: studentClientId }, ctx);
  const saveSettings = (settings: ClassesBillingSettings) =>
    module.get(CLASSES_SETTINGS_REPOSITORY_PORT).saveSettings(tenantId, ctx.workspaceId, settings);
  const lockMonth = (month: string) =>
    db.client.classMonthlyBillingRun.create({
      data: {
        tenantId,
        workspaceId: ctx.workspaceId!,
        month,
        status: "LOCKED",
        runId: month,
        createdByUserId: ctx.userId!,
      },
    });
  /** Puts a stored result where it was before results were scoped to a workspace. */
  const moveToEarlierEntry = async (key: string) => {
    const scope = `@${ctx.workspaceId}`;
    const entry = await db.client.idempotencyKey.findFirstOrThrow({
      where: { tenantId, key, actionKey: { endsWith: scope } },
    });
    await db.client.idempotencyKey.update({
      where: { id: entry.id },
      data: { actionKey: entry.actionKey.slice(0, -scope.length) },
    });
  };

  it("runs simultaneous requests with one key once", async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () => program("simultaneous")));
    expect(new Set(results.map((result) => result.program.id)).size).toBe(1);
    expect(await db.client.classProgram.count({ where: { title: "simultaneous" } })).toBe(1);
  });

  it("leaves nothing behind when a write fails, so a repeat starts again", async () => {
    const outline = await program("failing-outline");
    const cohort = () =>
      module.get(CreateCohortFromProgramUseCase).execute(
        {
          programId: outline.program.id,
          cohortName: "failing-cohort",
          subject: "German",
          level: "B1",
          kind: "COHORT",
          timezone: "Europe/Berlin",
          deliveryMode: "ONLINE",
          defaultPricePerSession: 2000,
          currency: "EUR",
          generateSessionsFromTemplates: true,
          sessionStartAt: "2027-02-01T17:00:00.000Z",
          idempotencyKey: "failing-cohort",
        },
        ctx
      );
    const groups = () => db.client.classGroup.count({ where: { name: "failing-cohort" } });
    // The audit entry is the last write before the retry result.
    const audit = vi
      .spyOn(module.get<AuditPort>(AUDIT_PORT), "log")
      .mockRejectedValueOnce(new Error("audit unavailable"));
    try {
      await expect(cohort()).rejects.toThrow("audit unavailable");
    } finally {
      audit.mockRestore();
    }
    expect(await groups()).toBe(0);

    const created = await cohort();
    expect(created).toMatchObject({ createdSessionCount: 2, createdMilestoneCount: 1 });
    expect(await cohort()).toEqual(created);
    expect(await groups()).toBe(1);
    expect(
      await db.client.classSession.count({ where: { classGroupId: created.classGroupId } })
    ).toBe(2);
  });

  it("undoes the record, audit entry and event when the retry result is not saved", async () => {
    const classGroup = await group("failing-store");
    const milestone = () =>
      module.get(CreateMilestoneUseCase).execute(
        {
          classGroupId: classGroup.id,
          title: "Mock exam",
          type: "ASSESSMENT",
          required: true,
          idempotencyKey: "failing-store",
        },
        ctx
      );
    const saved = async () => ({
      records: await db.client.classMilestone.count({ where: { classGroupId: classGroup.id } }),
      audits: await db.client.auditLog.count({ where: { tenantId, entity: "ClassMilestone" } }),
      events: await db.client.outboxEvent.count({
        where: { tenantId, payloadJson: { contains: classGroup.id } },
      }),
    });
    const before = await saved();
    let written: Awaited<ReturnType<typeof saved>> | undefined;
    const store = vi
      .spyOn(module.get(IDEMPOTENCY_STORAGE_PORT_TOKEN), "store")
      .mockImplementationOnce(async (...args: unknown[]) => {
        const tx = args[4] as PostgresTestDb["client"];
        written = {
          records: await tx.classMilestone.count({ where: { classGroupId: classGroup.id } }),
          audits: await tx.auditLog.count({ where: { tenantId, entity: "ClassMilestone" } }),
          events: await tx.outboxEvent.count({
            where: { tenantId, payloadJson: { contains: classGroup.id } },
          }),
        };
        throw new Error("store unavailable");
      });
    try {
      await expect(milestone()).rejects.toThrow("store unavailable");
    } finally {
      store.mockRestore();
    }
    const once = { records: 1, audits: before.audits + 1, events: 1 };
    expect(written).toEqual(once);
    expect(await saved()).toEqual(before);

    const created = await milestone();
    expect(await milestone()).toEqual(created);
    expect(await saved()).toEqual(once);
  });

  it("repeats a saved result after its month is locked, and refuses a new write", async () => {
    const classGroup = await group("locked-month");
    const startsAt = "2027-09-01T17:00:00.000Z";
    const created = await session(classGroup.id, startsAt, "locked-session");
    const enrollment = await enrol(classGroup.id, "locked-student");
    const attendance = (status: "PRESENT" | "ABSENT", idempotencyKey: string) =>
      module.get(BulkUpsertAttendanceUseCase).execute(
        {
          sessionId: created.id,
          items: [{ enrollmentId: enrollment.id, status, billable: status === "PRESENT" }],
          idempotencyKey,
        },
        ctx
      );
    const present = await attendance("PRESENT", "locked-present");
    await attendance("ABSENT", "locked-absent");
    await lockMonth("2027-09");

    const { billingMonthStatus: _status, ...repeated } = await session(
      classGroup.id,
      startsAt,
      "locked-session"
    );
    expect(created).toMatchObject(repeated);
    await expect(
      session(classGroup.id, "2027-09-08T17:00:00.000Z", "locked-other")
    ).rejects.toMatchObject({ code: "Classes:MonthLocked" });

    await saveSettings({
      billingMonthStrategy: "ARREARS_PREVIOUS_MONTH",
      billingBasis: "ATTENDED_SESSIONS",
      attendanceMode: "MANUAL",
    });
    expect(await attendance("PRESENT", "locked-present")).toEqual(present);
    await expect(attendance("PRESENT", "locked-again")).rejects.toMatchObject({
      code: "Classes:MonthLocked",
    });
    const rows = await db.client.classAttendance.findMany({ where: { sessionId: created.id } });
    expect(rows.map((row) => row.status)).toEqual(["ABSENT"]);
  });

  it("keeps a session open when its attendance cannot be filled, so a repeat fills it", async () => {
    await saveSettings({
      billingMonthStrategy: "ARREARS_PREVIOUS_MONTH",
      billingBasis: "ATTENDED_SESSIONS",
      attendanceMode: "AUTO_FULL",
    });
    const classGroup = await group("auto-fill");
    await enrol(classGroup.id, "auto-1");
    await enrol(classGroup.id, "auto-2");
    const { id } = await session(classGroup.id, "2027-10-01T17:00:00.000Z");
    const finish = () =>
      module.get(UpdateSessionUseCase).execute({ sessionId: id, status: "DONE" }, ctx);
    const state = async () => ({
      status: (await db.client.classSession.findUniqueOrThrow({ where: { id } })).status,
      attendance: await db.client.classAttendance.count({ where: { sessionId: id } }),
      audits: await db.client.auditLog.count({ where: { entityId: id } }),
    });
    const before = await state();

    // The session and its attendance are written before this last audit entry.
    const auditPort = module.get<AuditPort>(AUDIT_PORT);
    const log = auditPort.log.bind(auditPort);
    const audit = vi
      .spyOn(auditPort, "log")
      .mockImplementation((entry, tx) =>
        entry.action === "classes.attendance.autofilled"
          ? Promise.reject(new Error("audit unavailable"))
          : log(entry, tx)
      );
    try {
      await expect(finish()).rejects.toThrow("audit unavailable");
    } finally {
      audit.mockRestore();
    }
    expect(await state()).toEqual(before);

    await finish();
    expect(await state()).toEqual({ status: "DONE", attendance: 2, audits: before.audits + 2 });
  });

  it("returns results stored before they were scoped, for the workspace that owns them only", async () => {
    const classGroup = await group("earlier-group");
    const outline = await program("earlier-program");
    const inGroup = { classGroupId: classGroup.id };
    const session = await module
      .get(CreateSessionUseCase)
      .execute({ ...inGroup, startsAt: "2027-03-01T17:00:00.000Z" }, ctx);
    const enrollmentInput = { ...inGroup, studentClientId: "student-1", payerClientId: "payer-1" };
    const enrollment = await module.get(UpsertEnrollmentUseCase).execute(enrollmentInput, ctx);

    const writes: Record<string, (idempotencyKey: string) => Promise<unknown>> = {
      session: (idempotencyKey) =>
        module
          .get(CreateSessionUseCase)
          .execute({ ...inGroup, startsAt: "2027-03-02T17:00:00.000Z", idempotencyKey }, ctx),
      series: (idempotencyKey) =>
        module.get(CreateRecurringSessionsUseCase).execute(
          {
            ...inGroup,
            startDate: "2027-04-01",
            endDate: "2027-04-14",
            weekdays: [1, 4],
            time: "18:00",
            durationMinutes: 90,
            timezone: "Europe/Berlin",
            idempotencyKey,
          },
          ctx
        ),
      cohort: (idempotencyKey) =>
        module.get(CreateCohortFromProgramUseCase).execute(
          {
            programId: outline.program.id,
            cohortName: "earlier-cohort",
            subject: "German",
            level: "B1",
            kind: "COHORT",
            timezone: "Europe/Berlin",
            deliveryMode: "ONLINE",
            defaultPricePerSession: 2000,
            currency: "EUR",
            generateSessionsFromTemplates: false,
            idempotencyKey,
          },
          ctx
        ),
      milestone: (idempotencyKey) =>
        module.get(CreateMilestoneUseCase).execute(
          {
            ...inGroup,
            title: "Mock",
            type: "ASSESSMENT",
            required: true,
            dueAt: "2027-05-01T00:00:00.000Z",
            idempotencyKey,
          },
          ctx
        ),
      resource: (idempotencyKey) =>
        module.get(CreateResourceUseCase).execute(
          {
            ...inGroup,
            title: "Link",
            type: "LINK",
            url: "https://example.test",
            visibility: "ENROLLED_ONLY",
            idempotencyKey,
          },
          ctx
        ),
      enrollment: (idempotencyKey) =>
        module.get(UpsertEnrollmentUseCase).execute({ ...enrollmentInput, idempotencyKey }, ctx),
      attendance: (idempotencyKey) =>
        module.get(BulkUpsertAttendanceUseCase).execute(
          {
            sessionId: session.id,
            items: [{ enrollmentId: enrollment.id, status: "PRESENT", billable: true }],
            idempotencyKey,
          },
          ctx
        ),
      program: () => program("earlier-program"),
      group: () => group("earlier-group"),
    };
    // These two were created above, so writing them again is already a repeat.
    const originals: Record<string, unknown> = { program: outline, group: classGroup };
    for (const [name, write] of Object.entries(writes)) {
      const key = `earlier-${name}`;
      const first = originals[name] ?? (await write(key));
      await moveToEarlierEntry(key);
      const log = vi.spyOn(module.get<AuditPort>(AUDIT_PORT), "log");
      const repeat = await write(key);
      // No audit entry means that nothing was written again.
      expect({ name, writes: log.mock.calls.length }).toEqual({ name, writes: 0 });
      log.mockRestore();
      // Dates included: the HTTP mappers need them as dates, not as the stored text.
      expect(repeat).toEqual(first);
    }

    // The other workspace does not receive the first one's results.
    const otherProgram = await program("earlier-program", secondCtx);
    expect(otherProgram.program.id).not.toBe(outline.program.id);
    expect(otherProgram.program.workspaceId).toBe(secondCtx.workspaceId);
    expect((await group("earlier-group", secondCtx)).id).not.toBe(classGroup.id);
  });

  it("does not match a key that contains another workspace's identifier", async () => {
    const crafted = [`${secondCtx.workspaceId}:lesson`, `lesson@${secondCtx.workspaceId}`];
    const earlier = [];
    for (const key of crafted) {
      earlier.push((await program(key)).program.id);
      await moveToEarlierEntry(key);
    }

    const other = await program("lesson", secondCtx);
    expect(earlier).not.toContain(other.program.id);
    expect(other.program.workspaceId).toBe(secondCtx.workspaceId);
    expect((await program("lesson", secondCtx)).program.id).toBe(other.program.id);
    // The earlier results are still there for the workspace that owns them.
    for (const [index, key] of crafted.entries()) {
      expect((await program(key)).program.id).toBe(earlier[index]);
    }
  });

  it("saves a long series in one request", async () => {
    const classGroup = await group("long-series");
    const sessions = await module.get(CreateRecurringSessionsUseCase).execute(
      {
        classGroupId: classGroup.id,
        startDate: "2027-01-01",
        endDate: "2028-12-31",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        time: "09:00",
        durationMinutes: 45,
        timezone: "Europe/Berlin",
        idempotencyKey: "long-series",
      },
      ctx
    );
    expect(sessions).toHaveLength(731);
  });
});
