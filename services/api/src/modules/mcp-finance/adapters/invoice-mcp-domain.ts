import type { EnvService } from "@corely/config";
import {
  FinanceMcpToolNames,
  InvoiceMcpCreateDraftInputSchema,
  InvoiceMcpDraftCommandSchema,
  InvoiceMcpLookupInputSchema,
  InvoiceMcpLookupOutputSchema,
  InvoiceMcpUpdateDraftInputSchema,
  remoteMcpInvoiceReadScope,
  remoteMcpInvoiceWriteScope,
} from "@corely/contracts";
import type { InvoiceMcpUseCase } from "../../invoices/public";
import { financeBackofficeLink } from "../application/backoffice-mcp-links";
import type { FinanceMcpDomain } from "../application/finance-mcp-domain";

export function invoiceMcpDomain(invoices: InvoiceMcpUseCase, env: EnvService): FinanceMcpDomain {
  const names = FinanceMcpToolNames.invoices;
  return {
    name: "invoices",
    flags: { read: "CORELY_MCP_INVOICE_READ_ENABLED", write: "CORELY_MCP_INVOICE_WRITE_ENABLED" },
    epoch: "CORELY_MCP_INVOICE_APPROVAL_EPOCH",
    scopes: { read: remoteMcpInvoiceReadScope, write: remoteMcpInvoiceWriteScope },
    tools: [
      {
        name: names.lookup,
        description:
          "List up to ten visible invoices in the active workspace, with outstanding amounts and Backoffice source links.",
        schema: InvoiceMcpLookupInputSchema,
      },
      {
        name: names.createDraft,
        description:
          "Propose a new invoice draft. Send the returned review link to the signed-in user for confirmation in Backoffice.",
        schema: InvoiceMcpCreateDraftInputSchema,
        operation: "invoice.createDraft",
      },
      {
        name: names.updateDraft,
        description:
          "Propose changes to a saved invoice draft. Send the returned review link to the signed-in user for confirmation in Backoffice.",
        schema: InvoiceMcpUpdateDraftInputSchema,
        operation: "invoice.updateDraft",
      },
    ],
    async authorize(mode, ctx, tx) {
      await invoices.authorize(mode, ctx, tx);
    },
    async lookup(input, ctx) {
      const { invoices: rows, ...response } = InvoiceMcpLookupOutputSchema.parse(
        await invoices.lookup(input, ctx)
      );
      return {
        ...response,
        invoices: rows.map((row) => ({
          ...row,
          sourceUrl: financeBackofficeLink(env, row.sourceUrl).href,
        })),
      };
    },
    prepare: (command, ctx) =>
      invoices.previewDraft(InvoiceMcpDraftCommandSchema.parse(command), ctx),
    async apply(command, ctx, tx, precondition) {
      const draft = await invoices.applyDraft(
        InvoiceMcpDraftCommandSchema.parse(command),
        ctx,
        tx,
        precondition
      );
      return { id: draft.id, sourceUrl: financeBackofficeLink(env, draft.sourceUrl).href };
    },
  };
}
