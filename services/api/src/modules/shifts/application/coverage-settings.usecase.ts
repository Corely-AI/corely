import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  UpdateCoverageRequirementsSchema,
  UpdateShiftEligibilitySchema,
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
  normalizeEligibility,
  planCoverageRequirements,
  setCoverageRequirements,
  setShiftEligibility,
} from "../domain/coverage-settings";
import { assertRosterEditable } from "../domain/roster-period";
import { ShiftsRuleViolation } from "../domain/shifts-rule-violation";
import { RosterPermissionSets, type ShiftsAuthorization } from "./shifts-access.service";
import { ShiftsCommandRunner, staleVersion } from "./shifts-command-runner";
import { changeContext, recordShiftsAudit, requirePeriod, toRosterView } from "./roster-support";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsResultReference,
} from "./ports/shifts-repository.port";
import { SHIFTS_STAFF_DIRECTORY, type ShiftsStaffDirectoryPort } from "./ports/shifts-staff.port";

/** Coverage requirements and label eligibility of a period (replace-all commands). */
@Injectable()
export class CoverageSettingsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_STAFF_DIRECTORY) private readonly directory: ShiftsStaffDirectoryPort,
    private readonly runner: ShiftsCommandRunner,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  updateRequirements(
    periodId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = UpdateCoverageRequirementsSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["coverage.requirements", periodId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        const requirements = planCoverageRequirements(
          current,
          input.requirements.map((requirement) => ({
            ...(requirement.id ? { id: requirement.id } : {}),
            date: requirement.date,
            startTime: requirement.startTime,
            endTime: requirement.endTime,
            label: requirement.label,
            required: requirement.required,
          })),
          randomUUID
        );
        const period = setCoverageRequirements(
          current,
          requirements,
          changeContext(this.clock).now
        );
        await this.repo.savePeriod(auth.scope, period, tx);
        await this.record(auth, period.id, "shifts.coverage.requirements-updated", tx, {
          version: period.version,
          requirementCount: requirements.length,
        });
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  updateEligibility(
    periodId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = UpdateShiftEligibilitySchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["coverage.eligibility", periodId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await this.editablePeriod(auth, periodId, input.version, tx);
        const eligibility = normalizeEligibility(
          input.eligibility.map((entry) => ({ label: entry.label, staffIds: entry.staffIds }))
        );
        await this.assertKnownStaff(
          auth,
          eligibility.flatMap((entry) => entry.staffIds),
          tx
        );
        const period = setShiftEligibility(current, eligibility, changeContext(this.clock).now);
        await this.repo.savePeriod(auth.scope, period, tx);
        await this.record(auth, period.id, "shifts.coverage.eligibility-updated", tx, {
          version: period.version,
          labelCount: eligibility.length,
        });
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  /** Unknown and other-workspace staff are rejected alike (no existence leak). */
  private async assertKnownStaff(
    auth: ShiftsAuthorization,
    staffIds: readonly string[],
    tx: TransactionContext
  ) {
    if (staffIds.length === 0) {
      return;
    }
    await this.directory.lock(auth.scope, tx);
    const known = new Set((await this.directory.list(auth.scope, tx)).map((fact) => fact.id));
    if (staffIds.some((staffId) => !known.has(staffId))) {
      throw new ShiftsRuleViolation(
        "STAFF_UNKNOWN",
        "An eligible staff member does not exist in this workspace"
      );
    }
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
    action: string,
    tx: TransactionContext,
    metadata: Record<string, unknown>
  ) {
    return recordShiftsAudit(
      this.audit,
      auth,
      { action, entityType: "RosterPeriod", entityId: periodId, metadata },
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
