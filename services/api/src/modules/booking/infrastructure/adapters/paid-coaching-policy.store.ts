import { Inject, Injectable } from "@nestjs/common";
import {
  ApprovedPaidCoachingPolicySchema,
  type ApprovedPaidCoachingPolicy,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type { PaidCoachingPolicyPort } from "../../application/ports/paid-coaching-policy.port";

const restoredStandardSchema = z.object({ restoredToStandard: z.literal(true) }).strict();

@Injectable()
export class PaidCoachingPolicyStore implements PaidCoachingPolicyPort {
  constructor(@Inject(EXT_KV_PORT) private readonly kv: ExtKvPort) {}

  private key(tenantId: string, workspaceId: string, serviceId: string) {
    return { tenantId, moduleId: "booking", scope: `paid-coaching:${workspaceId}`, key: serviceId };
  }

  async get(tenantId: string, workspaceId: string, serviceId: string, tx?: TransactionContext) {
    const entry = await this.kv.get(this.key(tenantId, workspaceId, serviceId), tx);
    if (!entry || restoredStandardSchema.safeParse(entry.value).success) {
      return null;
    }
    return ApprovedPaidCoachingPolicySchema.parse(entry.value);
  }

  async hasHistory(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    tx: TransactionContext
  ) {
    return Boolean(await this.kv.get(this.key(tenantId, workspaceId, serviceId), tx));
  }

  async restoreStandard(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    tx: TransactionContext
  ) {
    await this.kv.set(
      { ...this.key(tenantId, workspaceId, serviceId), value: { restoredToStandard: true } },
      tx
    );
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
