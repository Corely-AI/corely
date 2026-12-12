import { Inject, Injectable } from "@nestjs/common";
import type { RosterPublishPreview } from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { summarizeRosterChanges } from "../domain/publication-diff";
import { RosterPermissionSets, ShiftsAccessService } from "./shifts-access.service";
import { requirePeriod } from "./roster-support";
import { SHIFTS_REPOSITORY, type ShiftsRepositoryPort } from "./ports/shifts-repository.port";

/** What publishing the working draft would change, for the publish confirmation. Read-only. */
@Injectable()
export class RosterPublishPreviewUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    private readonly access: ShiftsAccessService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async preview(periodId: string, ctx: UseCaseContext): Promise<RosterPublishPreview> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.publish);
    const period = await requirePeriod(this.repo, auth.scope, periodId);
    const previous =
      period.publishedVersion === null
        ? null
        : await this.repo.getPublication(auth.scope, period.id, period.publishedVersion);
    return {
      periodId: period.id,
      draftVersion: period.version,
      nextVersion: (period.publishedVersion ?? 0) + 1,
      hasUnpublishedChanges: period.publishedVersion === null || period.hasUnpublishedChanges,
      changeSummary: summarizeRosterChanges(previous, period.shifts),
      evaluatedAt: this.clock.now().toISOString(),
    };
  }
}
