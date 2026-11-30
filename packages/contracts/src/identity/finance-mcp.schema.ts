import { z } from "zod";

export const financeMcpReviewPath = "/settings/mcp-draft-approvals";
export const FinanceMcpToolNames = {
  invoices: {
    lookup: "invoices_list",
    createDraft: "invoices_propose_create_draft",
    updateDraft: "invoices_propose_update_draft",
  },
  expenses: {
    lookup: "expenses_list",
    createDraft: "expenses_propose_create_draft",
    updateDraft: "expenses_propose_update_draft",
  },
} as const;

export const FinanceMcpDraftOperationSchema = z.enum([
  "invoice.createDraft",
  "invoice.updateDraft",
  "expense.createDraft",
  "expense.updateDraft",
]);
export type FinanceMcpDraftOperation = z.infer<typeof FinanceMcpDraftOperationSchema>;
export type FinanceMcpDomainName = keyof typeof FinanceMcpToolNames;
export const FinanceMcpApprovalIdSchema = z.string().uuid();

export const FinanceMcpDraftProposalSchema = z
  .object({
    id: FinanceMcpApprovalIdSchema,
    reviewUrl: z.string().url(),
    expiresAt: z.string().datetime(),
  })
  .strict();

export const FinanceMcpSavedDraftSchema = z
  .object({ id: z.string().min(1), sourceUrl: z.string().url() })
  .strict();

export const FinanceMcpApprovalSchema = z
  .object({
    id: FinanceMcpApprovalIdSchema,
    operation: FinanceMcpDraftOperationSchema,
    state: z.enum(["pending", "confirmed", "cancelled", "expired"]),
    expiresAt: z.string().datetime(),
    preview: z.record(z.unknown()),
    result: FinanceMcpSavedDraftSchema.optional(),
  })
  .strict();

export const FinanceMcpToolDiscoverySchema = z
  .object({
    tools: z.array(z.string()),
    descriptors: z.array(
      z.object({
        name: z.string(),
        description: z.string(),
        inputSchema: z.record(z.unknown()),
        readOnly: z.boolean(),
      })
    ),
  })
  .strict();

export type FinanceMcpApproval = z.infer<typeof FinanceMcpApprovalSchema>;
export type FinanceMcpSavedDraft = z.infer<typeof FinanceMcpSavedDraftSchema>;
export type FinanceMcpToolDiscovery = z.infer<typeof FinanceMcpToolDiscoverySchema>;
