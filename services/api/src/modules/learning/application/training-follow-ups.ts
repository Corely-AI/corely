import { ForbiddenException, HttpException, Inject, Injectable } from "@nestjs/common";
import {
  TrainingAssignmentDueEvent,
  TrainingAssignmentDueEventSchema,
  type TrainingAssignment,
  type TrainingPath,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { awaitsPerson, followUpTaskTitle, utcDate } from "../domain/training-assignment";
import { recordAssignment, type AssignmentActor as Actor } from "./assignment-audit";
import { LearningAccessService, RecordPermissionSets } from "./learning-access.service";
import { LearningDirectory } from "./learning-directory";
import {
  TRAINING_FOLLOW_UP_TASKS,
  type TrainingFollowUpTasksPort,
} from "./ports/follow-up-tasks.port";
import { LEARNING_REPOSITORY, type LearningRepositoryPort } from "./ports/learning-repository.port";

/**
 * One task for each time the training is assigned with a due date, and one more for each request
 * to attest a changed step again: the earlier task may be long done by then.
 */
const followUpKey = ({ id, dueDate, assignedAt, reattestation }: TrainingAssignment) =>
  ["learning-due", id, dueDate, Date.parse(assignedAt)]
    .concat(reattestation ? Date.parse(reattestation.requestedAt) : [])
    .join("-");

/** The training owner who last asked: whoever assigned the training may have left since. */
const askedBy = ({ assignedAt, assignedByUserId, reattestation }: TrainingAssignment) =>
  reattestation && reattestation.requestedAt >= assignedAt
    ? reattestation.requestedByUserId
    : assignedByUserId;

/** A follow-up for a later day is created from this time (UTC). */
const FOLLOW_UP_TIME = "T06:00:00.000Z";

/**
 * The follow-up task of an assignment with a due date. Tasks owns the task; Learning keeps its id
 * and whether it was created, is scheduled, or could not be created. Tasks checks access and the
 * staff list for every task, so the task is always created by the outbox, one per transaction,
 * and never inside the command that assigns training to many people.
 */
@Injectable()
export class TrainingFollowUps {
  constructor(
    @Inject(LEARNING_REPOSITORY) private readonly repo: LearningRepositoryPort,
    private readonly access: LearningAccessService,
    private readonly directory: LearningDirectory,
    @Inject(TRAINING_FOLLOW_UP_TASKS) private readonly tasks: TrainingFollowUpTasksPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /**
   * Creates the follow-up of a due assignment on behalf of the person who asked for it. Their
   * access and the record are checked again; a repeated delivery finds it already handled.
   */
  async deliverDue(tenantId: string, raw: unknown): Promise<void> {
    const { workspaceId, assignmentId, dueDate } = TrainingAssignmentDueEventSchema.parse(raw);
    const scope = { tenantId, workspaceId };
    await this.repo.transaction(scope, async (tx) => {
      const assignment = await this.repo.getAssignment(scope, assignmentId, tx);
      if (assignment?.followUp.status !== "scheduled" || assignment.dueDate !== dueDate) {
        return;
      }
      const actor = { scope, userId: askedBy(assignment) };
      const path = await this.repo.getPath(scope, assignment.pathId, tx);
      const staff = (await this.directory.staffById(scope, tx)).get(assignment.staffId);
      if (!path || !awaitsPerson(assignment, path) || staff?.archived !== false) {
        // Nothing is expected of the person any more, also when they have left.
        return this.save(actor, assignment, "none", null, tx);
      }
      const ctx: UseCaseContext = { ...scope, userId: actor.userId };
      try {
        await this.access.authorize(ctx, RecordPermissionSets.manage, tx);
      } catch (error) {
        if (error instanceof ForbiddenException) {
          return this.save(actor, assignment, "blocked", null, tx);
        }
        throw error;
      }
      await this.create(actor, assignment, ctx, tx);
    });
  }

  /**
   * Queues the follow-up of an assignment that has a due date and something left for the person
   * to do: at once when already due, otherwise for the due date. Returns the assignment for the
   * caller to store in the same transaction.
   */
  async schedule(
    actor: Actor,
    assignment: TrainingAssignment,
    path: TrainingPath,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<TrainingAssignment> {
    const { dueDate, followUp } = assignment;
    if (!dueDate || followUp.status !== "none" || !awaitsPerson(assignment, path)) {
      return assignment;
    }
    await this.outbox.enqueue(
      {
        eventType: TrainingAssignmentDueEvent,
        tenantId: actor.scope.tenantId,
        payload: {
          workspaceId: actor.scope.workspaceId,
          assignmentId: assignment.id,
          dueDate,
        },
        correlationId: ctx.correlationId,
        ...(dueDate > utcDate(this.clock.now()) && {
          availableAt: new Date(`${dueDate}${FOLLOW_UP_TIME}`),
        }),
      },
      tx
    );
    return { ...assignment, followUp: { status: "scheduled", taskId: null } };
  }

  /** A refusal by Tasks leaves the assignment in place and marks the follow-up blocked. */
  private async create(
    actor: Actor,
    assignment: TrainingAssignment,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    if (!assignment.dueDate || !(await this.tasks.canCreate(ctx, tx))) {
      return this.save(actor, assignment, "blocked", null, tx);
    }
    let taskId: string;
    try {
      taskId = await this.tasks.create(
        {
          assignmentId: assignment.id,
          title: followUpTaskTitle(assignment),
          ownerStaffId: assignment.staffId,
          dueDate: assignment.dueDate,
          idempotencyKey: followUpKey(assignment),
        },
        ctx,
        tx
      );
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        return this.save(actor, assignment, "blocked", null, tx);
      }
      throw error;
    }
    await this.save(actor, assignment, "created", taskId, tx);
  }

  private async save(
    actor: Actor,
    assignment: TrainingAssignment,
    status: TrainingAssignment["followUp"]["status"],
    taskId: string | null,
    tx: TransactionContext
  ) {
    if (assignment.followUp.status === status && assignment.followUp.taskId === taskId) {
      return;
    }
    const next: TrainingAssignment = {
      ...assignment,
      version: assignment.version + 1,
      followUp: { status, taskId },
      updatedAt: this.clock.now().toISOString(),
    };
    await this.repo.saveAssignment(actor.scope, next, tx);
    await recordAssignment(this.audit, actor, `follow-up-${status}`, next, tx);
  }
}
