import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { EnvService } from "@corely/config";
import type { MeetingAgendaDraft, MeetingMinutesDraft, TeamMeeting } from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type UseCaseContext,
} from "@corely/kernel";
import { PromptRegistry } from "@corely/prompts";
import { AI_TEXT_PORT, type AiTextPort } from "../../../shared/ai/ai-text.port";
import { buildPromptContext } from "../../../shared/prompts/prompt-context";
import {
  agendaDraftRecords,
  noteRecords,
  readAgendaDraft,
  readMinutesDraft,
} from "../domain/assist-drafts";
import { canReadMeeting } from "../domain/meeting";
import { TeamMeetingsRuleViolation } from "../domain/team-meetings-rule-violation";
import { MEETING_TASKS, type MeetingTasksPort } from "./ports/meeting-tasks.port";
import {
  TEAM_MEETINGS_REPOSITORY,
  type TeamMeetingsRepositoryPort,
} from "./ports/team-meetings-repository.port";
import {
  TeamMeetingsAccessService,
  type TeamMeetingsAuthorization,
} from "./team-meetings-access.service";
import { toHttpError } from "./team-meetings-command-runner";

const draftsPerHour = 30;
const hourMs = 60 * 60_000;
type Kind = "agenda" | "minutes";

/**
 * Drafts for a meeting. Nothing here writes to a meeting or to Tasks: a draft is returned to the
 * person and forgotten. What they keep, they add through the same requests as manual entry,
 * which check it again. Everything works without this class; it only saves typing.
 */
@Injectable()
export class MeetingAssistUseCase {
  private readonly logger = new Logger(MeetingAssistUseCase.name);

