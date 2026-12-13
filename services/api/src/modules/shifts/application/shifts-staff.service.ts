import { Inject, Injectable } from "@nestjs/common";
import type { ShiftsStaffOptionList } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { ShiftsRuleViolation } from "../domain/shifts-rule-violation";
import { RosterPermissionSets, ShiftsAccessService } from "./shifts-access.service";
import { SHIFTS_STAFF_DIRECTORY, type ShiftsStaffDirectoryPort } from "./ports/shifts-staff.port";
import type { ShiftsScope } from "./ports/shifts-repository.port";

/** Validates People staff references and exposes neutral staff options to roster planners. */
@Injectable()
export class ShiftsStaffService {
  constructor(
    @Inject(SHIFTS_STAFF_DIRECTORY) private readonly staff: ShiftsStaffDirectoryPort,
    private readonly access: ShiftsAccessService
  ) {}

  /**
   * Rejects unknown (including other-workspace) and archived staff. Holds the People workspace
   * lock so staff archival cannot interleave with the caller's roster write.
   */
  async assertAssignable(
    scope: ShiftsScope,
    staffIds: readonly string[],
    tx: TransactionContext
  ): Promise<void> {
    if (staffIds.length === 0) {
      return;
    }
    await this.staff.lock(scope, tx);
    for (const staffId of new Set(staffIds)) {
      const fact = await this.staff.get(scope, staffId, tx);
      if (!fact) {
        throw new ShiftsRuleViolation(
          "STAFF_UNKNOWN",
          "The assigned staff member does not exist in this workspace"
        );
      }
      if (fact.archivedAt) {
        throw new ShiftsRuleViolation(
          "STAFF_ARCHIVED",
          "Archived staff cannot be assigned to shifts"
        );
      }
    }
  }

  async options(ctx: UseCaseContext): Promise<ShiftsStaffOptionList> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    const items = (await this.staff.list(auth.scope))
      .map(({ id, displayName, archivedAt }) => ({ id, displayName, archived: !!archivedAt }))
      .sort(
        (first, second) =>
          first.displayName.localeCompare(second.displayName) || first.id.localeCompare(second.id)
      );
    return { items };
  }
}
