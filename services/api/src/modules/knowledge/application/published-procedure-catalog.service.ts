import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { PublishedProcedureSearchResult, PublishedProcedureSummary } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { PROCEDURE_REPOSITORY, type ProcedureRepository } from "./ports/procedure-repository.port";
import type { PublishedProcedureCatalog } from "./ports/published-procedure-catalog.port";
import { ProceduresUseCase } from "./procedures.usecase";

/** Read-only view of published procedures for modules that refer to them. */
@Injectable()
export class PublishedProcedureCatalogService implements PublishedProcedureCatalog {
  constructor(
    @Inject(ProceduresUseCase)
    private readonly procedures: Pick<ProceduresUseCase, "authorize" | "searchPublished">,
    @Inject(PROCEDURE_REPOSITORY) private readonly repo: Pick<ProcedureRepository, "get">
  ) {}

  searchPublished(query: unknown, ctx: UseCaseContext): Promise<PublishedProcedureSearchResult> {
    return this.procedures.searchPublished(query, ctx);
  }

  async summarizePublished(
    ids: readonly string[],
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<PublishedProcedureSummary[]> {
    let scope: { tenantId: string; workspaceId: string };
    try {
      ({ scope } = await this.procedures.authorize(ctx, tx));
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return [];
      }
      throw error;
    }
    const today = new Date().toISOString().slice(0, 10);
    const summaries: PublishedProcedureSummary[] = [];
    for (const id of new Set(ids)) {
      const record = await this.repo.get(scope, id, tx);
      if (record?.published && !record.archivedAt) {
        const { title, reviewDate, version } = record.published;
        summaries.push({
          id: record.id,
          ownerName: record.ownerName,
          title,
          reviewDate,
          version,
          reviewOverdue: reviewDate < today,
        });
      }
    }
    return summaries;
  }
}
