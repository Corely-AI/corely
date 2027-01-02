import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { AiSdkTextAdapter } from "../../shared/ai/ai-sdk-text.adapter";
import { AI_TEXT_PORT } from "../../shared/ai/ai-text.port";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { PromptModule } from "../../shared/prompts/prompt.module";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { TasksModule } from "../tasks/tasks.module";
import { MeetingActionsController } from "./adapters/http/meeting-actions.controller";
import { MeetingAssistController } from "./adapters/http/meeting-assist.controller";
import { MeetingActionsUseCase } from "./application/meeting-actions.usecase";
import { MeetingAssistUseCase } from "./application/meeting-assist.usecase";
import { MeetingMinutesUseCase } from "./application/meeting-minutes.usecase";
import { MEETING_TASKS } from "./application/ports/meeting-tasks.port";
import { MeetingTasksAdapter } from "./infrastructure/meeting-tasks.adapter";
import { TeamMeetingsModule } from "./team-meetings.module";

/**
 * Follow-up from meetings through Tasks, drafts from assistance (which read open follow-up), and
 * sending minutes. Separate from `TeamMeetingsModule`, because Tasks itself imports that module
 * to check links back to a meeting.
 */
@Module({
  imports: [
    KernelModule,
    DataModule,
    IdentityModule,
    PeopleModule,
    TeamMeetingsModule,
    TasksModule,
    PromptModule,
  ],
  controllers: [MeetingActionsController, MeetingAssistController],
  providers: [
    MeetingTasksAdapter,
    { provide: MEETING_TASKS, useExisting: MeetingTasksAdapter },
    MeetingActionsUseCase,
    AiSdkTextAdapter,
    { provide: AI_TEXT_PORT, useExisting: AiSdkTextAdapter },
    MeetingAssistUseCase,
    MeetingMinutesUseCase,
  ],
  exports: [TeamMeetingsModule, MeetingActionsUseCase],
})
export class TeamMeetingsActionsModule {}
