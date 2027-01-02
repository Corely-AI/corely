import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { TaskSource } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { EmployeeTasksUseCase, TaskContextUseCase } from "../../tasks/public";
import type {
  MeetingFollowUpTask,
  MeetingTasksPort,
} from "../application/ports/meeting-tasks.port";
import { TeamMeetingsRuleViolation } from "../domain/team-meetings-rule-violation";

const sourceOf = (meetingId: string): TaskSource => ({ kind: "meeting", id: meetingId });

@Injectable()
export class MeetingTasksAdapter implements MeetingTasksPort {
  constructor(
    private readonly tasks: EmployeeTasksUseCase,
    private readonly context: TaskContextUseCase
  ) {}

  async canLink(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    const auth = await this.authorize(ctx, tx);
    return Boolean(auth && (auth.manage || auth.completeOwn));
  }

  async canCreate(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    return Boolean((await this.authorize(ctx, tx))?.manage);
  }

  async canReadTask(
    taskId: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<boolean> {
    try {
      await this.tasks.authorizeVisibleTask(taskId, ctx, tx);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return false;
      }
      throw error;
    }
  }

  async create(
    task: MeetingFollowUpTask,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<string> {
    try {
      const created = await this.context.createFollowUp(
        {
          task: { title: task.title, ownerStaffId: task.ownerStaffId, dueAt: task.dueAt },
          source: sourceOf(task.meetingId),
        },
        task.idempotencyKey,
        ctx,
        tx
      );
      return created.id;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        throw new TeamMeetingsRuleViolation(
          "TASKS_UNAVAILABLE",
          "Tasks does not let you create this follow-up task"
        );
      }
      throw error;
    }
  }

  async link(
    meetingId: string,
    taskId: string,
    idempotencyKey: string,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void> {
    try {
      await this.context.linkSource(taskId, sourceOf(meetingId), idempotencyKey, ctx, tx);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new TeamMeetingsRuleViolation(
          "TASK_UNAVAILABLE",
          "This task does not exist or you may not read it"
        );
      }
      if (error instanceof ForbiddenException || error instanceof ConflictException) {
        throw new TeamMeetingsRuleViolation(
          "TASK_LINK_REFUSED",
          "Tasks refused the link: you may not change this task, or it has too many links"
        );
      }
      throw error;
    }
  }

  summaries(
    meetingId: string,
    taskIds: readonly string[],
    ctx: UseCaseContext,
    tx?: TransactionContext
  ) {
    return this.context.summariesForSource(sourceOf(meetingId), taskIds, ctx, tx);
  }

  detach(
    meetingId: string,
    taskIds: readonly string[],
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void> {
    return this.context.detachSource(sourceOf(meetingId), taskIds, ctx, tx);
  }

  private async authorize(ctx: UseCaseContext, tx?: TransactionContext) {
    try {
      return await this.tasks.authorize(ctx, tx);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return null;
      }
      throw error;
    }
  }
}
