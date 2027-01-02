import { Inject, Injectable } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import {
  STAFF_REPOSITORY,
  type StaffRepositoryPort,
  type StaffScope,
} from "./ports/staff-repository.port";

export interface OperationalStaff {
  id: string;
  displayName: string;
  archivedAt: string | null;
}
@Injectable()
export class StaffOperationsLookup {
  constructor(@Inject(STAFF_REPOSITORY) private readonly repo: StaffRepositoryPort) {}
  lock(scope: StaffScope, tx: TransactionContext) {
    return this.repo.lock(scope, tx);
  }
  async list(scope: StaffScope, tx?: TransactionContext): Promise<OperationalStaff[]> {
    return (await this.repo.list(scope, tx)).map(({ id, displayName, archivedAt }) => ({
      id,
      displayName,
      archivedAt,
    }));
  }
  async get(
    scope: StaffScope,
    id: string,
    tx?: TransactionContext
  ): Promise<OperationalStaff | null> {
    const profile = await this.repo.get(scope, id, tx);
    return profile
      ? { id: profile.id, displayName: profile.displayName, archivedAt: profile.archivedAt }
      : null;
  }
  /** Account linked to a staff profile, archived or not (null when none or unknown). */
  async accountOf(scope: StaffScope, id: string, tx?: TransactionContext): Promise<string | null> {
    return (await this.repo.get(scope, id, tx))?.accountId ?? null;
  }
  /** Current staff whose profile names this profile as their manager. Direct reports only. */
  async reportsOf(
    scope: StaffScope,
    managerStaffId: string,
    tx?: TransactionContext
  ): Promise<OperationalStaff[]> {
    return (await this.repo.list(scope, tx))
      .filter((profile) => profile.managerStaffId === managerStaffId && !profile.archivedAt)
      .map(({ id, displayName, archivedAt }) => ({ id, displayName, archivedAt }));
  }
  async forAccount(
    scope: StaffScope,
    userId: string,
    tx?: TransactionContext
  ): Promise<OperationalStaff | null> {
    const profile = (await this.repo.list(scope, tx)).find(
      (p) => p.accountId === userId && !p.archivedAt
    );
    return profile
      ? { id: profile.id, displayName: profile.displayName, archivedAt: profile.archivedAt }
      : null;
  }
}
