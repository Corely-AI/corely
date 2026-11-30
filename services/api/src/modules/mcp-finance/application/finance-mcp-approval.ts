import {
  FinanceMcpApprovalIdSchema,
  FinanceMcpDraftOperationSchema,
  FinanceMcpSavedDraftSchema,
} from "@corely/contracts";
import { z } from "zod";
import type { FinanceMcpActor } from "./finance-mcp-domain";

const common = z.object({
  id: FinanceMcpApprovalIdSchema,
  operation: FinanceMcpDraftOperationSchema,
  expiresAt: z.string().datetime(),
});

const pendingApproval = common.extend({
  state: z.literal("pending"),
  epoch: z.string(),
  grantId: z.string().optional(),
  input: z.record(z.unknown()),
  preview: z.record(z.unknown()),
  precondition: z.string().optional(),
});

export const financeMcpApprovalRecord = z.discriminatedUnion("state", [
  pendingApproval,
  common.extend({ state: z.literal("cancelled") }),
  common.extend({ state: z.literal("confirmed"), result: FinanceMcpSavedDraftSchema }),
]);

export type FinanceMcpApprovalRecord = z.infer<typeof financeMcpApprovalRecord>;
export type PendingFinanceMcpApproval = z.infer<typeof pendingApproval>;

export function financeMcpApprovalKey(actor: FinanceMcpActor, id: string) {
  return {
    tenantId: actor.tenantId,
    moduleId: "mcp-finance",
    scope: JSON.stringify([actor.workspaceId, actor.userId]),
    key: id,
  };
}
