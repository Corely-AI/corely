import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { canReadMeeting } from "../domain/meeting";
import {
  TEAM_MEETINGS_REPOSITORY,
  type TeamMeetingsRepositoryPort,
} from "./ports/team-meetings-repository.port";
import { TeamMeetingsAccessService } from "./team-meetings-access.service";

/** Lets Tasks check, on every read, whether a person may open the meeting a task came from. */
@Injectable()
export class MeetingSourceAccess {
  constructor(
    @Inject(TEAM_MEETINGS_REPOSITORY) private readonly repo: TeamMeetingsRepositoryPort,
    private readonly access: TeamMeetingsAccessService
  ) {}

  async canRead(id: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    try {
      const { scope, actor } = await this.access.authorize(ctx, tx);
      const meeting = await this.repo.getMeeting(scope, id, tx);
      return Boolean(meeting && canReadMeeting(meeting, actor));
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }
}
