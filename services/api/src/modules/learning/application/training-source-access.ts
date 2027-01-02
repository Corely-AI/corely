import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { AssignmentVisibility } from "./assignment-visibility";
import { LearningAccessService, RecordPermissionSets } from "./learning-access.service";
import { LEARNING_REPOSITORY, type LearningRepositoryPort } from "./ports/learning-repository.port";

/** Lets other modules check, on every read, whether a person may open a training record. */
@Injectable()
export class TrainingSourceAccess {
  constructor(
    @Inject(LEARNING_REPOSITORY) private readonly repo: LearningRepositoryPort,
    private readonly access: LearningAccessService,
    private readonly visibility: AssignmentVisibility
  ) {}

  async canRead(id: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    try {
      const auth = await this.access.authorize(ctx, RecordPermissionSets.member, tx);
      const assignment = await this.repo.getAssignment(auth.scope, id, tx);
      return Boolean(
        assignment && this.visibility.canSee(await this.visibility.viewer(auth, tx), assignment)
      );
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }
}
