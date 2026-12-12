import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { CrmExportJobSchema, CrmExportQuerySchema } from "@corely/contracts";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type {
  CrmExportRecord,
  CrmExportIndexes,
  CrmExportRepository,
} from "../../application/ports/crm-export-repository.port";

const recordSchema = z
  .object({
    job: CrmExportJobSchema,
    userId: z.string().min(1),
    workspaceId: z.string().min(1),
    resolvedQuery: CrmExportQuerySchema.nullable(),
    documentId: z.string().nullable(),
    dataFingerprint: z.string().nullable(),
    artifactFingerprint: z.string().nullable(),
  })
  .strict();
const indexesSchema = z
  .object({
    active: z.array(z.string().uuid()).max(20),
    recent: z.array(z.string().uuid()).max(20),
  })
  .strict();
const scope = (workspaceId: string, id: string) => JSON.stringify(["csv-export", workspaceId, id]);
@Injectable()
export class ExtKvCrmExportRepository implements CrmExportRepository {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}
  async lock(tenantId: string, workspaceId: string, key: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.export", tenantId, workspaceId, key])},0))::text`;
  }
  async get(
    tenantId: string,
    workspaceId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<CrmExportRecord | null> {
    const entry = await this.kv.get(
      { tenantId, moduleId: "crm", scope: scope(workspaceId, id), key: "job" },
      tx
    );
    if (!entry) {
      return null;
    }
    const value = recordSchema.parse(entry.value);
    return {
      job: value.job,
      userId: value.userId,
      workspaceId: value.workspaceId,
      resolvedQuery: value.resolvedQuery,
      documentId: value.documentId,
      dataFingerprint: value.dataFingerprint,
      artifactFingerprint: value.artifactFingerprint,
    };
  }
  async save(tenantId: string, record: CrmExportRecord, tx: TransactionContext) {
    await this.kv.set(
      {
        tenantId,
        moduleId: "crm",
        scope: scope(record.workspaceId, record.job.id),
        key: "job",
        value: record,
      },
      tx
    );
  }
  async indexes(
    tenantId: string,
    workspaceId: string,
    userId: string,
    tx?: TransactionContext
  ): Promise<CrmExportIndexes> {
    const entry = await this.kv.get(
      {
        tenantId,
        moduleId: "crm",
        scope: scope(workspaceId, "user:" + userId),
        key: "indexes",
      },
      tx
    );
    if (!entry) {
      return { active: [], recent: [] };
    }
    const value = indexesSchema.parse(entry.value);
    return { active: value.active, recent: value.recent };
  }
  async saveIndexes(
    tenantId: string,
    workspaceId: string,
    userId: string,
    indexes: CrmExportIndexes,
    tx: TransactionContext
  ) {
    await this.kv.set(
      {
        tenantId,
        moduleId: "crm",
        scope: scope(workspaceId, "user:" + userId),
        key: "indexes",
        value: indexes,
      },
      tx
    );
  }
}
