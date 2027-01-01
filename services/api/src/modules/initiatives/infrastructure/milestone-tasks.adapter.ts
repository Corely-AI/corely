import { ForbiddenException, Injectable } from "@nestjs/common";
import { milestoneTaskSourceId } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { EmployeeTasksUseCase, TaskContextUseCase } from "../../tasks/public";
import type { MilestoneTasksPort } from "../application/ports/milestone-tasks.port";

/** Calls the public Tasks use cases; no Tasks storage is read or written here. */
@Injectable()
export class MilestoneTasksAdapter implements MilestoneTasksPort {
  constructor(
    private readonly tasks: EmployeeTasksUseCase,
    private readonly context: TaskContextUseCase
  ) {}

  async access(ctx: UseCaseContext, tx?: TransactionContext) {
    const auth = await unlessForbidden(() => this.tasks.authorize(ctx, tx));
    return auth && { canCreate: auth.manage };
  }

  visible(taskIds: string[], ctx: UseCaseContext, tx?: TransactionContext) {
    return unlessForbidden(() => this.tasks.visibleTasks(taskIds, ctx, tx));
  }

  async create(
    input: Parameters<MilestoneTasksPort["create"]>[0],
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const created = await this.context.createFollowUp(
      {
        task: input.task,
        source: {
          kind: "milestone",
          id: milestoneTaskSourceId(input.initiativeId, input.milestoneId),
        },
      },
      input.idempotencyKey,
      ctx,
      tx
    );
    return created.id;
  }
}

async function unlessForbidden<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ForbiddenException) {
      return null;
    }
    throw error;
  }
}
