import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { EmployeeTasksUseCase, TaskContextUseCase } from "../../tasks/public";
import type { FollowUpTask, FollowUpTasksPort } from "../application/ports/follow-up-tasks.port";

@Injectable()
export class FollowUpTasksAdapter implements FollowUpTasksPort {
  constructor(
    private readonly tasks: EmployeeTasksUseCase,
    private readonly context: TaskContextUseCase
  ) {}

  async canRead(ctx: UseCaseContext): Promise<boolean> {
    return (await this.authorize(ctx)) !== null;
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

  async canCreate(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    return Boolean((await this.authorize(ctx, tx))?.manage);
  }

  async create(task: FollowUpTask, ctx: UseCaseContext, tx: TransactionContext): Promise<string> {
    const created = await this.context.createFollowUp(
      {
        task: {
          title: task.title,
          ownerStaffId: task.ownerStaffId,
          // Noon UTC keeps the calendar date in most timezones.
          dueAt: `${task.dueDate}T12:00:00.000Z`,
        },
        source: { kind: "equipment", id: task.equipmentId },
      },
      task.idempotencyKey,
      ctx,
      tx
    );
    return created.id;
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
