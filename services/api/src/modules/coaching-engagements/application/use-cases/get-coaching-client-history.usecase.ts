import type { CoachingClientHistory } from "@corely/contracts";
import { err, ok, ForbiddenError, type ClockPort, type UseCaseContext } from "@corely/kernel";

export type CoachingClientHistoryScope = {
  tenantId: string;
  workspaceId: string;
  coachUserId: string;
  clientPartyId: string;
};

export interface CoachingClientHistoryRepository {
  getHistory(
    scope: CoachingClientHistoryScope,
    now: Date,
    page: number
  ): Promise<CoachingClientHistory>;
}

export class GetCoachingClientHistoryUseCase {
  constructor(
    private readonly repository: CoachingClientHistoryRepository,
    private readonly clock: ClockPort
  ) {}

  async execute(clientPartyId: string, page: number, ctx: UseCaseContext) {
    if (!ctx.tenantId || !ctx.workspaceId || !ctx.userId) {
      return err(new ForbiddenError("A signed-in coach and workspace are required"));
    }

    return ok(
      await this.repository.getHistory(
        {
          tenantId: ctx.tenantId,
          workspaceId: ctx.workspaceId,
          coachUserId: ctx.userId,
          clientPartyId,
        },
        this.clock.now(),
        page
      )
    );
  }
}
