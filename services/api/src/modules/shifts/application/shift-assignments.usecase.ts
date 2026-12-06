import { Inject, Injectable } from "@nestjs/common";
import {
  AssignShiftSchema,
  UnassignShiftSchema,
  type RosterPeriodView,
  type ShiftConflict,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
} from "@corely/kernel";
import type { UseCaseContext } from "@corely/kernel";
import { assertRosterEditable } from "../domain/roster-period";
import { assignShift, unassignShift } from "../domain/shift-assignment";
import { ShiftsRuleViolation } from "../domain/shifts-rule-violation";
import { RosterPermissionSets, type ShiftsAuthorization } from "./shifts-access.service";
import { ShiftsCommandRunner, staleVersion } from "./shifts-command-runner";
import { ShiftConflictService } from "./shift-conflict.service";
import { changeContext, recordShiftsAudit, requirePeriod, toRosterView } from "./roster-support";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsResultReference,
} from "./ports/shifts-repository.port";
import { SHIFTS_STAFF_DIRECTORY, type ShiftsStaffDirectoryPort } from "./ports/shifts-staff.port";

/** Assign/unassign commands on a period's working draft (SHIFT-02). */
@Injectable()
export class ShiftAssignmentsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_STAFF_DIRECTORY) private readonly directory: ShiftsStaffDirectoryPort,
    private readonly runner: ShiftsCommandRunner,
    private readonly conflicts: ShiftConflictService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /**
   * Re-evaluates every rule inside the workspace-serialized transaction with fresh People facts,
   * so a client's earlier candidate list is never trusted.
   */
  assign(
    periodId: string,
    shiftId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = AssignShiftSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["shift.assign", periodId, shiftId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        // People lock after the Shifts lock (held by the runner): archival cannot interleave.
        await this.directory.lock(auth.scope, tx);
        if (!(await this.directory.get(auth.scope, input.staffId, tx))) {
          throw new ShiftsRuleViolation(
            "STAFF_UNKNOWN",
            "The assigned staff member does not exist in this workspace"
          );
        }
        const now = changeContext(this.clock).now;
        const { period, previous, shift } = assignShift(current, shiftId, input.staffId, now);
        const accepted = await this.conflicts.assertAssignment(
          auth.scope,
          period,
          shift,
          input.staffId,
          input.acknowledgeWarnings,
          tx
        );
        await this.repo.savePeriod(auth.scope, period, tx);
        await this.record(auth, period.id, period.version, "assigned", shift.id, tx, {
          staffId: shift.staffId,
          previousStaffId: previous.staffId,
          acknowledgedWarnings: codes(accepted),
        });
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  unassign(
    periodId: string,
    shiftId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = UnassignShiftSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["shift.unassign", periodId, shiftId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        const { period, previous, shift } = unassignShift(
          current,
          shiftId,
          changeContext(this.clock).now
        );
        await this.repo.savePeriod(auth.scope, period, tx);
        await this.record(auth, period.id, period.version, "unassigned", shift.id, tx, {
          staffId: null,
          previousStaffId: previous.staffId,
        });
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

  private record(
    auth: ShiftsAuthorization,
    periodId: string,
    version: number,
    change: "assigned" | "unassigned",
    shiftId: string,
    tx: TransactionContext,
    metadata: Record<string, unknown>
  ) {
    // Staff references and rule codes only; never absence details.
    return recordShiftsAudit(
      this.audit,
      auth,
      {
        action: `shifts.shift.${change}`,
        entityType: "RosterPeriod",
        entityId: periodId,
        metadata: { version, shiftId, ...metadata },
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

function codes(conflicts: readonly ShiftConflict[]) {
  return [...new Set(conflicts.map((conflict) => conflict.code))];
}