  constructor(
    @Inject(TEAM_MEETINGS_REPOSITORY) private readonly repo: TeamMeetingsRepositoryPort,
    private readonly access: TeamMeetingsAccessService,
    @Inject(MEETING_TASKS) private readonly tasks: MeetingTasksPort,
    private readonly prompts: PromptRegistry,
    private readonly env: EnvService,
    private readonly counters: PrismaExtKvAdapter,
    @Inject(AI_TEXT_PORT) private readonly model: AiTextPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** Agenda suggestions from the previous meeting's unfinished items and open follow-up. */
  async draftAgenda(meetingId: string, ctx: UseCaseContext): Promise<MeetingAgendaDraft> {
    const auth = await this.access.authorize(ctx);
    const meeting = await this.openMeeting(auth, meetingId);
    if (!auth.assistance) {
      return { status: "unavailable" };
    }
    // The earlier meeting is read with the rule for opening it; otherwise nothing is drafted.
    const previous = meeting.previousMeetingId
      ? await this.repo.getMeeting(auth.scope, meeting.previousMeetingId)
      : null;
    if (
      !previous ||
      previous.workspaceId !== auth.scope.workspaceId ||
      !canReadMeeting(previous, auth.actor)
    ) {
      return { status: "insufficient" };
    }
    // Only tasks this person can see in Tasks are used, and only their titles.
    const summaries = await this.tasks.summaries(
      previous.id,
      previous.actions.map((action) => action.taskId),
      ctx
    );
    const openActions = previous.actions.flatMap((action) => {
      const task = summaries.get(action.taskId);
      return task?.status === "OPEN" ? [{ actionId: action.id, title: task.title }] : [];
    });
    const records = agendaDraftRecords(previous, openActions);
    if (!records.length) {
      return { status: "insufficient" };
    }
    const existing = meeting.agenda.map((item) => item.title);
    const raw = await this.ask("agenda", auth, meeting, "team-meetings.draft-agenda", {
      records: records.map(({ id, kind, text }) => ({ id, kind, text })),
      existingTitles: existing,
    });
    const items = raw === null ? null : readAgendaDraft(raw, records, existing);
    if (!items) {
      return { status: "unavailable" };
    }
    if (!(await this.stillAllowed(ctx, meetingId))) {
      return { status: "unavailable" };
    }
    return items.length
      ? {
          status: "drafted",
          sourceMeetingId: previous.id,
          items,
          generatedAt: this.clock.now().toISOString(),
        }
      : { status: "insufficient" };
  }

  /** Decisions and follow-up tasks suggested from the notes on this meeting's agenda items. */
  async draftMinutes(meetingId: string, ctx: UseCaseContext): Promise<MeetingMinutesDraft> {
    const auth = await this.access.authorize(ctx);
    const meeting = await this.openMeeting(auth, meetingId);
    if (!auth.assistance) {
      return { status: "unavailable" };
    }
    const records = noteRecords(meeting);
    if (!records.length) {
      return { status: "insufficient" };
    }
    // Titles and notes only: no participant names, and nothing about who wrote what.
    const raw = await this.ask("minutes", auth, meeting, "team-meetings.draft-minutes", {
      records: records.map(({ id, title, notes }) => ({ id, agendaItem: title, notes })),
    });
    const draft = raw === null ? null : readMinutesDraft(raw, records);
    if (!draft || !(await this.stillAllowed(ctx, meetingId))) {
      return { status: "unavailable" };
    }
    return draft.decisions.length || draft.actions.length
      ? {
          status: "drafted",
          meetingVersion: meeting.version,
          ...draft,
          generatedAt: this.clock.now().toISOString(),
        }
      : { status: "insufficient" };
  }

  /** Returns the reply, or null when assistance could not be used. */
  private async ask(
    kind: Kind,
    auth: TeamMeetingsAuthorization,
    meeting: TeamMeeting,
    promptId: string,
    data: { records: unknown[]; existingTitles?: string[] }
  ): Promise<string | null> {
    const claimed = await this.counters.claimFixedWindow(
      {
        tenantId: auth.scope.tenantId,
        moduleId: "team-meetings",
        scope: `workspace:${auth.scope.workspaceId}:assist-rate`,
        key: auth.actor.userId,
      },
      draftsPerHour,
      hourMs
    );
    if (!claimed) {
      return null;
    }
    // Recorded before anything leaves Corely. The notes themselves stay out of the audit log.
    await this.audit.log({
      tenantId: auth.scope.tenantId,
      userId: auth.actor.userId,
      action: `team-meetings.assist.${kind}-draft-requested`,
      entityType: "TeamMeeting",
      entityId: meeting.id,
      metadata: {
        workspaceId: auth.scope.workspaceId,
        version: meeting.version,
        records: data.records.length,
      },
    });
    try {
      const prompt = this.prompts.render(
        promptId,
        buildPromptContext({ env: this.env, tenantId: auth.scope.tenantId }),
        {}
      );
      // The records travel as data in the user message, never inside the instructions.
      return await this.model.generateText({
        systemPrompt: prompt.content,
        userPrompt: JSON.stringify(data),
        temperature: 0,
        maxOutputTokens: 4000,
      });
    } catch (error) {
      // Notes and replies are private, so only the kind of failure is logged.
      this.logger.warn(
        `Meeting ${kind} draft failed for ${meeting.id}: ${error instanceof Error ? error.name : "unknown error"}`
      );
      return null;
    }
  }

  /** Access can change while the model responds; the draft is withheld if it did. */
  private async stillAllowed(ctx: UseCaseContext, meetingId: string): Promise<boolean> {
    try {
      const auth = await this.access.authorize(ctx);
      await this.openMeeting(auth, meetingId);
      return auth.assistance;
    } catch {
      return false;
    }
  }

  private async openMeeting(auth: TeamMeetingsAuthorization, id: string): Promise<TeamMeeting> {
    const meeting = await this.repo.getMeeting(auth.scope, id);
    if (
      !meeting ||
      meeting.workspaceId !== auth.scope.workspaceId ||
      !canReadMeeting(meeting, auth.actor)
    ) {
      throw new NotFoundException({
        message: "Meeting not found",
        code: "TeamMeetings:MEETING_NOT_FOUND",
      });
    }
    if (meeting.status !== "OPEN") {
      // A closed meeting takes no new agenda items or decisions, so there is nothing to draft.
      throw toHttpError(
        new TeamMeetingsRuleViolation(
          "MEETING_CLOSED",
          "This meeting is closed and can no longer be changed"
        )
      );
    }
    return meeting;
  }
}
