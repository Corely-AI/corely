import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { parseMilestoneTaskSourceId } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { InitiativesAccessService } from "./initiatives-access.service";
import {
  INITIATIVES_REPOSITORY,
  type InitiativesRepositoryPort,
} from "./ports/initiatives-repository.port";

/** Lets Tasks check whether a reader may follow a task's link back to its milestone. */
@Injectable()
export class MilestoneSourceAccess {
  constructor(
    @Inject(INITIATIVES_REPOSITORY) private readonly repo: InitiativesRepositoryPort,
    private readonly access: InitiativesAccessService
  ) {}

  /** `false` for a removed milestone, an unreadable initiative or a disabled app. */
  async canRead(id: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    const source = parseMilestoneTaskSourceId(id);
    if (!source) {
      return false;
    }
    try {
      const auth = await this.access.authorize(ctx, "read", tx);
      const initiative = await this.repo.get(auth.scope, source.initiativeId, tx);
      return Boolean(
        initiative &&
        auth.canRead(initiative) &&
        initiative.milestones.some((milestone) => milestone.id === source.milestoneId)
      );
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }
}
