import { Inject, Injectable } from "@nestjs/common";
import type { TrainingStaff } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { USER_REPOSITORY_TOKEN, type UserRepositoryPort } from "../../identity/public";
import { StaffOperationsLookup } from "../../people/public";
import type { LearningScope } from "./ports/learning-repository.port";

export type StaffDirectory = ReadonlyMap<string, TrainingStaff>;

/**
 * Names Learning shows next to its own records. People owns staff profiles and Identity owns
 * accounts; Learning stores their ids only and reads names on every request.
 */
@Injectable()
export class LearningDirectory {
  constructor(
    private readonly staff: StaffOperationsLookup,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: Pick<UserRepositoryPort, "findById">
  ) {}

  /** Every staff profile of the workspace by id, archived ones included. */
  async staffById(scope: LearningScope, tx?: TransactionContext): Promise<StaffDirectory> {
    return new Map(
      (await this.staff.list(scope, tx)).map((profile) => [
        profile.id,
        {
          staffId: profile.id,
          displayName: profile.displayName,
          archived: profile.archivedAt !== null,
        },
      ])
    );
  }

  /** The current staff profile linked to this account, if any. */
  async ownStaffId(
    scope: LearningScope,
    userId: string,
    tx?: TransactionContext
  ): Promise<string | null> {
    return (await this.staff.forAccount(scope, userId, tx))?.id ?? null;
  }

  /** Current staff who name this profile as their manager. Direct reports only. */
  async reportIds(
    scope: LearningScope,
    managerStaffId: string,
    tx?: TransactionContext
  ): Promise<Set<string>> {
    return new Set((await this.staff.reportsOf(scope, managerStaffId, tx)).map(({ id }) => id));
  }

  async userNames(userIds: readonly string[], tx?: TransactionContext) {
    const names = new Map<string, string | null>();
    for (const userId of new Set(userIds)) {
      names.set(userId, (await this.users.findById(userId, tx))?.getName() ?? null);
    }
    return names;
  }
}
