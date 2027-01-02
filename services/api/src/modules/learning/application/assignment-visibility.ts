import { Injectable } from "@nestjs/common";
import { LearningPermissions, type TrainingAssignment } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { RecordPermissionSets, type LearningAuthorization } from "./learning-access.service";
import { LearningDirectory } from "./learning-directory";

/** Who the reader is to training records: training owner, staff member, manager, reviewer. */
export interface RecordViewer {
  auth: LearningAuthorization;
  /** May assign, sees every record of the workspace and confirms all but their own. */
  canManage: boolean;
  /** The reader's own current staff profile, when their account is linked to one. */
  staffId: string | null;
  /** Staff who report to the reader, when the reader may see their records. */
  reportIds: ReadonlySet<string>;
}

/**
 * Decides per record what a reader may see. Staff see their own records, a manager sees those of
 * direct reports, a named reviewer sees the records they confirm, and a training owner sees all.
 */
@Injectable()
export class AssignmentVisibility {
  constructor(private readonly directory: LearningDirectory) {}

  async viewer(auth: LearningAuthorization, tx?: TransactionContext): Promise<RecordViewer> {
    const staffId = await this.directory.ownStaffId(auth.scope, auth.userId, tx);
    return {
      auth,
      canManage: RecordPermissionSets.manage.every(auth.can),
      staffId,
      reportIds:
        staffId && RecordPermissionSets.team.every(auth.can)
          ? await this.directory.reportIds(auth.scope, staffId, tx)
          : new Set(),
    };
  }

  isOwn(viewer: RecordViewer, assignment: TrainingAssignment): boolean {
    return (
      viewer.staffId !== null &&
      assignment.staffId === viewer.staffId &&
      RecordPermissionSets.own.every(viewer.auth.can)
    );
  }

  /** The named reviewer, who must also be able to see the path they confirm. */
  isReviewer(viewer: RecordViewer, assignment: TrainingAssignment): boolean {
    return (
      viewer.staffId !== null &&
      assignment.reviewerStaffId === viewer.staffId &&
      viewer.auth.can(LearningPermissions.pathsRead)
    );
  }

  canSee(viewer: RecordViewer, assignment: TrainingAssignment): boolean {
    return (
      viewer.canManage ||
      this.isOwn(viewer, assignment) ||
      viewer.reportIds.has(assignment.staffId) ||
      this.isReviewer(viewer, assignment)
    );
  }
}
