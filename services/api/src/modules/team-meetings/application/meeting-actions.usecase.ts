import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  CreateMeetingActionSchema,
  DeleteTeamMeetingSchema,
  LinkMeetingActionSchema,
  type LinkMeetingAction,
  type MeetingActionList,
  type MeetingPreviousActions,
  type TeamMeeting,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { StaffOperationsLookup } from "../../people/public";
import {
  addAction,
  canReadMeeting,
  requireActionOrigin,
  requireDeletable,
} from "../domain/meeting";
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
import { TeamMeetingsCommandRunner, staleVersion } from "./team-meetings-command-runner";

/**
 * Follow-up from a meeting. Each action is a task in Tasks plus a link kept here; the task's
 * title, assignee, due date and status are read from Tasks and never stored with the meeting.
 */
@Injectable()
export class MeetingActionsUseCase {
  constructor(
    @Inject(TEAM_MEETINGS_REPOSITORY) private readonly repo: TeamMeetingsRepositoryPort,
    private readonly access: TeamMeetingsAccessService,
    private readonly runner: TeamMeetingsCommandRunner,
    private readonly staff: StaffOperationsLookup,
    @Inject(MEETING_TASKS) private readonly tasks: MeetingTasksPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(meetingId: string, ctx: UseCaseContext): Promise<MeetingActionList> {
    const auth = await this.access.authorize(ctx);
    return this.view(auth, await this.readable(auth, meetingId), ctx);
  }

  /**
   * What is still open from the meeting this one was copied from, so the next meeting starts
   * with it. The earlier meeting is read with the same rule as opening it: someone who did not
   * attend it and does not manage meetings gets nothing from it.
   */
  async previousOpen(meetingId: string, ctx: UseCaseContext): Promise<MeetingPreviousActions> {
    const auth = await this.access.authorize(ctx);
    const meeting = await this.readable(auth, meetingId);
    const previous = meeting.previousMeetingId
      ? await this.repo.getMeeting(auth.scope, meeting.previousMeetingId)
      : null;
    if (
      !previous ||
      previous.workspaceId !== auth.scope.workspaceId ||
      !canReadMeeting(previous, auth.actor)
    ) {
      return { previous: null, items: [], unavailableCount: 0 };
    }
    const { items } = await this.view(auth, previous, ctx);
    return {
      previous: { meetingId: previous.id, title: previous.title, startsAt: previous.startsAt },
      items: items.filter(
        ({ task }) => task.availability === "available" && task.status === "OPEN"
      ),
      unavailableCount: items.filter(({ task }) => task.availability === "unavailable").length,
    };
  }

  /** Creates the task through Tasks and records the link, in one transaction. */
  create(meetingId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = CreateMeetingActionSchema.parse(body);
    return this.command(
      ["action.create", meetingId, input],
      meetingId,
      key,
      ctx,
      async (auth, tx) => {
        const meeting = await this.readable(auth, meetingId, tx);
        // Checked before Tasks is asked, so a rejected action never creates a task.
        requireActionOrigin(meeting, input);
        if (!(await this.tasks.canCreate(ctx, tx))) {
          throw new TeamMeetingsRuleViolation(
            "TASKS_UNAVAILABLE",
            "Creating a follow-up task needs the Tasks app and task management access"
          );
        }
        const taskId = await this.tasks.create(
          {
            meetingId,
            title: input.title,
            ownerStaffId: input.ownerStaffId,
            dueAt: input.dueAt,
            idempotencyKey: key as string,
          },
          ctx,
          tx
        );
        return this.link(auth, meeting, { ...input, taskId }, "action.created", tx);
      }
    );
  }

  /** Attaches a task that already exists. Tasks decides whether the person may read and link it. */
  linkExisting(meetingId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = LinkMeetingActionSchema.parse(body);
    return this.command(
      ["action.link", meetingId, input],
      meetingId,
      key,
      ctx,
      async (auth, tx) => {
        const meeting = await this.readable(auth, meetingId, tx);
        requireActionOrigin(meeting, input);
        if (!(await this.tasks.canReadTask(input.taskId, ctx, tx))) {
          throw new TeamMeetingsRuleViolation(
            "TASK_UNAVAILABLE",
            "This task does not exist or you may not read it"
          );
        }
        const next = await this.link(auth, meeting, input, "action.linked", tx);
        await this.tasks.link(meetingId, input.taskId, key as string, ctx, tx);
        return next;
      }
    );
  }

  /**
   * Deletes the meeting record. Its follow-up tasks stay in Tasks exactly as they are; only
   * their link back to this meeting is removed.
   */
  delete(meetingId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { expectedVersion } = DeleteTeamMeetingSchema.parse(body);
    const deleted = { id: meetingId, deleted: true as const };
    return this.runner.execute<typeof deleted>({
      ctx,
      idempotencyKey: key,
      fingerprint: ["meeting.delete", meetingId, expectedVersion],
      replay: async () => deleted,
      run: async (auth, tx) => {
        const meeting = await this.readable(auth, meetingId, tx);
        if (meeting.version !== expectedVersion) {
          throw staleVersion();
        }
        requireDeletable(meeting, auth.actor);
        const taskIds = meeting.actions.map((action) => action.taskId);
        await this.tasks.detach(meetingId, taskIds, ctx, tx);
        await this.repo.deleteMeeting(auth.scope, meetingId, tx);
        await this.audit.log(
          {
            tenantId: auth.scope.tenantId,
            userId: auth.actor.userId,
            action: "team-meetings.meeting.deleted",
            entityType: "TeamMeeting",
            entityId: meetingId,
            metadata: {
              workspaceId: auth.scope.workspaceId,
              version: meeting.version,
              detachedTasks: taskIds.length,
            },
          },
          tx
        );
        return { result: deleted, reference: { kind: "meeting", id: meetingId } };
      },
    });
  }

  private command(
    fingerprint: unknown,
    meetingId: string,
    key: string | undefined,
    ctx: UseCaseContext,
    run: (auth: TeamMeetingsAuthorization, tx: TransactionContext) => Promise<TeamMeeting>
  ): Promise<MeetingActionList> {
    return this.runner.execute<MeetingActionList>({
      ctx,
      idempotencyKey: key,
      fingerprint,
      run: async (auth, tx) => ({
        result: await this.view(auth, await run(auth, tx), ctx, tx),
        reference: { kind: "meeting", id: meetingId },
      }),
      // A retry creates nothing: it reads the links and the tasks as they are now.
      replay: async (auth, reference, tx) =>
        this.view(auth, await this.readable(auth, reference.id, tx), ctx, tx),
    });
  }

  private async link(
    auth: TeamMeetingsAuthorization,
    meeting: TeamMeeting,
    input: LinkMeetingAction,
    action: "action.created" | "action.linked",
    tx: TransactionContext
  ): Promise<TeamMeeting> {
    const actionId = randomUUID();
    const next = addAction(meeting, input, auth.actor, {
      id: actionId,
      now: this.clock.now().toISOString(),
    });
    await this.repo.saveMeeting(auth.scope, next, tx);
    await this.audit.log(
      {
        tenantId: auth.scope.tenantId,
        userId: auth.actor.userId,
        action: `team-meetings.${action}`,
        entityType: "TeamMeeting",
        entityId: meeting.id,
        metadata: {
          workspaceId: auth.scope.workspaceId,
          version: next.version,
          actionId,
          taskId: input.taskId,
        },
      },
      tx
    );
    return next;
  }

  private async readable(
    auth: TeamMeetingsAuthorization,
    id: string,
    tx?: TransactionContext
  ): Promise<TeamMeeting> {
    const meeting = await this.repo.getMeeting(auth.scope, id, tx);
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
    return meeting;
  }

  private async view(
    auth: TeamMeetingsAuthorization,
    meeting: TeamMeeting,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<MeetingActionList> {
    const [summaries, canUse, canCreate, directory] = await Promise.all([
      this.tasks.summaries(
        meeting.id,
        meeting.actions.map((action) => action.taskId),
        ctx,
        tx
      ),
      this.tasks.canUse(ctx, tx),
      this.tasks.canCreate(ctx, tx),
      this.staff.list(auth.scope, tx),
    ]);
    const person = (staffId: string, fallback = "") => {
      const profile = directory.find((entry) => entry.id === staffId);
      return {
        staffId,
        displayName: profile?.displayName ?? fallback,
        archived: !profile || Boolean(profile.archivedAt),
      };
    };
    return {
      items: meeting.actions.map((action) => {
        const task = summaries.get(action.taskId);
        return {
          id: action.id,
          agendaItemId: action.agendaItemId,
          decisionId: action.decisionId,
          createdBy: action.createdByStaffId ? person(action.createdByStaffId) : null,
          createdAt: action.createdAt,
          task: task
            ? {
                availability: "available" as const,
                taskId: task.id,
                title: task.title,
                status: task.status,
                owner: person(task.ownerStaffId, task.ownerName),
                dueAt: task.dueAt,
              }
            : { availability: "unavailable" as const },
        };
      }),
      access: { canCreate, canLink: canUse },
    };
  }
}
