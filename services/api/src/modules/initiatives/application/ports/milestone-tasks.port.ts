import type { CreateMilestoneTask, EmployeeTask } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { InitiativesScope } from "./initiatives-repository.port";

/** What Initiatives needs from Tasks. Tasks applies its own permissions on every call. */
export interface MilestoneTasksPort {
  /** Whether the caller may use Tasks and may create tasks; `null` without access to Tasks. */
  access(ctx: UseCaseContext, tx?: TransactionContext): Promise<{ canCreate: boolean } | null>;
  /** The timezone of the workspace. Needs no access to Tasks. */
  timezone(scope: InitiativesScope): Promise<string>;
  /**
   * The tasks among `taskIds` that the caller may see and the timezone Tasks shows due dates in;
   * `null` without access to Tasks.
   */
  visible(
    taskIds: string[],
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<{ tasks: (EmployeeTask & { overdue: boolean })[]; timezone: string } | null>;
  /** Creates the task in the caller's transaction, with the milestone as its source. */
  create(
    input: {
      task: CreateMilestoneTask;
      initiativeId: string;
      milestoneId: string;
      idempotencyKey: string;
    },
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<string>;
}

export const MILESTONE_TASKS = Symbol("MILESTONE_TASKS");
