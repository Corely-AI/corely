import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  AddPlannedShiftSchema,
  ApplyShiftTemplateSchema,
  PlannedShiftInputSchema,
  RemovePlannedShiftSchema,
  UpdatePlannedShiftSchema,
  type PlannedShift,
  type RosterPeriodView,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  addShifts,
  assertRosterEditable,
  planShift,
  removeShift,
  type PlannedShiftFields,
  replaceShift,
} from "../domain/roster-period";
import { expandShiftTemplate } from "../domain/shift-template";
import { RosterPermissionSets, type ShiftsAuthorization } from "./shifts-access.service";
import { ShiftsCommandRunner, staleVersion } from "./shifts-command-runner";
import { ShiftsStaffService } from "./shifts-staff.service";
import { ShiftConflictService } from "./shift-conflict.service";
import {
  changeContext,
  recordShiftsAudit,
  requirePeriod,
  requireTemplate,
  toRosterView,
} from "./roster-support";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsResultReference,
} from "./ports/shifts-repository.port";

type ShiftChange = "added" | "updated" | "removed";
type ParsedShift = ReturnType<typeof PlannedShiftInputSchema.parse>;

/** Explicit field copy keeps the domain input exact even under the API's non-strict compiler. */
function shiftFields(shift: ParsedShift): PlannedShiftFields {
  return {
    date: shift.date,
    startTime: shift.startTime,
    endTime: shift.endTime,
    label: shift.label,
    staffId: shift.staffId ?? null,
    note: shift.note ?? null,
  };
}

/** Planned shifts inside a period's working draft, including template application. */
@Injectable()
export class PlannedShiftsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    private readonly runner: ShiftsCommandRunner,
    private readonly staff: ShiftsStaffService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly conflicts: ShiftConflictService
  ) {}

  add(
    periodId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = AddPlannedShiftSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["shift.add", periodId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        const shift = planShift(current, shiftFields(input.shift), randomUUID());
        await this.staff.assertAssignable(auth.scope, shift.staffId ? [shift.staffId] : [], tx);
        const period = addShifts(current, [shift], changeContext(this.clock).now);
        // Staffed shifts pass the same conflict rules as the assign command.
        const accepted = shift.staffId
          ? await this.conflicts.assertAssignment(
              auth.scope,
              period,
              shift,
              shift.staffId,
              input.acknowledgeWarnings ?? false,
              tx
            )
          : [];
        await this.repo.savePeriod(auth.scope, period, tx);
        await this.recordChange(auth, period.id, period.version, "added", shift, tx, {
          acknowledgedWarnings: accepted.map((conflict) => conflict.code),
        });
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  update(
    periodId: string,
    shiftId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = UpdatePlannedShiftSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["shift.update", periodId, shiftId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        const { period, previous, shift } = replaceShift(
          current,
          shiftId,
          shiftFields(input.shift),
          changeContext(this.clock).now
        );
        // Only a changed reference is revalidated; an unchanged one is checked again on publish.
        if (shift.staffId && shift.staffId !== previous.staffId) {
          await this.staff.assertAssignable(auth.scope, [shift.staffId], tx);
        }
        const moved =
          shift.startsAt !== previous.startsAt ||
          shift.endsAt !== previous.endsAt ||
          shift.label !== previous.label;
        // Reassigning or moving a staffed shift re-runs the conflict rules.
        const accepted =
          shift.staffId && (shift.staffId !== previous.staffId || moved)
            ? await this.conflicts.assertAssignment(
                auth.scope,
                period,
                shift,
                shift.staffId,
                input.acknowledgeWarnings ?? false,
                tx
              )
            : [];
        await this.repo.savePeriod(auth.scope, period, tx);
        await this.recordChange(auth, period.id, period.version, "updated", shift, tx, {
          previousStaffId: previous.staffId,
          acknowledgedWarnings: accepted.map((conflict) => conflict.code),
        });
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  remove(
    periodId: string,
    shiftId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = RemovePlannedShiftSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["shift.remove", periodId, shiftId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        const { period, removed } = removeShift(current, shiftId, changeContext(this.clock).now);
        await this.repo.savePeriod(auth.scope, period, tx);
        await this.recordChange(auth, period.id, period.version, "removed", removed, tx);
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  /** Adds open shifts for every matching day; existing shifts are never replaced. */
  applyTemplate(
    periodId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = ApplyShiftTemplateSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["template.apply", periodId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        const template = await requireTemplate(this.repo, auth.scope, input.templateId, tx);
        if (template.version !== input.templateVersion) {
          throw new ConflictException({
            message: "The template changed. Reload it before applying.",
            code: "Shifts:STALE_TEMPLATE",
          });
        }
        const shifts = expandShiftTemplate(template, current, randomUUID);
        const period = addShifts(current, shifts, changeContext(this.clock).now);
        await this.repo.savePeriod(auth.scope, period, tx);
        await recordShiftsAudit(
          this.audit,
          auth,
          {
            action: "shifts.template.applied",
            entityType: "RosterPeriod",
            entityId: period.id,
            metadata: {
              version: period.version,
              templateId: template.id,
              templateVersion: template.version,
              createdShiftCount: shifts.length,
            },
          },
          tx
        );
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  private async editablePeriod(
    auth: ShiftsAuthorization,
    periodId: string,
    expectedVersion: number,
    tx: TransactionContext
  ) {
    const period = await requirePeriod(this.repo, auth.scope, periodId, tx);
    if (period.version !== expectedVersion) {
      throw staleVersion();
    }
    assertRosterEditable(period);
    return period;
  }

  private recordChange(
    auth: ShiftsAuthorization,
    periodId: string,
    version: number,
    change: ShiftChange,
    shift: PlannedShift,
    tx: TransactionContext,
    details?: { previousStaffId?: string | null; acknowledgedWarnings: string[] }
  ) {
    return recordShiftsAudit(
      this.audit,
      auth,
      {
        action: "shifts.shift.changed",
        entityType: "RosterPeriod",
        entityId: periodId,
        metadata: {
          version,
          change,
          shiftId: shift.id,
          date: shift.date,
          staffId: shift.staffId,
          ...details,
        },
      },
      tx
    );
  }

  private readonly replayPeriod = async (
    auth: ShiftsAuthorization,
    reference: ShiftsResultReference,
    tx: TransactionContext
  ): Promise<RosterPeriodView> =>
    toRosterView(await requirePeriod(this.repo, auth.scope, reference.id, tx), auth);
}
