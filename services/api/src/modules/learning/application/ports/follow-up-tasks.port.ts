import type { TransactionContext, UseCaseContext } from "@corely/kernel";

export interface TrainingFollowUpTask {
  assignmentId: string;
  title: string;
  ownerStaffId: string;
  dueDate: string;
  /** Repeating a command with this key returns the task created first. */
  idempotencyKey: string;
}

/** Tasks owns follow-up work; Learning stores only the created task's id. */
export interface TrainingFollowUpTasksPort {
  canReadTask(taskId: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  canCreate(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  /** Throws an HTTP 4xx when Tasks refuses the user or the owner. */
  create(task: TrainingFollowUpTask, ctx: UseCaseContext, tx: TransactionContext): Promise<string>;
}
export const TRAINING_FOLLOW_UP_TASKS = Symbol("TRAINING_FOLLOW_UP_TASKS");
