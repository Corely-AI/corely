import { Inject, Injectable } from "@nestjs/common";
import {
  ApprovedPaidCoachingPolicySchema,
  type ApprovedPaidCoachingPolicy,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { PaidCoachingPolicyPort } from "../../application/ports/paid-coaching-policy.port";

@Injectable()
export class PaidCoachingPolicyStore implements PaidCoachingPolicyPort {
  constructor(@Inject(EXT_KV_PORT) private readonly kv: ExtKvPort) {}

  private key(tenantId: string, workspaceId: string, serviceId: string) {
    return { tenantId, moduleId: "booking", scope: `paid-coaching:${workspaceId}`, key: serviceId };
  }

  async get(tenantId: string, workspaceId: string, serviceId: string, tx?: TransactionContext) {
    const entry = await this.kv.get(this.key(tenantId, workspaceId, serviceId), tx);
    return entry ? ApprovedPaidCoachingPolicySchema.parse(entry.value) : null;
  }

  async set(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    value: ApprovedPaidCoachingPolicy,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...this.key(tenantId, workspaceId, serviceId), value }, tx);
  }
}
