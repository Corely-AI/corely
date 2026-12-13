import type { TransactionContext, UseCaseContext } from "@corely/kernel";

export interface FollowUpTask {
  equipmentId: string;
  title: string;
  ownerStaffId: string;
  dueDate: string;
  /** Repeating a command with this key returns the task created first. */
  idempotencyKey: string;
}

/** Tasks owns follow-up work; Assets stores only the created task's id. */
export interface FollowUpTasksPort {
  canRead(ctx: UseCaseContext): Promise<boolean>;
  canReadTask(taskId: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  canCreate(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  /** Throws an HTTP 4xx when Tasks refuses the user or the owner. */
  create(task: FollowUpTask, ctx: UseCaseContext, tx: TransactionContext): Promise<string>;
}
export const FOLLOW_UP_TASKS = Symbol("FOLLOW_UP_TASKS");
