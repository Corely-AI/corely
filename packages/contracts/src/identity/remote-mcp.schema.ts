import { z } from "zod";

export const remoteMcpTasksScope = "tasks.read";
export const remoteMcpInvoiceReadScope = "invoices.read";
export const remoteMcpInvoiceWriteScope = "invoices.write";
export const remoteMcpExpenseReadScope = "expenses.read";
export const remoteMcpExpenseWriteScope = "expenses.write";
export const RemoteMcpScopeSchema = z.enum([
  remoteMcpTasksScope,
  remoteMcpInvoiceReadScope,
  remoteMcpInvoiceWriteScope,
  remoteMcpExpenseReadScope,
  remoteMcpExpenseWriteScope,
]);
export type RemoteMcpScope = z.infer<typeof RemoteMcpScopeSchema>;
export const remoteMcpSettingsPath = "/settings/mcp-connections";

const sealedRequest = z.string().regex(/^[A-Za-z0-9_-]{64,3072}$/);

export const RemoteMcpConsentRequestSchema = z.object({ request: sealedRequest }).strict();

export const RemoteMcpConsentDecisionSchema = z
  .object({ approval: sealedRequest, decision: z.enum(["allow", "deny"]) })
  .strict();

export const RemoteMcpConsentViewSchema = z.object({
  approval: sealedRequest,
  clientName: z.string(),
  workspaceName: z.string(),
  expiresInMinutes: z.number().int().positive(),
  canApprove: z.boolean(),
  scopes: z.array(RemoteMcpScopeSchema).optional(),
});

export const RemoteMcpConsentResultSchema = z.object({ redirectTo: z.string().url() });

export const RemoteMcpConnectionIdSchema = z.string().uuid();

export const RemoteMcpConnectionsSchema = z.object({
  enabled: z.boolean(),
  connections: z.array(
    z.object({
      id: RemoteMcpConnectionIdSchema,
      clientName: z.string(),
      expiresAt: z.string().datetime(),
      scopes: z.array(RemoteMcpScopeSchema).optional(),
    })
  ),
});
