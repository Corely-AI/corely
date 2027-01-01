import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { DocumentsModule } from "../documents/documents.module";
import { IdentityModule } from "../identity";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform/platform.module";
import { TeamMeetingsController } from "./adapters/http/team-meetings.controller";
import { MeetingHistoryUseCase } from "./application/meeting-history.usecase";
import { MeetingSourceAccess } from "./application/meeting-source-access";
import { AGENDA_LINKS } from "./application/ports/agenda-links.port";
import { TEAM_MEETINGS_REPOSITORY } from "./application/ports/team-meetings-repository.port";
import { TeamMeetingsAccessService } from "./application/team-meetings-access.service";
import { TeamMeetingsCommandRunner } from "./application/team-meetings-command-runner";
import { TeamMeetingsUseCase } from "./application/team-meetings.usecase";
import { AgendaLinksAdapter } from "./infrastructure/agenda-links.adapter";
import { ExtTeamMeetingsRepositoryAdapter } from "./infrastructure/ext-team-meetings-repository.adapter";

/**
 * Internal meeting records. Stored in ext.kv; participants are People staff profiles, and agenda
 * links point at Knowledge procedures and Documents without copying their content.
 */
@Module({
  imports: [
    KernelModule,
    DataModule,
    IdentityModule,
    PlatformModule,
    PeopleModule,
    KnowledgeModule,
    DocumentsModule,
  ],
  controllers: [TeamMeetingsController],
  providers: [
    ExtTeamMeetingsRepositoryAdapter,
    { provide: TEAM_MEETINGS_REPOSITORY, useExisting: ExtTeamMeetingsRepositoryAdapter },
    AgendaLinksAdapter,
    { provide: AGENDA_LINKS, useExisting: AgendaLinksAdapter },
    TeamMeetingsAccessService,
    TeamMeetingsCommandRunner,
    TeamMeetingsUseCase,
    MeetingHistoryUseCase,
    MeetingSourceAccess,
  ],
  exports: [
    TEAM_MEETINGS_REPOSITORY,
    TeamMeetingsAccessService,
    TeamMeetingsCommandRunner,
    TeamMeetingsUseCase,
    MeetingSourceAccess,
  ],
})
export class TeamMeetingsModule {}
