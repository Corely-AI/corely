import { NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type {
  RosterPeriod,
  RosterPeriodSummary,
  RosterPeriodView,
  ShiftTemplate,
} from "@corely/contracts";
import type { AuditPort, ClockPort, TransactionContext } from "@corely/kernel";
import type { RosterChangeContext } from "../domain/roster-period";
import type { ShiftsAuthorization } from "./shifts-access.service";
import type { ShiftsRepositoryPort, ShiftsScope } from "./ports/shifts-repository.port";

export async function requirePeriod(
  repo: ShiftsRepositoryPort,
  scope: ShiftsScope,
  id: string,
  tx?: TransactionContext
): Promise<RosterPeriod> {
  const period = await repo.getPeriod(scope, id, tx);
  if (!period) {
    throw new NotFoundException("Roster period not found");
  }
  return period;
}

export async function requireTemplate(
  repo: ShiftsRepositoryPort,
  scope: ShiftsScope,
  id: string,
  tx?: TransactionContext
): Promise<ShiftTemplate> {
  const template = await repo.getTemplate(scope, id, tx);
  if (!template) {
    throw new NotFoundException("Shift template not found");
  }
  return template;
}

export function toRosterView(period: RosterPeriod, auth: ShiftsAuthorization): RosterPeriodView {
  return { ...period, access: auth.access };
}

export function toRosterSummary(period: RosterPeriod): RosterPeriodSummary {
  // Coverage settings stay on the detail view; list summaries omit them.
  const {
    shifts,
    coverageRequirements: _requirements,
    eligibility: _eligibility,
    ...rest
  } = period;
  return {
    ...rest,
    shiftCount: shifts.length,
    openShiftCount: shifts.filter((shift) => shift.staffId === null).length,
  };
}

export function changeContext(clock: ClockPort): RosterChangeContext {
  return { now: clock.now().toISOString(), newId: randomUUID };
}

export interface ShiftsAuditEntry {
  action: string;
  entityType: "RosterPeriod" | "ShiftTemplate" | "ShiftsSettings";
  entityId: string;
  metadata: Record<string, unknown>;
}

/** Audit rows carry workspace and record references only; never personnel details. */
export async function recordShiftsAudit(
  audit: AuditPort,
  auth: Pick<ShiftsAuthorization, "scope" | "userId">,
  entry: ShiftsAuditEntry,
  tx: TransactionContext
): Promise<void> {
  await audit.log(
    {
      tenantId: auth.scope.tenantId,
      userId: auth.userId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      metadata: { workspaceId: auth.scope.workspaceId, ...entry.metadata },
    },
    tx
  );
}
