import { Inject, Injectable } from "@nestjs/common";
import type { TrainingPathStep, TrainingPathStepView } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import {
  PUBLISHED_PROCEDURE_CATALOG,
  type PublishedProcedureCatalog,
} from "../../knowledge/public";
import { pathProcedureIds } from "../domain/training-path";

/**
 * Steps as one reader sees them. A procedure the reader cannot open in Knowledge, or that is no
 * longer published, carries neither title nor version.
 */
@Injectable()
export class TrainingStepViews {
  constructor(
    @Inject(PUBLISHED_PROCEDURE_CATALOG) private readonly procedures: PublishedProcedureCatalog
  ) {}

  async resolve(
    steps: readonly TrainingPathStep[],
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<TrainingPathStepView[]> {
    const ids = pathProcedureIds(steps);
    const readable = new Map(
      ids.length
        ? (await this.procedures.summarizePublished(ids, ctx, tx)).map((summary) => [
            summary.id,
            summary,
          ])
        : []
    );
    return steps.map((step): TrainingPathStepView => {
      if (step.kind === "link") {
        return step;
      }
      const summary = readable.get(step.procedureId);
      return {
        ...step,
        available: Boolean(summary),
        title: summary?.title ?? null,
        procedureVersion: summary?.version ?? null,
      };
    });
  }

  /** Title and published version of the procedures this reader may open, by procedure id. */
  async published(
    procedureIds: readonly string[],
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<Map<string, { title: string; version: number }>> {
    const ids = [...new Set(procedureIds)];
    return new Map(
      ids.length
        ? (await this.procedures.summarizePublished(ids, ctx, tx)).map(({ id, title, version }) => [
            id,
            { title, version },
          ])
        : []
    );
  }

  /** The published version of one procedure as this reader may see it, or null. */
  async publishedVersion(
    procedureId: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<number | null> {
    const [summary] = await this.procedures.summarizePublished([procedureId], ctx, tx);
    return summary?.version ?? null;
  }
}
