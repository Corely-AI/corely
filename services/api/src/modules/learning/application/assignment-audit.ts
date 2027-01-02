import type { TrainingAssignment } from "@corely/contracts";
import type { AuditPort, TransactionContext } from "@corely/kernel";
import type { LearningScope } from "./ports/learning-repository.port";

export interface AssignmentActor {
  scope: LearningScope;
  userId: string;
}

/** Audit rows carry ids, versions and dates only, never names or free text. */
export async function recordAssignment(
  audit: AuditPort,
  actor: AssignmentActor,
  action: string,
  assignment: TrainingAssignment,
  tx: TransactionContext,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await audit.log(
    {
      tenantId: actor.scope.tenantId,
      userId: actor.userId,
      action: `learning.assignment.${action}`,
      entityType: "TrainingAssignment",
      entityId: assignment.id,
      metadata: {
        workspaceId: actor.scope.workspaceId,
        pathId: assignment.pathId,
        staffId: assignment.staffId,
        version: assignment.version,
        dueDate: assignment.dueDate,
        followUp: assignment.followUp.status,
        ...metadata,
      },
    },
    tx
  );
}
