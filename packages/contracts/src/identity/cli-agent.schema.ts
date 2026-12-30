import { z } from "zod";

export const CliGrantScopeSchema = z
  .object({
    tenantId: z.string().min(1).max(128),
    workspaceId: z.string().min(1).max(128),
  })
  .strict();
export const CliAgentIdSchema = z.string().uuid();
export const CliAgentFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const CliOperationIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/)
  .max(80);
export const CliGrantInputSchema = CliGrantScopeSchema.extend({
  agentId: CliAgentIdSchema,
  name: z.string().trim().min(1).max(80),
  fingerprint: CliAgentFingerprintSchema,
  operations: z.array(CliOperationIdSchema).min(1).max(30),
  durationMinutes: z.number().int().min(1).max(60),
}).strict();
export const CliGrantSchema = CliGrantScopeSchema.extend({
  agentId: CliAgentIdSchema,
  name: z.string(),
  delegatorId: z.string(),
  operations: z.array(CliOperationIdSchema),
  expiresAt: z.string().datetime(),
  revokedAt: z.string().datetime().nullable(),
}).strict();
export type CliGrantScope = z.infer<typeof CliGrantScopeSchema>;
export type CliGrantInput = z.infer<typeof CliGrantInputSchema>;
export type CliGrant = z.infer<typeof CliGrantSchema>;
export const CliCapabilitySchema = z
  .object({
    id: CliOperationIdSchema,
    description: z.string(),
    inputSchema: z.record(z.unknown()),
  })
  .strict();

export function cliAgentProof(scope: CliGrantScope, agentId: string, secret: string): string {
  return JSON.stringify([scope.tenantId, scope.workspaceId, agentId, secret]);
}

export const scheduledSupportOperations = {
  list: "support.tickets.list",
  read: "support.tickets.read",
  propose: "support.reply.propose",
} as const;
export const CliScheduledSupportOperationSchema = z.enum([
  scheduledSupportOperations.list,
  scheduledSupportOperations.read,
  scheduledSupportOperations.propose,
]);
const scheduledOperationsSchema = z.array(CliScheduledSupportOperationSchema).min(1).max(3);
export const CliScheduledSupportDurationSchema = z.number().int().min(1).max(30);
export const CliScheduledSupportGrantInputSchema = CliGrantInputSchema.omit({
  durationMinutes: true,
}).extend({
  operations: scheduledOperationsSchema,
  durationDays: CliScheduledSupportDurationSchema,
});
export const CliScheduledSupportGrantSchema = CliGrantSchema.extend({
  operations: scheduledOperationsSchema,
});
export const CliScheduledSupportRenewInputSchema = CliGrantScopeSchema.extend({
  durationDays: CliScheduledSupportDurationSchema,
});
export const CliScheduledSupportRunSchema = z.string().uuid();
export const CliScheduledSupportActionSchema = z.union([
  CliScheduledSupportOperationSchema,
  z.literal("capabilities"),
]);
export const CliScheduledSupportCredentialRequestSchema = CliGrantScopeSchema.extend({
  runId: CliScheduledSupportRunSchema,
  action: CliScheduledSupportActionSchema,
});
export const CliScheduledSupportCredentialSchema = z
  .object({ secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/), expiresAt: z.string().datetime() })
  .strict();
export type CliScheduledSupportGrantInput = z.infer<typeof CliScheduledSupportGrantInputSchema>;
export type CliScheduledSupportAction = z.infer<typeof CliScheduledSupportActionSchema>;
export type CliScheduledSupportCredentialRequest = z.infer<
  typeof CliScheduledSupportCredentialRequestSchema
>;

export function cliScheduledSupportProof(scope: CliGrantScope, agentId: string, secret: string) {
  return JSON.stringify(["scheduled-support", scope.tenantId, scope.workspaceId, agentId, secret]);
}
