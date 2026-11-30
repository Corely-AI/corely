import type { EnvService } from "@corely/config";
import {
  ExpenseMcpCreateDraftInputSchema,
  ExpenseMcpDraftCommandSchema,
  ExpenseMcpLookupInputSchema,
  ExpenseMcpLookupResultSchema,
  ExpenseMcpUpdateDraftInputSchema,
  FinanceMcpToolNames,
  remoteMcpExpenseReadScope,
  remoteMcpExpenseWriteScope,
} from "@corely/contracts";
import type { ExpenseMcpUseCase } from "../../expenses";
import { financeBackofficeLink } from "../application/backoffice-mcp-links";
import type { FinanceMcpDomain } from "../application/finance-mcp-domain";

export function expenseMcpDomain(expenses: ExpenseMcpUseCase, env: EnvService): FinanceMcpDomain {
  const names = FinanceMcpToolNames.expenses;
  return {
    name: "expenses",
    flags: { read: "CORELY_MCP_EXPENSE_READ_ENABLED", write: "CORELY_MCP_EXPENSE_WRITE_ENABLED" },
    epoch: "CORELY_MCP_EXPENSE_APPROVAL_EPOCH",
    scopes: { read: remoteMcpExpenseReadScope, write: remoteMcpExpenseWriteScope },
    tools: [
      {
        name: names.lookup,
        description:
          "List up to ten visible expenses in the active workspace with amounts and Backoffice source links.",
        schema: ExpenseMcpLookupInputSchema,
      },
      {
        name: names.createDraft,
        description:
          "Propose a new manual expense draft. Share the returned link for an authorized user to review and confirm in Backoffice.",
        schema: ExpenseMcpCreateDraftInputSchema,
        operation: "expense.createDraft",
      },
      {
        name: names.updateDraft,
        description:
          "Propose changes to a manual expense draft. Share the returned link for an authorized user to review and confirm in Backoffice.",
        schema: ExpenseMcpUpdateDraftInputSchema,
        operation: "expense.updateDraft",
      },
    ],
    async authorize(mode, ctx, tx) {
      await expenses.authorize(mode, ctx, tx);
    },
    async lookup(input, ctx) {
      const { expenses: rows, ...response } = ExpenseMcpLookupResultSchema.parse(
        await expenses.lookup(input, ctx)
      );
      return {
        ...response,
        expenses: rows.map((row) => ({
          ...row,
          sourceUrl: financeBackofficeLink(env, row.sourceUrl).href,
        })),
      };
    },
    prepare: (command, ctx) =>
      expenses.previewDraft(ExpenseMcpDraftCommandSchema.parse(command), ctx),
    async apply(command, ctx, tx, precondition) {
      const draft = await expenses.applyDraft(
        ExpenseMcpDraftCommandSchema.parse(command),
        ctx,
        tx,
        precondition
      );
      return { id: draft.id, sourceUrl: financeBackofficeLink(env, draft.sourceUrl).href };
    },
  };
}
