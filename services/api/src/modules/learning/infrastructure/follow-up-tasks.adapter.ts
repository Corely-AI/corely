import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { EmployeeTasksUseCase, TaskContextUseCase } from "../../tasks/public";
import type {
  TrainingFollowUpTask,
  TrainingFollowUpTasksPort,
} from "../application/ports/follow-up-tasks.port";

@Injectable()
export class TrainingFollowUpTasksAdapter implements TrainingFollowUpTasksPort {
  constructor(
    private readonly tasks: EmployeeTasksUseCase,
    private readonly context: TaskContextUseCase
  ) {}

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

  async canCreate(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    try {
      return Boolean((await this.tasks.authorize(ctx, tx)).manage);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }

  async create(
    task: TrainingFollowUpTask,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<string> {
    const created = await this.context.createFollowUp(
      {
        task: {
          title: task.title,
          ownerStaffId: task.ownerStaffId,
          // Noon UTC keeps the calendar date in most timezones.
          dueAt: `${task.dueDate}T12:00:00.000Z`,
        },
        source: { kind: "training", id: task.assignmentId },
      },
      task.idempotencyKey,
      ctx,
      tx
    );
    return created.id;
  }
}
