import {
  FinanceMcpDraftProposalSchema,
  FinanceMcpToolNames,
  InvoiceMcpCreateDraftInputSchema,
  InvoiceMcpLookupInputSchema,
  InvoiceMcpLookupOutputSchema,
  InvoiceMcpUpdateDraftInputSchema,
} from "@corely/contracts";
import { FinanceBrowserToolOptIn } from "./finance-browser-tool-opt-in";

const names = FinanceMcpToolNames.invoices;
const tools = {
  [names.lookup]: { input: InvoiceMcpLookupInputSchema, output: InvoiceMcpLookupOutputSchema },
  [names.createDraft]: {
    input: InvoiceMcpCreateDraftInputSchema,
    output: FinanceMcpDraftProposalSchema,
  },
  [names.updateDraft]: {
    input: InvoiceMcpUpdateDraftInputSchema,
    output: FinanceMcpDraftProposalSchema,
  },
};

export function InvoiceBrowserTools() {
  return <FinanceBrowserToolOptIn domain="invoices" tools={tools} />;
}
