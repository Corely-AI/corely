import type { ApprovedPaidCoachingPolicy } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export const PAID_COACHING_POLICY_STORE = Symbol("PAID_COACHING_POLICY_STORE");
export const paidCoachingServiceLock = (id: string) => `paid-coaching-service:${id}`;

export interface PaidCoachingPolicyPort {
  get(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    tx?: TransactionContext
  ): Promise<ApprovedPaidCoachingPolicy | null>;
  hasHistory(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    tx: TransactionContext
  ): Promise<boolean>;
  restoreStandard(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    tx: TransactionContext
  ): Promise<void>;
  set(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    value: ApprovedPaidCoachingPolicy,
    tx: TransactionContext
  ): Promise<void>;
}
