import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import {
  supportEmailSettingsRecordSchema,
  type SupportEmailScope,
  type SupportEmailSettingsRecord,
  type SupportEmailStore,
} from "../../application/support-email/support-email-store.port";

const moduleId = "issues";
const routeScope = "support-email-routes";
const routeValue = z.object({ workspaceId: z.string().min(1) });
const settingsKey = ({ tenantId, workspaceId }: SupportEmailScope) => ({
  tenantId,
  moduleId,
  scope: `workspace:${workspaceId}:helpdesk`,
  key: "customer-email",
});

@Injectable()
export class PrismaSupportEmailStore implements SupportEmailStore {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}

  async lock(scope: SupportEmailScope, tx: TransactionContext) {
    const key = JSON.stringify([moduleId, routeScope, scope.tenantId, scope.workspaceId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  async get(scope: SupportEmailScope, tx?: TransactionContext) {
    const row = await this.kv.get(settingsKey(scope), tx);
    return row ? supportEmailSettingsRecordSchema.parse(row.value) : null;
  }

  async save(
    scope: SupportEmailScope,
    settings: SupportEmailSettingsRecord,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...settingsKey(scope), value: settings }, tx);
  }

  async register(
    { tenantId, workspaceId }: SupportEmailScope,
    routeId: string,
    tx: TransactionContext
  ) {
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: {
        id: routeId,
        tenantId,
        moduleId,
        scope: routeScope,
        key: routeId,
        value: { workspaceId },
      },
    });
  }

  async locate(routeId: string, tx?: TransactionContext): Promise<SupportEmailScope | null> {
    // Before we know the tenant, only the globally unique opaque route ID can locate it.
    // The application verifies the active workspace and its tenant-scoped settings before use.
    const row = await getPrismaClient(this.prisma, tx).extKv.findUnique({
      where: { id: routeId, moduleId, scope: routeScope, key: routeId },
      select: { tenantId: true, value: true },
    });
    const parsed = routeValue.safeParse(row?.value);
    return row && parsed.success
      ? { tenantId: row.tenantId, workspaceId: parsed.data.workspaceId }
      : null;
  }
}
