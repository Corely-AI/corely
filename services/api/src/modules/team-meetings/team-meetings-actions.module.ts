import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { TasksModule } from "../tasks/tasks.module";
import { MeetingActionsController } from "./adapters/http/meeting-actions.controller";
import { MeetingActionsUseCase } from "./application/meeting-actions.usecase";
import { MEETING_TASKS } from "./application/ports/meeting-tasks.port";
import { MeetingTasksAdapter } from "./infrastructure/meeting-tasks.adapter";
import { TeamMeetingsModule } from "./team-meetings.module";

/**
 * Follow-up from meetings through Tasks. Separate from `TeamMeetingsModule`, because Tasks itself
 * imports that module to check links back to a meeting.
 */
@Module({
  imports: [
    KernelModule,
    DataModule,
    IdentityModule,
    PeopleModule,
    TeamMeetingsModule,
    TasksModule,
  ],
  controllers: [MeetingActionsController],
  providers: [
    MeetingTasksAdapter,
    { provide: MEETING_TASKS, useExisting: MeetingTasksAdapter },
    MeetingActionsUseCase,
  ],
  exports: [TeamMeetingsModule, MeetingActionsUseCase],
})
export class TeamMeetingsActionsModule {}
