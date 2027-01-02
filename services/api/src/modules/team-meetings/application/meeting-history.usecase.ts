import { Inject, Injectable } from "@nestjs/common";
import { SearchMeetingDecisionsQuerySchema, type MeetingDecisionSearch } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import { StaffOperationsLookup } from "../../people/public";
import { searchDecisions } from "../domain/decision-search";
import { canReadMeeting } from "../domain/meeting";
import {
  TEAM_MEETINGS_REPOSITORY,
  type TeamMeetingsRepositoryPort,
} from "./ports/team-meetings-repository.port";
import { TeamMeetingsAccessService } from "./team-meetings-access.service";

/** Looking up what was decided in past meetings. Reads only; it never changes a record. */
@Injectable()
export class MeetingHistoryUseCase {
  constructor(
    @Inject(TEAM_MEETINGS_REPOSITORY) private readonly repo: TeamMeetingsRepositoryPort,
    private readonly access: TeamMeetingsAccessService,
    private readonly staff: StaffOperationsLookup
  ) {}

  /**
   * Searches decisions by text, meeting date and participant. The readable meetings are chosen
   * first, with the same rule as opening a meeting, so a decision of a meeting the person may
   * not open can neither be found nor counted.
   */
  async searchDecisions(query: unknown, ctx: UseCaseContext): Promise<MeetingDecisionSearch> {
    const { page, pageSize, ...filter } = SearchMeetingDecisionsQuerySchema.parse(query);
    const { scope, actor } = await this.access.authorize(ctx);
    const readable = (await this.repo.listDecisionRecords(scope)).filter(
      (meeting) => meeting.workspaceId === scope.workspaceId && canReadMeeting(meeting, actor)
    );
    const matches = searchDecisions(readable, filter);
    const directory = new Map(
      (await this.staff.list(scope)).map((profile) => [profile.id, profile])
    );
    return {
      items: matches
        .slice((page - 1) * pageSize, page * pageSize)
        .map(({ recordedByStaffId, ...match }) => {
          const profile = recordedByStaffId ? directory.get(recordedByStaffId) : undefined;
          return {
            ...match,
            recordedBy: recordedByStaffId
              ? {
                  staffId: recordedByStaffId,
                  displayName: profile?.displayName ?? "",
                  archived: !profile || Boolean(profile.archivedAt),
                }
              : null,
          };
        }),
      total: matches.length,
      page,
      pageSize,
    };
  }
}
