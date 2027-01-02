import type { TaskSourceSummary } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";

export interface MeetingFollowUpTask {
  meetingId: string;
  title: string;
  ownerStaffId: string;
  dueAt: string | null;
  /** Repeating a command with this key returns the task created first. */
  idempotencyKey: string;
}

/**
 * Tasks owns follow-up work. Meetings stores the id of each task and asks Tasks for everything
 * else: who may create one, whether a person may read one, and its current state.
 */
export interface MeetingTasksPort {
  /** Whether Tasks lets this person change tasks they can see, which linking one is. */
  canLink(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  /** Whether Tasks lets this person create a task. */
  canCreate(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  canReadTask(taskId: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  /**
   * Throws `TASKS_UNAVAILABLE` when Tasks refuses the person, so that the refusal is not taken
   * for losing access to the meeting, and an HTTP 400 when it refuses the assignee.
   */
  create(task: MeetingFollowUpTask, ctx: UseCaseContext, tx: TransactionContext): Promise<string>;
  /**
   * Adds the meeting to an existing task's sources. Throws `TASK_UNAVAILABLE` or
   * `TASK_LINK_REFUSED` when Tasks refuses.
   */
  link(
    meetingId: string,
    taskId: string,
    idempotencyKey: string,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void>;
  /** Current state of the tasks linked to the meeting, keyed by task id. */
  summaries(
    meetingId: string,
    taskIds: readonly string[],
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<Map<string, TaskSourceSummary>>;
  /** Removes the meeting from the tasks' sources. The tasks themselves are not changed. */
  detach(
    meetingId: string,
    taskIds: readonly string[],
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void>;
}
export const MEETING_TASKS = Symbol("MEETING_TASKS");
