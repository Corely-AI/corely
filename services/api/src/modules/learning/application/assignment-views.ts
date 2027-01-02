import { Inject, Injectable } from "@nestjs/common";
import type {
  TrainingAssignment,
  TrainingAssignmentListItem,
  TrainingAssignmentView,
  TrainingPath,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import {
  assignmentStatus,
  countedCompletions,
  isOverdue,
  outstandingSteps,
} from "../domain/training-assignment";
import { isOlderVersion, reattestationOpen } from "../domain/training-reattestation";
import { AssignmentVisibility, type RecordViewer } from "./assignment-visibility";
import { RecordPermissionSets } from "./learning-access.service";
import { LearningDirectory, type StaffDirectory } from "./learning-directory";
import {
  TRAINING_FOLLOW_UP_TASKS,
  type TrainingFollowUpTasksPort,
} from "./ports/follow-up-tasks.port";
import { TrainingStepViews } from "./training-step-views";

const unknownStaff = (staffId: string) => ({ staffId, displayName: "", archived: true });

/** Projects stored assignments into what one reader may see. */
@Injectable()
export class AssignmentViews {
  constructor(
    private readonly directory: LearningDirectory,
    private readonly visibility: AssignmentVisibility,
    private readonly stepViews: TrainingStepViews,
    @Inject(TRAINING_FOLLOW_UP_TASKS) private readonly tasks: TrainingFollowUpTasksPort
  ) {}

  item(
    assignment: TrainingAssignment,
    path: TrainingPath,
    staff: StaffDirectory,
    viewer: RecordViewer,
    today: string
  ): TrainingAssignmentListItem {
    const person = staff.get(assignment.staffId) ?? unknownStaff(assignment.staffId);
    return {
      id: assignment.id,
      version: assignment.version,
      path: { id: path.id, name: path.name, status: path.status },
      staff: person,
      mine: viewer.staffId !== null && assignment.staffId === viewer.staffId,
      status: assignmentStatus(assignment, path),
      dueDate: assignment.dueDate,
      // Someone who has left owes nothing; their record is history.
      overdue: isOverdue(assignment, path, today, !person.archived),
      progress: {
        done: countedCompletions(assignment, path).length,
        total: path.steps.length,
      },
      reviewer: assignment.reviewerStaffId
        ? (staff.get(assignment.reviewerStaffId) ?? unknownStaff(assignment.reviewerStaffId))
        : null,
      assignedAt: assignment.assignedAt,
      completedAt: assignment.completedAt,
      reattestationOpen: reattestationOpen(assignment),
    };
  }

  async detail(
    assignment: TrainingAssignment,
    path: TrainingPath,
    viewer: RecordViewer,
    today: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<TrainingAssignmentView> {
    const staff = await this.directory.staffById(viewer.auth.scope, tx);
    const item = this.item(assignment, path, staff, viewer, today);
    const names = await this.directory.userNames(
      [
        assignment.assignedByUserId,
        ...assignment.completions.map((completion) => completion.attestedByUserId),
        ...assignment.earlierCompletions.map((completion) => completion.attestedByUserId),
        ...(assignment.reattestation ? [assignment.reattestation.requestedByUserId] : []),
        ...(assignment.confirmation ? [assignment.confirmation.confirmedByUserId] : []),
      ],
      tx
    );
    const person = (userId: string) => ({ userId, name: names.get(userId) ?? null });
    const done = new Map(
      assignment.completions.map((completion) => [completion.stepId, completion])
    );
    const inUse = !assignment.withdrawnAt && path.status !== "archived";
    const { taskId } = assignment.followUp;
    return {
      ...item,
      assignedBy: person(assignment.assignedByUserId),
      confirmation: assignment.confirmation && {
        confirmedAt: assignment.confirmation.confirmedAt,
        confirmedBy: person(assignment.confirmation.confirmedByUserId),
      },
      withdrawnAt: assignment.withdrawnAt,
      reattestation: assignment.reattestation && {
        requestedAt: assignment.reattestation.requestedAt,
        requestedBy: person(assignment.reattestation.requestedByUserId),
        completedBefore: assignment.reattestation.completedBefore,
      },
      steps: (await this.stepViews.resolve(path.steps, ctx, tx)).map((step) => {
        const completion = done.get(step.id);
        return {
          step,
          done: completion
            ? {
                attestedAt: completion.attestedAt,
                attestedBy: person(completion.attestedByUserId),
                procedureVersion: completion.procedureVersion,
                olderVersion:
                  step.kind === "procedure" && isOlderVersion(completion, step.procedureVersion),
              }
            : null,
          earlier: assignment.earlierCompletions
            .filter((earlier) => earlier.stepId === step.id)
            .map((earlier) => ({
              attestedAt: earlier.attestedAt,
              attestedBy: person(earlier.attestedByUserId),
              procedureVersion: earlier.procedureVersion,
              replacedAt: earlier.replacedAt,
            })),
        };
      }),
      followUp: {
        status: assignment.followUp.status,
        taskId: taskId && (await this.tasks.canReadTask(taskId, ctx, tx)) ? taskId : null,
      },
      access: {
        canAttest:
          inUse &&
          outstandingSteps(assignment, path).length > 0 &&
          this.mayAttest(viewer, assignment),
        canConfirm:
          inUse && item.status === "awaitingConfirmation" && this.mayConfirm(viewer, assignment),
        canWithdraw: viewer.canManage && item.status !== "completed" && item.status !== "withdrawn",
      },
    };
  }

  /** The staff member themself, or a training owner on their behalf. */
  mayAttest(viewer: RecordViewer, assignment: TrainingAssignment): boolean {
    return (
      viewer.canManage ||
      (this.visibility.isOwn(viewer, assignment) &&
        RecordPermissionSets.attestOwn.every(viewer.auth.can))
    );
  }

  /** The named reviewer or a training owner, and never the person the record is about. */
  mayConfirm(viewer: RecordViewer, assignment: TrainingAssignment): boolean {
    return (
      assignment.staffId !== viewer.staffId &&
      (viewer.canManage || this.visibility.isReviewer(viewer, assignment))
    );
  }
}
