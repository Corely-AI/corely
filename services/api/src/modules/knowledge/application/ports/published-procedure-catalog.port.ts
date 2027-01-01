import type { PublishedProcedureSearchResult, PublishedProcedureSummary } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";

export const PUBLISHED_PROCEDURE_CATALOG = Symbol("knowledge/published-procedure-catalog");

/**
 * Lets another module offer and label published procedures without copying them. Every call is
 * checked against the reader's own Knowledge access.
 */
export interface PublishedProcedureCatalog {
  /** Published procedures matching the text; refused without Knowledge access. */
  searchPublished(query: unknown, ctx: UseCaseContext): Promise<PublishedProcedureSearchResult>;
  /**
   * Summaries of the listed procedures that are published and that the reader may open. Drafts,
   * archived and unknown ids are left out, and a reader without Knowledge access gets none.
   */
  summarizePublished(
    ids: readonly string[],
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<PublishedProcedureSummary[]>;
}
