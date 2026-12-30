import type { ProcedureDetail, ProcedureFields } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";

export const SUPPORT_KNOWLEDGE_WORKFLOW = Symbol("knowledge/support-review-workflow");

export type SupportKnowledgeSource = { ticketId: string; reviewRevision: number; replyId: string };
export interface SupportDraftPolicy {
  canManage(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  validateEdit(
    source: SupportKnowledgeSource,
    draft: ProcedureFields,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void>;
}
export type SupportPublicationPolicy = {
  authorizeReplay(tx: TransactionContext): Promise<void>;
  validate(
    source: SupportKnowledgeSource,
    draft: ProcedureFields | null,
    tx: TransactionContext
  ): Promise<void>;
};

export interface SupportKnowledgeWorkflow {
  registerDraftPolicy(policy: SupportDraftPolicy): void;
  createSupportDraft(
    ctx: UseCaseContext,
    prepare: (
      tx: TransactionContext
    ) => Promise<{ source: SupportKnowledgeSource; draft: ProcedureFields }>
  ): Promise<ProcedureDetail>;
  publishSupportDraft(
    id: string,
    revision: number,
    key: string | undefined,
    ctx: UseCaseContext,
    policy: SupportPublicationPolicy
  ): Promise<ProcedureDetail>;
}
