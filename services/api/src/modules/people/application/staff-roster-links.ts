import { Inject, Injectable } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import {
  STAFF_REPOSITORY,
  type StaffRepositoryPort,
  type StaffScope,
} from "./ports/staff-repository.port";

/**
 * Neutral link references for rostering: which account receives a staff member's schedule
 * notifications and which Booking resource represents them. No contact, job or private fields.
 */
export interface StaffRosterLink {
  staffId: string;
  displayName: string;
  accountId: string | null;
  resourceId: string | null;
  archived: boolean;
}

@Injectable()
export class StaffRosterLinks {
  constructor(@Inject(STAFF_REPOSITORY) private readonly repo: StaffRepositoryPort) {}

  async links(scope: StaffScope, tx?: TransactionContext): Promise<StaffRosterLink[]> {
    return (await this.repo.list(scope, tx)).map((profile) => ({
      staffId: profile.id,
      displayName: profile.displayName,
      accountId: profile.accountId,
      resourceId: profile.resourceId,
      archived: profile.archivedAt !== null,
    }));
  }
}
