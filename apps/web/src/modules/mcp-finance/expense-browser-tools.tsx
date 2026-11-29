import {
  ExpenseMcpCreateDraftInputSchema,
  ExpenseMcpLookupInputSchema,
  ExpenseMcpLookupResultSchema,
  ExpenseMcpUpdateDraftInputSchema,
  FinanceMcpDraftProposalSchema,
  FinanceMcpToolNames,
} from "@corely/contracts";
import { FinanceBrowserToolOptIn } from "./finance-browser-tool-opt-in";

const names = FinanceMcpToolNames.expenses;
const tools = {
  [names.lookup]: { input: ExpenseMcpLookupInputSchema, output: ExpenseMcpLookupResultSchema },
  [names.createDraft]: {
    input: ExpenseMcpCreateDraftInputSchema,
    output: FinanceMcpDraftProposalSchema,
  },
  [names.updateDraft]: {
    input: ExpenseMcpUpdateDraftInputSchema,
    output: FinanceMcpDraftProposalSchema,
  },
};

export function ExpenseBrowserTools() {
  return <FinanceBrowserToolOptIn domain="expenses" tools={tools} />;
}
